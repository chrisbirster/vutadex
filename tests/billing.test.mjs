import test from "node:test";
import assert from "node:assert/strict";
import Stripe from "stripe";
import { fixture, owner, other, origin } from "./helpers.mjs";
import { billing, billingEnabled, plusStatus } from "../worker/billing.ts";

const clock = () => Math.floor(Date.now() / 1000);
const month = { period: "month" },
  year = { period: "year" };

function setup(t) {
  const f = fixture(t);
  const { env, db } = f;
  const lookup = (email) => ({
    ...db.prepare("SELECT * FROM users WHERE email=?").get(email),
  });
  const user = lookup(other);
  Object.assign(env, {
    STRIPE_SECRET_KEY: "sk_test_" + "A".repeat(24),
    STRIPE_WEBHOOK_SECRET: "whsec_" + "B".repeat(32),
    STRIPE_PORTAL_CONFIGURATION_ID: "bpc_vutadexDemo01",
  });
  const sdk = new Stripe(env.STRIPE_SECRET_KEY);
  const sessions = new Map(),
    requests = [],
    checkouts = new Map();
  const server = { subscriptions: [], fail: false, loseCheckout: false };
  const customer = "cus_private01";
  // Exercise the real Stripe SDK, including Web Crypto event verification.
  // Only the HTTP transport is stubbed. No test sends a payment or email.
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const u = new URL(url);
    assert.equal(u.origin, "https://api.stripe.com");
    const params = new URLSearchParams(init.body ?? u.search);
    const key = new Headers(init.headers).get("idempotency-key");
    requests.push({ path: u.pathname, method: init.method, params, key });
    if (server.fail)
      return Response.json(
        { error: { message: "private details" } },
        { status: 503 },
      );
    switch (u.pathname) {
      case "/v1/customers":
        return Response.json({
          object: "customer",
          id: customer,
          livemode: false,
        });
      case "/v1/subscriptions":
        return Response.json({
          object: "list",
          has_more: false,
          data: server.subscriptions,
        });
      case "/v1/checkout/sessions": {
        if (!checkouts.has(key)) {
          const id = "cs_test_" + sessions.size;
          const checkout = {
            id,
            object: "checkout.session",
            customer,
            status: "open",
            client_reference_id: params.get("client_reference_id"),
            url: "https://checkout.stripe.com/c/pay/" + id,
          };
          checkouts.set(key, checkout);
          sessions.set(id, checkout);
        }
        if (server.loseCheckout) {
          server.loseCheckout = false;
          throw Error("Response dropped after Stripe accepted the session");
        }
        return Response.json(checkouts.get(key));
      }
      case "/v1/billing_portal/sessions":
        return Response.json({
          object: "billing_portal.session",
          url: "https://billing.stripe.com/p/session",
        });
      default: {
        const id = u.pathname.split("/")[4];
        const session = sessions.get(id);
        if (!session) throw Error("Unknown API request");
        if (u.pathname.endsWith("/expire")) session.status = "expired";
        return Response.json(session);
      }
    }
  });
  const call = (path, json = {}, as = user) =>
    billing(
      new Request(origin + "/api/billing/" + path, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify(json),
      }),
      env,
      as,
    );
  const sub = (changes = {}) => ({
    id: "sub_1",
    customer,
    object: "subscription",
    livemode: false,
    status: "active",
    metadata: { app: "vutadex_plus_v1", uid: user.id, period: "month" },
    latest_invoice: {
      customer,
      currency: "usd",
      status: "paid",
      amount_paid: 599,
    },
    items: {
      has_more: false,
      data: [
        {
          quantity: 1,
          current_period_end: clock() + 3600,
          price: {
            recurring: { interval: "month", interval_count: 1 },
            unit_amount: 599,
            currency: "usd",
          },
        },
      ],
    },
    ...changes,
  });
  const notify = async ({
    timestamp = clock(),
    tamper = false,
    as = customer,
    ...patch
  } = {}) => {
    const payload = JSON.stringify(
      {
        object: "event",
        id: "evt_test",
        type: "customer.subscription.created",
        livemode: false,
        data: { object: sub({ customer: as }) },
        ...patch,
      },
      null,
      2,
    );
    const signature = sdk.webhooks.generateTestHeaderString({
      payload,
      secret: env.STRIPE_WEBHOOK_SECRET,
      timestamp,
    });
    return f.api("billing/webhook", {
      from: null,
      headers: { "Stripe-Signature": signature },
      body: payload + (tamper ? " " : ""),
    });
  };
  return {
    ...f,
    user,
    ownerUser: lookup(owner),
    requests,
    call,
    notify,
    server,
    sub,
    sessions,
    customer,
  };
}

