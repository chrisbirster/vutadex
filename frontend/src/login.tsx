import { createSignal, Show, Match, Switch, onSettled } from "solid-js";
import { Brand, Icon } from "./common";
import { access, signedIn, load, submit, status, sitePreview } from "./state";

// Extract the single-use credential before the router observes the URL.
// Keep it in memory only and require a deliberate confirmation click.
let pending =
  !sitePreview && location.pathname === "/login"
    ? new URLSearchParams(location.hash.slice(1)).get("token")
    : null;
if (location.pathname === "/login" && location.hash)
  history.replaceState(null, "", "/login");
export function hasToken() {
  return !!pending;
}

export function Login() {
  const [mode, change] = createSignal<"confirm" | "email" | "sent">(
    pending ? "confirm" : "email",
  );
  const [working, work] = createSignal(false),
    [error, fail] = createSignal("");
  const [recipient, setRecipient] = createSignal("");
  async function identify(token: string) {
    setRecipient("");
    try {
      const result = await submit("auth/preview", { token });
      if (pending !== token) return;
      if (!result.email) throw Error();
      setRecipient(result.email);
    } catch {
      if (pending !== token) return;
      reset();
      fail(
        "This link could not be verified. Request a fresh link and open the latest email.",
      );
    }
  }
  let email!: HTMLInputElement,
    locked = false;
  // Pasting a link into the waiting tab changes only the fragment.
  // In that case the browser keeps this document and does not rerun the module.
  onSettled(() => {
    if (sitePreview) return;
    if (pending) void identify(pending);
    const consumeFragment = () => {
      if (location.pathname !== "/login" || !location.hash) return;
      const next = new URLSearchParams(location.hash.slice(1)).get("token");
      history.replaceState(null, "", "/login");
      if (!next || locked) return;
      pending = next;
      void identify(next);
      fail("");
      change("confirm");
    };
    window.addEventListener("hashchange", consumeFragment);
    return () => window.removeEventListener("hashchange", consumeFragment);
  });
  function reset() {
    pending = null;
    change("email");
    fail("");
  }
  async function send() {
    if (locked) return;
    locked = true;
    work(true);
    fail("");
    try {
      const confirming = mode() === "confirm";
      const result = await (confirming
        ? submit("auth/confirm", { token: pending })
        : submit("auth/request", { email: email.value.trim().toLowerCase() }));
      if (!result.ok) throw Error();
      if (confirming) {
        pending = null;
        await signedIn();
      } else change("sent");
    } catch {
      if (mode() === "confirm") {
        pending = null;
        change("email");
        fail(
          "This link could not be verified. Request a fresh link and open the latest email.",
        );
      } else
        fail(
          "We could not request a link just now. Please wait a moment and try again.",
        );
    } finally {
      work(false);
      locked = false;
    }
  }
  return (
    <div class="gate flex flex-col items-center justify-center">
      <div class="w-full max-w-[430px]">
        <div class="mb-7 flex justify-center">
          <a href="/" aria-label="Vutadex home">
            <Brand />
          </a>
        </div>
        <section class="rounded-[24px] border border-solid border-slate-200 bg-white px-6 py-8 shadow-[0_18px_55px_-28px_#20357740] sm:px-10 sm:py-10">
          <div class="mb-6 flex size-14 items-center justify-center rounded-2xl bg-blue-50 text-accent [&_svg]:size-7">
            <Icon
              name={
                mode() === "sent"
                  ? "mail"
                  : mode() === "confirm"
                    ? "lock"
                    : "closet"
              }
            />
          </div>
          <Switch>
            <Match when={status() === "loading"}>
              <h1 class="text-[1.8rem]">Opening your closet…</h1>
            </Match>
            <Match when={status() === "error"}>
              <h1 class="text-[1.8rem]">Unable to load closet</h1>
              <p class="mt-3">Check your connection and try again.</p>
              <button class="btn blue mt-6 w-full" onClick={() => load()}>
                Try again
              </button>
            </Match>
            <Match when={sitePreview}>
              <h1 class="text-[1.8rem]">Session unavailable</h1>
              <p class="mt-3">
                Sign in to this private preview with the owner account to open
                your closet.
              </p>
              <button
                class="btn blue mt-6 w-full"
                onClick={() => location.assign("/")}
              >
                Try again
              </button>
            </Match>
            <Match when={mode() === "email"}>
              <h1 class="text-[2rem] tracking-tight">Open your closet</h1>
              <p class="mt-3">
                {access().signup
                  ? "Sign in or create your free account with one email link. Your new closet starts empty and private."
                  : "Enter your account email to receive a one-time sign-in link."}
              </p>
              <form
                class="mt-7 flex flex-col gap-4"
                method="post"
                onSubmit={(e) => {
                  e.preventDefault();
                  void send();
                }}
              >
                <label>
                  Email address
                  <input
                    ref={email}
                    type="email"
                    autocomplete="email"
                    autocapitalize="none"
                    required
                    maxlength={254}
                    placeholder="you@example.com"
                  />
                </label>
                <button class="btn blue w-full" disabled={working()}>
                  <Icon name="mail" />
                  {working() ? "Requesting link…" : "Email me a sign-in link"}
                </button>
              </form>
            </Match>
            <Match when={mode() === "sent"}>
              <h1 class="text-[2rem] tracking-tight">Check your inbox</h1>
              <p class="mt-3" role="status">
                Look for an email from Vutadex. Open the link within 10 minutes
                and confirm your address. If it hasn’t arrived, check spam or
                wait a minute before trying again.
              </p>
              <button class="btn mt-6 w-full" onClick={reset}>
                Try another email
              </button>
            </Match>
            <Match when={mode() === "confirm"}>
              <h1 class="text-[2rem] tracking-tight">Confirm sign-in</h1>
              <p class="mt-3">
                <Show when={recipient()} fallback="Checking your link…">
                  Continue only if you requested a link for{" "}
                  <strong class="break-all">{recipient()}</strong>. This signs
                  you in on this device and creates a free closet on your first
                  visit.
                </Show>
              </p>
              <button
                class="btn blue mt-6 w-full"
                disabled={working() || !recipient()}
                onClick={send}
              >
                {working() ? "Signing in…" : "Sign in to Vutadex"}
              </button>
              <button
                class="link mt-5 w-full"
                disabled={working()}
                onClick={reset}
              >
                Request a different link
              </button>
            </Match>
          </Switch>
          <Show when={error()}>
            <p class="mt-4 text-sm text-red-700" role="alert">
              {error()}
            </p>
          </Show>
        </section>
        <div class="mt-6 flex items-center justify-center gap-2 text-sm text-slate-600 [&_svg]:size-4">
          <Icon name="lock" />
          Private wardrobe · Passwordless sign-in
        </div>
      </div>
    </div>
  );
}
