import Stripe from "stripe";
import { z } from "zod";
import {
  body,
  jsonBody,
  notFound,
  response,
  type Env,
  type User,
} from "./http.ts";

const prices = { month: 599, year: 4900 } as const;
type Period = keyof typeof prices;
const checkoutInput = z.object({ period: z.enum(["month", "year"]) }).strict();
const product = "vutadex_plus_v1";
const now = () => Math.floor(Date.now() / 1000);
const unavailable = () =>
  response({ error: "Billing is temporarily unavailable." }, 503);
const busy = () =>
  response(
    { error: "A billing change is in progress. Try again shortly." },
    429,
  );
const existing = () =>
  response({ error: "Use Manage billing for your current subscription." }, 422);
const isOwner = (env: Env, user: User) =>
  user.email === env.OWNER_EMAIL.trim().toLowerCase();

// Test-mode charges must never unlock a production closet.
function config(env: Env) {
  const key = env.STRIPE_SECRET_KEY;
  const secret = env.STRIPE_WEBHOOK_SECRET;
  if (
    !key ||
    !/^(?:sk|rk)_(live|test)_[a-zA-Z0-9]+$/.test(key) ||
    !secret ||
    !/^whsec_[a-zA-Z0-9]+$/.test(secret)
  )
    return null;
  const live = key.includes("_live_");
  const hostname = new URL(env.APP_ORIGIN).hostname;
  if (
    !live &&
    (hostname === "vutadex.com" || hostname.endsWith(".vutadex.com"))
  )
    return null;
  // Keep existing entitlements and webhook reconciliation working if the
  // dedicated portal is missing. Never fall back to the account-wide portal.
  const id = env.STRIPE_PORTAL_CONFIGURATION_ID;
  const portal = id && /^bpc_[A-Za-z0-9]+$/.test(id) ? id : null;
  return { key, secret, live, portal };
}

export function billingEnabled(env: Env) {
  return !!config(env)?.portal;
}

function client(key: string) {
  return new Stripe(key, {
    httpClient: Stripe.createFetchHttpClient(),
    timeout: 8000,
    maxNetworkRetries: 0,
    telemetry: false,
  });
}

export async function plusStatus(env: Env, user: User) {
  const settings = config(env);
  const owner = isOwner(env, user);
  const row =
    !settings || owner
      ? null
      : await env.DB.prepare(
          "SELECT customer_id,paid_until FROM billing_accounts WHERE user_id=? AND live=?",
        )
          .bind(user.id, Number(settings.live))
          .first<{ customer_id: string | null; paid_until: number | null }>();
  const periodEnd =
    row?.paid_until && row.paid_until > now() ? row.paid_until : null;
  return {
    plan: owner || periodEnd ? ("plus" as const) : ("free" as const),
    billingEnabled: !!settings?.portal,
    canManage: !!settings?.portal && !!row?.customer_id,
    periodEnd,
  };
}

function entitlement(
  s: Stripe.Subscription,
  uid: string,
  customer: string,
  live: boolean,
) {
  const item = s.items.data[0],
    invoice = s.latest_invoice;
  const interval: string | undefined = item?.price.recurring?.interval;
  if (
    s.livemode !== live ||
    s.customer !== customer ||
    s.metadata.app !== product ||
    s.metadata.uid !== uid ||
    s.metadata.period !== interval ||
    s.status !== "active" ||
    s.pause_collection ||
    s.items.has_more ||
    s.items.data.length !== 1 ||
    item.quantity !== 1 ||
    (interval !== "month" && interval !== "year") ||
    item.price.recurring?.interval_count !== 1 ||
    item.price.currency !== "usd" ||
    item.price.unit_amount !== prices[interval] ||
    !invoice ||
    typeof invoice === "string" ||
    invoice.status !== "paid" ||
    invoice.customer !== customer ||
    invoice.currency !== "usd" ||
    invoice.amount_paid < prices[interval]
  )
    return 0;
  const end = Math.min(item.current_period_end, s.cancel_at ?? Infinity);
  return Number.isSafeInteger(end) && end > now() ? end : 0;
}