test("billing fails closed without both keys, rejects production test mode, and never charges the original owner", async (t) => {
  const { call, env, user, ownerUser, requests } = setup(t);
  assert.equal((await plusStatus(env, ownerUser)).plan, "plus");
  assert.equal((await call("checkout", month, ownerUser)).status, 422);
  assert.equal((await plusStatus(env, user)).plan, "free");
  for (const change of [
    { STRIPE_SECRET_KEY: "" },
    { STRIPE_WEBHOOK_SECRET: undefined },
    { APP_ORIGIN: "https://vutadex.com" },
  ]) {
    const settings = { ...env };
    Object.assign(env, change);
    assert.equal(billingEnabled(env), false);
    assert.equal((await call("checkout", month)).status, 503);
    Object.assign(env, settings);
  }
  assert.equal(requests.length, 0);
});

test("checkout prices and identities come exclusively from the server, one open session survives term changes", async (t) => {
  const { call, requests, customer, user, sessions, env } = setup(t);
  for (const input of [
    {},
    { period: "week" },
    { ...month, amount: 1 },
    { ...month, user_id: "fake" },
    { ...month, customer: "cus_other" },
  ])
    assert.equal((await call("checkout", input)).status, 400);
  assert.equal((await call("portal")).status, 404);
  assert.equal(requests.length, 0);
  const first = await call("checkout", month);
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), {
    url: "https://checkout.stripe.com/c/pay/cs_test_0",
  });
  assert.equal((await call("checkout", month)).status, 200);
  assert.equal(sessions.size, 1);
  assert.equal((await call("checkout", year)).status, 200);
  assert.equal(sessions.get("cs_test_0").status, "expired");
  assert.equal(sessions.get("cs_test_1").status, "open");
  assert.equal((await plusStatus(env, user)).plan, "free");
  const starts = requests.filter((r) => r.path === "/v1/checkout/sessions");
  assert.equal(starts.length, 2);
  for (const [i, { params: p, key }] of starts.entries()) {
    assert.ok(key);
    assert.equal(p.get("customer"), customer);
    assert.equal(p.get("client_reference_id"), user.id);
    assert.equal(p.get("mode"), "subscription");
    assert.equal(p.get("line_items[0][price_data][currency]"), "usd");
    assert.equal(
      p.get("line_items[0][price_data][unit_amount]"),
      i ? "4900" : "599",
    );
    assert.equal(
      p.get("line_items[0][price_data][recurring][interval]"),
      i ? "year" : "month",
    );
    assert.equal(p.get("subscription_data[metadata][uid]"), user.id);
    assert.equal(p.get("success_url"), origin + "/outfits?billing=success");
    assert.equal(p.get("allowed_payment_method_types[0]"), "card");
  }
  assert.notEqual(starts[0].key, starts[1].key);
  assert.equal((await call("portal", { customer: "cus_other" })).status, 400);
  assert.equal(
    (await call("portal", { configuration: "bpc_accountDefault" })).status,
    400,
  );
  const portal = await call("portal");
  assert.deepEqual(await portal.json(), {
    url: "https://billing.stripe.com/p/session",
  });
  assert.equal(requests.at(-1).params.get("customer"), customer);
  assert.equal(
    requests.at(-1).params.get("configuration"),
    env.STRIPE_PORTAL_CONFIGURATION_ID,
  );
  assert.equal(
    requests.at(-1).params.get("return_url"),
    origin + "/outfits?billing=return",
  );
});

