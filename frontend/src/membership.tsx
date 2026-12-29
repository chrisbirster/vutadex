import { createSignal, Show } from "solid-js";
import { Icon, Modal } from "./common";
import { data, load, record, report, show, submit } from "./state";
import "./membership.css";

const [pending, setPending] = createSignal(false);
const [update, setUpdate] = createSignal("");
const [period, setPeriod] = createSignal<"month" | "year">("month");

export async function refreshBilling() {
  const who = record()?.user.id;
  if (!who || pending()) return;
  setPending(true);
  setUpdate("Checking your subscription with Stripe…");
  report("");
  try {
    await submit("billing/sync", {});
    if (who !== record()?.user.id) return;
    await load(true);
    if (who === record()?.user.id)
      setUpdate(
        record()?.membership?.plan === "plus"
          ? "Plus is active. Try AI styling in Outfits."
          : "No active subscription yet. If you just paid, wait a minute and refresh your plan.",
      );
  } catch {
    if (who === record()?.user.id)
      setUpdate(
        "We couldn’t verify your plan. Please refresh it before trying checkout again.",
      );
  } finally {
    setPending(false);
  }
}

export function handleBillingReturn() {
  const state = new URLSearchParams(location.search).get("billing");
  if (!state || !["return", "success", "cancel"].includes(state)) return;
  history.replaceState(history.state, "", location.pathname);
  if (!record()?.membership?.billingEnabled) return;
  show("membership");
  if (state === "cancel")
    setUpdate("Checkout canceled. Your plan hasn’t changed.");
  else void refreshBilling();
}

export function MembershipDialog() {
  const info = () => record()?.membership,
    plus = () => info()?.plan === "plus";
  const limit = () => (plus() ? 1000 : 100);
  const [redirecting, setRedirecting] = createSignal(false);
  const working = () => redirecting() || pending();
  const hosted = async (type: "checkout" | "portal") => {
    if (working()) return;
    const who = record()?.user.id;
    setRedirecting(true);
    report("");
    setUpdate("");
    try {
      const result = await submit(
        "billing/" + type,
        type === "checkout" ? { period: period() } : {},
      );
      if (record()?.user.id !== who) return;
      const url = new URL(result.url || "");
      const domain =
        type === "checkout"
          ? "https://checkout.stripe.com"
          : "https://billing.stripe.com";
      if (url.origin !== domain || url.username || url.password)
        throw Error("Unable to verify the Stripe page.");
      location.assign(url.href);
    } catch (e) {
      if (record()?.user.id === who)
        report(
          e instanceof Error
            ? e.message
            : "Unable to open Stripe. Please try again.",
        );
      setRedirecting(false);
    }
  };
  return (
    <Modal title="Your plan" locked={working()}>
      <section class="stack member-panel">
        <div class="member-summary">
          <span>Vutadex {plus() ? "Plus" : "Free"}</span>
          <strong>
            {data().items.length} / {limit().toLocaleString("en-US")} items
          </strong>
          <progress
            max={limit()}
            value={data().items.length}
            aria-label="Closet capacity"
          />
          <Show when={data().items.length > limit()}>
            <p>
              You can still use, edit, and export all your pieces. Remove items
              to get below the limit before adding more.
            </p>
          </Show>
        </div>
        <Show when={update()}>
          <p role="status">{update()}</p>
        </Show>
        <h3>{plus() ? "Included with Plus" : "More room with Plus"}</h3>
        <div class="member-features">
          <p>
            <Icon name="closet" />
            Keep up to 1,000 pieces in your private closet.
          </p>
          <p>
            <Icon name="outfits" />
            Ask AI to style your clothes up to 100 times a month, subject to
            daily service availability.
          </p>
          <p>
            <Icon name="lock" />
            Only selected garment details and preferences go to Cloudflare AI
            when you ask. Photos stay private.
          </p>
        </div>
        <Show
          when={plus()}
          fallback={
            <Show
              when={info()?.billingEnabled}
              fallback={
                <p class="member-note">
                  Plus checkout is coming soon. You can keep organizing your
                  closet and making outfits for free.
                </p>
              }
            >
              <div
                class="member-prices"
                role="group"
                aria-label="Billing period"
              >
                <button
                  disabled={working()}
                  aria-pressed={period() === "month" ? "true" : "false"}
                  onClick={() => setPeriod("month")}
                >
                  Monthly<strong>$5.99</strong>
                </button>
                <button
                  disabled={working()}
                  aria-pressed={period() === "year" ? "true" : "false"}
                  onClick={() => setPeriod("year")}
                >
                  Yearly · Save 32%<strong>$49</strong>
                </button>
              </div>
              <p class="member-note">
                Stripe will charge{" "}
                {period() === "year"
                  ? "$49 USD each year"
                  : "$5.99 USD each month"}{" "}
                after you subscribe. Your plan renews automatically until you
                cancel in Manage billing.
              </p>
              <button
                class="btn blue"
                disabled={working()}
                onClick={() => hosted("checkout")}
              >
                Continue to Stripe <Icon name="external" />
              </button>
            </Show>
          }
        >
          <p class="member-note">
            {info()?.periodEnd
              ? "Current paid period ends " +
                new Date(info()!.periodEnd! * 1000).toLocaleDateString(
                  "en-US",
                  { month: "long", day: "numeric", year: "numeric" },
                ) +
                "."
              : "Plus is included with your account. No subscription is required."}
          </p>
        </Show>
        <Show when={info()?.canManage}>
          <button
            class="btn"
            disabled={working()}
            onClick={() => hosted("portal")}
          >
            Manage billing <Icon name="external" />
          </button>
        </Show>
        <Show when={info()?.billingEnabled && (info()?.canManage || !plus())}>
          <button class="link" disabled={working()} onClick={refreshBilling}>
            Refresh plan
          </button>
        </Show>
      </section>
    </Modal>
  );
}