// Webhooks are notifications, not snapshots to trust. Re-read Stripe on retries
// and out-of-order deliveries. An older in-flight read cannot overwrite a newer one.
async function reconcile(
  env: Env,
  stripe: Stripe,
  customer: string,
  live: boolean,
) {
  const row = await env.DB.prepare(
    `UPDATE billing_accounts SET generation=generation+1
      WHERE customer_id=? AND live=? RETURNING user_id,generation`,
  )
    .bind(customer, Number(live))
    .first<{ user_id: string; generation: number }>();
  if (!row) return null;
  const subscriptions = await stripe.subscriptions.list({
    customer,
    status: "all",
    limit: 100,
    expand: ["data.latest_invoice"],
  });
  if (subscriptions.has_more) throw Error("Review billing history.");
  let paidUntil = 0,
    subscription: string | null = null,
    pending = false;
  for (const s of subscriptions.data) {
    if (s.status !== "canceled" && s.status !== "incomplete_expired")
      pending = true;
    const end = entitlement(s, row.user_id, customer, live);
    if (end > paidUntil) {
      paidUntil = end;
      subscription = s.id;
    }
  }
  const updated = await env.DB.prepare(
    `UPDATE billing_accounts SET subscription_id=?,paid_until=?
      WHERE customer_id=? AND generation=? RETURNING user_id`,
  )
    .bind(subscription, paidUntil || null, customer, row.generation)
    .first();
  if (!updated) throw Error("Concurrent billing update.");
  return { pending, subscriptions: subscriptions.data };
}

function hosted(url: string | null, domain: string) {
  if (!url || new URL(url).origin !== "https://" + domain) return unavailable();
  return response({ url });
}

type Account = {
  customer_id: string | null;
  checkout_id: string | null;
  checkout_key: string | null;
  checkout_expires: number | null;
  checkout_period: Period | null;
};

// Persist the idempotency key BEFORE asking Stripe to create a session. If the
// response is lost, retry the same operation, including its absolute expiry.
async function start(
  env: Env,
  stripe: Stripe,
  user: User,
  customer: string,
  key: string,
  period: Period,
  expires: number,
) {
  const metadata = { uid: user.id, app: product, period };
  const session = await stripe.checkout.sessions.create(
    {
      mode: "subscription",
      customer,
      client_reference_id: user.id,
      metadata,
      subscription_data: { metadata },
      adaptive_pricing: { enabled: false },
      allowed_payment_method_types: ["card"],
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "usd",
            unit_amount: prices[period],
            recurring: { interval: period },
            product_data: { name: "Vutadex Plus" },
          },
        },
      ],
      expires_at: expires,
      success_url: env.APP_ORIGIN + "/outfits?billing=success",
      cancel_url: env.APP_ORIGIN + "/outfits?billing=cancel",
    },
    { idempotencyKey: "vutadex-checkout-" + key },
  );
  if (session.customer !== customer)
    throw Error("Unexpected checkout customer.");
  const saved = await env.DB.prepare(
    "UPDATE billing_accounts SET checkout_id=? WHERE user_id=? AND checkout_key=? RETURNING user_id",
  )
    .bind(session.id, user.id, key)
    .first();
  if (!saved) throw Error("Checkout changed.");
  return session;
}

async function checkout(
  env: Env,
  stripe: Stripe,
  user: User,
  live: boolean,
  account: Account,
  period: Period,
) {
  let customer = account.customer_id;
  if (!customer) {
    const created = await stripe.customers.create(
      { email: user.email, metadata: { uid: user.id, app: product } },
      { idempotencyKey: "vutadex-customer-" + user.id },
    );
    if (created.livemode !== live) return unavailable();
    customer = await env.DB.prepare(
      `UPDATE billing_accounts SET customer_id=COALESCE(customer_id,?)
       WHERE user_id=? AND live=? RETURNING customer_id`,
    )
      .bind(created.id, user.id, Number(live))
      .first<string>("customer_id");
    if (!customer) return unavailable();
  }
  let previous: Stripe.Checkout.Session | null = null;
  if (account.checkout_id) {
    previous = await stripe.checkout.sessions.retrieve(account.checkout_id);
  } else if (
    account.checkout_key &&
    account.checkout_period &&
    account.checkout_expires &&
    account.checkout_expires > now()
  ) {
    const recovered = await start(
      env,
      stripe,
      user,
      customer,
      account.checkout_key,
      account.checkout_period,
      account.checkout_expires,
    );
    previous = await stripe.checkout.sessions.retrieve(recovered.id);
  }
  if (
    previous &&
    (previous.customer !== customer || previous.client_reference_id !== user.id)
  )
    return unavailable();
  if (previous?.status === "open" && account.checkout_period !== period) {
    // Switching terms must invalidate the old URL first. If a payment won the
    // race, Stripe refuses expiration and the next attempt reconciles it.
    await stripe.checkout.sessions.expire(previous.id);
    previous = null;
  }
  const state = await reconcile(env, stripe, customer, live);
  if (!state) return unavailable();
  if (state.pending) return existing();
  if (previous?.status === "open")
    return hosted(previous.url, "checkout.stripe.com");
  if (
    previous?.status === "complete" &&
    !state.subscriptions.some((s) => s.id === previous.subscription)
  )
    return busy();

  const key = crypto.randomUUID(),
    expires = now() + 7200;
  const reserved = await env.DB.prepare(
    `UPDATE billing_accounts SET checkout_key=?,checkout_period=?,checkout_expires=?,checkout_id=NULL
      WHERE user_id=? AND checkout_key IS ? RETURNING user_id`,
  )
    .bind(key, period, expires, user.id, account.checkout_key)
    .first();
  if (!reserved) return busy();
  const session = await start(
    env,
    stripe,
    user,
    customer,
    key,
    period,
    expires,
  );
  return hosted(session.url, "checkout.stripe.com");
}