test("a lost Checkout response reuses the reservation, simultaneous requests cannot create two open sessions", async (t) => {
  const { call, requests, server, sessions } = setup(t);
  server.loseCheckout = true;
  assert.equal((await call("checkout", year)).status, 503);
  assert.equal((await call("checkout", year)).status, 200);
  const starts = requests.filter((r) => r.path === "/v1/checkout/sessions");
  assert.equal(starts.length, 2);
  assert.equal(starts[0].key, starts[1].key);
  assert.equal(starts[0].params.toString(), starts[1].params.toString());
  assert.equal(sessions.size, 1);
  sessions.get("cs_test_0").status = "expired";
  await Promise.all([call("checkout", month), call("checkout", year)]);
  assert.equal(
    [...sessions.values()].filter((s) => s.status === "open").length,
    1,
  );
});

test("raw-body signatures, timestamp and mode are checked before reconciliation, unknown customers cannot claim closets", async (t) => {
  const { env, user, requests, call, notify, server, sub } = setup(t);
  await call("checkout", month);
  server.subscriptions = [sub()];
  const before = requests.length;
  for (const args of [
    { tamper: true },
    { timestamp: clock() - 600 },
    { livemode: true },
    { account: "acct_unrelated" },
  ])
    assert.equal((await notify(args)).status, 400);
  assert.equal((await notify({ as: "cus_someone_else" })).status, 200);
  assert.equal(requests.length, before);
  assert.equal((await plusStatus(env, user)).plan, "free");
  server.fail = true;
  const failed = await notify();
  assert.equal(failed.status, 503);
  assert.ok(!(await failed.text()).includes("private details"));
  assert.equal((await plusStatus(env, user)).plan, "free");
});

test("only the latest paid matching Stripe subscription enables Plus, even after stale and repeated event delivery", async (t) => {
  const { env, user, call, notify, server, sub, db } = setup(t);
  await call("checkout", month);
  const paid = sub();
  server.subscriptions = [paid];
  for (const event of [
    {},
    {},
    { type: "checkout.session.completed" },
    { type: "invoice.paid" },
  ]) {
    assert.equal((await notify(event)).status, 200);
    assert.deepEqual(await plusStatus(env, user), {
      plan: "plus",
      billingEnabled: true,
      canManage: true,
      periodEnd: paid.items.data[0].current_period_end,
    });
  }
  assert.equal((await call("checkout", year)).status, 422);
  const other = { id: crypto.randomUUID(), email: "third@example.test" };
  db.prepare("INSERT INTO users(id,email) VALUES(?,?)").run(
    other.id,
    other.email,
  );
  assert.equal((await plusStatus(env, other)).plan, "free");
  assert.equal((await call("portal", {}, other)).status, 404);
  for (const change of [
    { status: "past_due" },
    { status: "paused" },
    { status: "canceled" },
    { status: "incomplete" },
    { pause_collection: { behavior: "void" } },
    { customer: "cus_other" },
    { livemode: true },
    { metadata: { ...paid.metadata, uid: other.id } },
    { metadata: { ...paid.metadata, app: "different" } },
    { latest_invoice: { ...paid.latest_invoice, status: "open" } },
    { latest_invoice: { ...paid.latest_invoice, amount_paid: 5 } },
    { cancel_at: clock() - 1 },
  ]) {
    server.subscriptions = [sub(change)];
    assert.equal((await notify()).status, 200);
    assert.equal((await plusStatus(env, user)).plan, "free");
  }
  for (const tweak of [
    (item) => (item.price.currency = "eur"),
    (item) => (item.price.unit_amount = 1),
    (item) => (item.price.recurring.interval_count = 12),
    (item) => (item.current_period_end = clock() - 1),
  ]) {
    const invalid = sub();
    tweak(invalid.items.data[0]);
    server.subscriptions = [invalid];
    assert.equal((await notify()).status, 200);
    assert.equal((await plusStatus(env, user)).plan, "free");
  }
  const yearly = sub();
  yearly.items.data[0].price.recurring.interval = "year";
  yearly.metadata.period = "year";
  yearly.items.data[0].price.unit_amount = 4900;
  yearly.latest_invoice.amount_paid = 4900;
  server.subscriptions = [yearly];
  assert.equal((await (await call("sync")).json()).plan, "plus");
  server.subscriptions = [];
  await notify({ type: "customer.subscription.deleted" });
  await notify();
  assert.equal((await plusStatus(env, user)).plan, "free");
});

test("only the signed-in closet can start and manage checkout, a return URL alone never grants access", async (t) => {
  const { env, api, login, closet, notify, server, sub, requests, ownerUser } =
    setup(t);
  env.PUBLIC_SIGNUP = "1";
  assert.equal((await api("billing/checkout", { json: month })).status, 401);
  assert.equal(
    (await api("billing/webhook", { json: {}, from: null })).status,
    400,
  );
  const cookie = await login(other);
  assert.equal(
    (
      await api("billing/checkout", {
        cookie,
        json: month,
        from: "https://other.example.test",
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await api("billing/checkout", {
        cookie,
        json: month,
        headers: { "X-Vutadex-User": ownerUser.id },
      })
    ).status,
    403,
  );
  assert.equal(requests.length, 0);
  assert.equal(
    (await api("billing/checkout", { cookie, json: month })).status,
    200,
  );
  assert.equal(
    (
      await (
        await api("billing/sync?billing=success", { cookie, json: {} })
      ).json()
    ).plan,
    "free",
  );
  assert.equal((await closet(cookie)).membership.plan, "free");
  server.subscriptions = [sub()];
  assert.equal((await notify()).status, 200);
  assert.equal((await closet(cookie)).membership.plan, "plus");
  const second = await login("no-subscription@example.test");
  assert.equal((await closet(second)).membership.plan, "free");
  assert.equal(
    (await api("billing/portal", { cookie: second, json: {} })).status,
    404,
  );
  for (let count = 0; count < 10; count++)
    assert.equal((await api("billing/sync", { cookie, json: {} })).status, 200);
  assert.equal((await api("billing/sync", { cookie, json: {} })).status, 429);
  assert.equal(
    (await (await api("billing/sync", { cookie: second, json: {} })).json())
      .plan,
    "free",
  );
  server.subscriptions = [];
  assert.equal((await notify()).status, 200);
  assert.equal((await closet(cookie)).membership.plan, "free");
});

test("live sales and portal sessions require a dedicated configuration, with no default fallback", async (t) => {
  const { env, db, user, customer, call, requests } = setup(t);
  env.APP_ORIGIN = "https://vutadex.com";
  env.STRIPE_SECRET_KEY = "rk_live_" + "X".repeat(32);
  db.prepare(
    `INSERT INTO billing_accounts(user_id,customer_id,live,reset_at,paid_until)
    VALUES(?,?,1,?,?)`,
  ).run(user.id, customer, clock() + 600, clock() + 3600);
  for (const id of [
    undefined,
    "",
    "bpc_",
    "bpc_bad/id",
    "acct_demo",
    "bpc_id extra",
  ]) {
    env.STRIPE_PORTAL_CONFIGURATION_ID = id;
    assert.equal(billingEnabled(env), false);
    assert.equal((await call("checkout", month)).status, 503);
    assert.equal((await call("portal")).status, 503);
    const status = await plusStatus(env, user);
    assert.equal(status.plan, "plus");
    assert.equal(status.billingEnabled, false);
    assert.equal(status.canManage, false);
  }
  assert.equal(requests.length, 0);
  env.STRIPE_PORTAL_CONFIGURATION_ID = "bpc_LiveVutadex01";
  assert.equal(billingEnabled(env), true);
  assert.equal((await call("portal")).status, 200);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].params.get("configuration"), "bpc_LiveVutadex01");
});

test("removing the portal setting leaves signed webhook reconciliation and account sync operating", async (t) => {
  const { env, call, notify, sub, server, user } = setup(t);
  assert.equal((await call("checkout", month)).status, 200);
  delete env.STRIPE_PORTAL_CONFIGURATION_ID;
  server.subscriptions = [sub()];
  assert.equal((await notify()).status, 200);
  assert.equal((await plusStatus(env, user)).plan, "plus");
  server.subscriptions = [];
  assert.equal((await call("sync")).status, 200);
  assert.equal((await plusStatus(env, user)).plan, "free");
});