export async function billing(req: Request, env: Env, user: User) {
  const path = new URL(req.url).pathname;
  if (
    req.method !== "POST" ||
    ![
      "/api/billing/checkout",
      "/api/billing/portal",
      "/api/billing/sync",
    ].includes(path)
  )
    return notFound();
  const settings = config(env);
  if (!settings || (!settings.portal && path !== "/api/billing/sync"))
    return unavailable();
  if (isOwner(env, user))
    return response({ error: "Plus is included on this account." }, 422);
  const input = await jsonBody(req);
  const choice = checkoutInput.safeParse(input);
  if (
    path === "/api/billing/checkout"
      ? !choice.success
      : !z.object({}).strict().safeParse(input).success
  )
    return response({ error: "Invalid billing request." }, 400);
  const at = now();
  const account = await env.DB.prepare(
    `INSERT INTO billing_accounts(user_id,live,reset_at) VALUES(?,?,?)
     ON CONFLICT(user_id) DO UPDATE SET
       attempts=CASE WHEN reset_at<=? THEN 1 ELSE attempts+1 END,
       reset_at=CASE WHEN reset_at<=? THEN excluded.reset_at ELSE reset_at END
     WHERE live=excluded.live AND (reset_at<=? OR attempts<12)
     RETURNING customer_id,checkout_id,checkout_key,checkout_period,checkout_expires`,
  )
    .bind(user.id, Number(settings.live), at + 600, at, at, at)
    .first<Account>();
  if (!account) return busy();
  const stripe = client(settings.key);
  try {
    if (choice.success)
      return await checkout(
        env,
        stripe,
        user,
        settings.live,
        account,
        choice.data.period,
      );
    const customer = account.customer_id;
    if (path === "/api/billing/sync") {
      if (customer) await reconcile(env, stripe, customer, settings.live);
      return response(await plusStatus(env, user));
    }
    if (!customer) return notFound();
    if (!settings.portal) return unavailable();
    const session = await stripe.billingPortal.sessions.create({
      configuration: settings.portal,
      customer,
      return_url: env.APP_ORIGIN + "/outfits?billing=return",
    });
    return hosted(session.url, "billing.stripe.com");
  } catch {
    return unavailable();
  }
}

export async function webhook(req: Request, env: Env) {
  if (req.method !== "POST") return notFound();
  const settings = config(env);
  if (!settings) return unavailable();
  const signature = req.headers.get("stripe-signature");
  const invalid = () => response({ error: "Invalid Stripe event." }, 400);
  if (!signature) return invalid();
  const stripe = client(settings.key);
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(
      await body(req, 512000),
      signature,
      settings.secret,
      300,
      Stripe.createSubtleCryptoProvider(),
    );
  } catch {
    return invalid();
  }
  if (event.account || event.livemode !== settings.live) return invalid();
  if (
    event.type.startsWith("customer.subscription.") ||
    event.type === "checkout.session.completed" ||
    event.type === "invoice.paid" ||
    event.type === "invoice.payment_failed"
  ) {
    const object = event.data.object;
    if (!("customer" in object) || typeof object.customer !== "string")
      return invalid();
    try {
      await reconcile(env, stripe, object.customer, settings.live);
    } catch {
      // Stripe must retry after a provider, storage or concurrency failure.
      return unavailable();
    }
  }
  return response({ ok: true });
}
