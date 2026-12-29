import { access } from "./state";
import { suggest, explainIdea } from "./recommend";
import { createMemo, createSignal, For, Show, onSettled } from "solid-js";
import { Brand, Icon } from "./common";
import "./landing.css";

const goods = [
  "Cobalt sweater",
  "Breton tee",
  "Chore jacket",
  "Vintage jeans",
  "Charcoal trousers",
  "Linen pants",
  "Retro sneakers",
  "Penny loafers",
  "Suede boots",
];
const looks = [
  {
    name: "Sunday coffee",
    items: [0, 3, 6],
    note: "A cozy knit with relaxed denim and sneakers.",
  },
  {
    name: "A day at the office",
    items: [2, 4, 7],
    note: "Tailored trousers and loafers dress up a chore jacket.",
  },
  {
    name: "Lunch by the water",
    items: [1, 5, 6],
    note: "Light linen keeps a striped tee breezy.",
  },
  {
    name: "Dinner downtown",
    items: [0, 4, 8],
    note: "Soft suede and charcoal let the blue knit stand out.",
  },
  {
    name: "Market morning",
    items: [2, 3, 8],
    note: "Denim and suede with an extra layer for a cool morning.",
  },
  {
    name: "Gallery afternoon",
    items: [1, 3, 7],
    note: "Polished loafers balance a casual striped tee.",
  },
];
type Plan = "free" | "plus";
type Intent = Plan | "remove";
const plans = [
  {
    name: "Free",
    id: "free",
    line: "Start with your everyday favorites.",
    features: [
      "Up to 100 closet items",
      "Tags, seasons and storage locations",
      "Daily outfit ideas and saved looks",
      "Wear history and basic stats",
    ],
  },
  {
    name: "Plus",
    id: "plus",
    line: "Get a second opinion on what to wear.",
    features: [
      "Everything in Free, with up to 1,000 items",
      "Up to 100 AI styling requests per month",
      "Choose a mood, the weather and an occasion",
      "See why the pieces work together",
    ],
  },
] as const;
const questions = () => [
  [
    "Can I start using Vutadex today?",
    access().signup
      ? "Yes. Enter your email and confirm the one-time link we send. Your first sign-in creates an empty private closet with space for 100 pieces. No payment details are needed."
      : "You can try the sample closet above without signing in. Personal closets are invite-only while we prepare the first January invitations. The waitlist is free, and joining it doesn’t start a subscription.",
  ],
  [
    "Will anyone else see my clothes?",
    "Your closet has no public profile. The app checks your sign-in before showing your items or photos. The outfits on this page use a separate set of sample garments.",
  ],
  [
    "How does Vutadex pick an outfit?",
    "Choose a season, weather and occasion. Vutadex matches available pieces by details like color, style and wear history. You can start with one favorite piece and change the rest. Items marked stored or retired stay out of suggestions.",
  ],
  [
    "Do I need AI or a paid plan?",
    "No. Free suggestions use the details you add to your clothes. With Plus, you can also ask Cloudflare AI to choose a look. It gets a short list of garment descriptions and your style preferences. Photos, names, email addresses and private notes stay out of the AI request.",
  ],
  [
    access().signup ? "How do I upgrade?" : "What happens when I join?",
    access().signup
      ? access().billing
        ? "Open your closet settings and select your plan. Choose monthly or yearly billing, then complete checkout with Stripe. You can cancel in Manage billing."
        : "Start with a free closet now. Join the Plus waitlist for a launch email. You’ll stay on Free until you choose to subscribe."
      : "We keep your email, plan preference and signup time to contact you about the launch. You can leave the list from the bottom of this page. If you signed up before, we keep your first choice.",
  ],
];
function Swatch(p: { id: number }) {
  return (
    <span
      aria-hidden="true"
      class="vx-photo"
      style={{
        "background-position":
          (p.id % 3) * 50 + "% " + Math.floor(p.id / 3) * 50 + "%",
      }}
    />
  );
}
function Spark() {
  return (
    <svg
      viewBox="0 0 26 26"
      width="23"
      height="23"
      aria-hidden="true"
      fill="currentColor"
    >
      <path d="M11 3c1.6 7.7 3.3 9.5 10.5 11C14.3 15.4 12.6 17.2 11 25 9.4 17.2 7.7 15.4.5 14 7.7 12.5 9.4 10.7 11 3zm10-3c.7 3.3 1.7 4.3 5 5-3.3.7-4.3 1.7-5 5-.7-3.3-1.7-4.3-5-5 3.3-.7 4.3-1.7 5-5z" />
    </svg>
  );
}
function Waitlist(p: { intent: Intent; annual: boolean; close: () => void }) {
  let box!: HTMLDialogElement,
    email!: HTMLInputElement,
    site!: HTMLInputElement;
  const [plan, choose] = createSignal<Plan>(
    p.intent === "plus" ? "plus" : "free",
  );
  const [loading, working] = createSignal(false),
    [done, success] = createSignal(false),
    [error, fail] = createSignal("");
  const remove = p.intent === "remove";
  onSettled(() => {
    box.showModal();
    return () => box.close();
  });
  async function send(e: SubmitEvent) {
    e.preventDefault();
    if (loading()) return;
    working(true);
    fail("");
    try {
      const address = email.value.trim();
      const response = await fetch(
        remove ? "/api/waitlist/remove" : "/api/waitlist",
        {
          method: "POST",
          credentials: "omit",
          redirect: "error",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            remove
              ? { email: address }
              : {
                  email: address,
                  plan: plan(),
                  consent: true,
                  website: site.value,
                },
          ),
        },
      );
      if (response.ok && ((await response.json()) as { ok: boolean }).ok)
        success(true);
      else
        fail(
          response.status === 429
            ? "Too many attempts. Try again in a few minutes."
            : response.status === 400
              ? "Please check your email address."
              : "Couldn’t save that request. Try again.",
        );
    } catch {
      fail("Couldn’t reach Vutadex. Check your connection and try again.");
    } finally {
      working(false);
    }
  }
  return (
    <dialog
      class="vx-dialog"
      ref={box}
      aria-labelledby="vx-title"
      onCancel={(e) => {
        e.preventDefault();
        p.close();
      }}
      onClick={(e) => {
        if (e.target === box) p.close();
      }}
    >
      <div class="vx-pad">
        <div class="vx-line">
          <Brand />
          <button class="vx-x" aria-label="Close" onClick={p.close}>
            <Icon name="close" />
          </button>
        </div>
        <Show
          when={!done()}
          fallback={
            <div role="status">
              <h2 id="vx-title">
                {remove ? "Request complete" : "You’re on the list."}
              </h2>
              <p>
                {remove
                  ? "If that email was on our waitlist, it has been removed. Your closet and sign-in are unchanged."
                  : "We’ll email you when invitations open. You haven’t signed up for a subscription."}
              </p>
              <button class="vx-cta" onClick={p.close}>
                Done
              </button>
            </div>
          }
        >
          <h2 id="vx-title">
            {remove ? "Leave the waitlist" : "Get early access"}
          </h2>
          <p>
            {remove
              ? "Enter the address you used to join. This only affects launch emails."
              : access().signup
                ? "Get an email when Plus opens. No payment today."
                : "Join the January waitlist. Pick the plan you’re interested in. No payment today."}
          </p>
          <form onSubmit={send}>
            <Show when={!remove}>
              <Show when={!access().signup}>
                <div
                  class="vx-choices"
                  role="group"
                  aria-label="Plan preference"
                >
                  <For each={plans}>
                    {(v) => (
                      <button
                        type="button"
                        aria-pressed={plan() === v.id ? "true" : "false"}
                        onClick={() => choose(v.id)}
                      >
                        {v.name}
                        <span>
                          {v.id === "free"
                            ? "$0"
                            : p.annual
                              ? "$49/yr"
                              : "$5.99/mo"}
                        </span>
                      </button>
                    )}
                  </For>
                </div>
              </Show>
              <input
                class="vx-honey"
                name="website"
                ref={site}
                tabindex="-1"
                autocomplete="off"
                aria-hidden="true"
              />
            </Show>
            <label>
              Email address
              <input
                ref={email}
                type="email"
                required
                maxlength={254}
                placeholder="you@example.com"
                autocomplete="email"
              />
            </label>
            <Show when={!remove}>
              <label class="vx-check">
                <input required type="checkbox" name="consent" />
                Email me about access and launch pricing. I can leave the
                waitlist anytime.
              </label>
            </Show>
            <Show when={error()}>
              <p class="vx-error" role="alert">
                {error()}
              </p>
            </Show>
            <button class="vx-cta" disabled={loading()}>
              {loading()
                ? "Sending…"
                : remove
                  ? "Remove my email"
                  : "Join the waitlist"}
              <Icon name="right" />
            </button>
          </form>
        </Show>
      </div>
    </dialog>
  );
}
const sampleTags = [
  ["long sleeve", "casual"],
  ["short sleeve", "casual"],
  ["long sleeve", "collared", "office"],
  ["jeans"],
  ["formal"],
  ["chinos"],
  ["casual"],
  ["formal"],
  ["casual"],
];
const samplePieces = goods.map((name, i) => ({
  id: i + 1,
  name,
  category: [
    "Knitwear",
    "Tees",
    "Shirts",
    "Bottoms",
    "Bottoms",
    "Bottoms",
    "Shoes",
    "Shoes",
    "Shoes",
  ][i],
  color: [
    "blue",
    "striped",
    "tan",
    "denim",
    "charcoal",
    "cream",
    "white",
    "brown",
    "tan",
  ][i],
  tags: sampleTags[i],
  seasons: [],
  wears: [],
  status: "active",
  favorite: false,
}));
function Demo(p: { onClose: () => void; onJoin: () => void }) {
  let box!: HTMLDialogElement;
  const [occasion, setOccasion] = createSignal("Casual"),
    [weather, setWeather] = createSignal("Mild");
  const [pin, setPin] = createSignal(0),
    [index, setIndex] = createSignal(0);
  // The nine samples are available year-round and have no user or photo IDs.
  const choices = createMemo(() =>
    suggest(samplePieces, "Spring", weather(), occasion(), 8, 45, {
      pin: pin(),
      recentSince: "",
    }),
  );
  const look = () =>
    choices()[index() % choices().length].map((id) => samplePieces[id - 1]);
  const detail = () => explainIdea(look(), weather(), occasion());
  onSettled(() => {
    box.showModal();
    return () => box.close();
  });
  return (
    <dialog
      ref={box}
      class="vx-sample"
      aria-labelledby="vx-sample-title"
      onCancel={(e) => {
        e.preventDefault();
        p.onClose();
      }}
      onClick={(e) => {
        if (e.target === box) p.onClose();
      }}
    >
      <div class="vx-sample-inside">
        <div class="vx-line">
          <span class="vx-kicker">
            <Spark /> Sample closet
          </span>
          <button class="vx-x" onClick={p.onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>
        <h2 id="vx-sample-title">What should I wear?</h2>
        <p>
          Choose a favorite from these nine pieces and see what goes with it.
        </p>
        <div class="vx-sample-fields">
          <label>
            Occasion
            <select
              onChange={(e) => {
                setOccasion(e.currentTarget.value);
                setIndex(0);
              }}
            >
              <option>Casual</option>
              <option>Smart casual</option>
            </select>
          </label>
          <label>
            Weather
            <select
              onChange={(e) => {
                setWeather(e.currentTarget.value);
                setIndex(0);
              }}
            >
              <option>Mild</option>
              <option>Cold</option>
              <option>Warm</option>
            </select>
          </label>
        </div>
        <label>
          Build around
          <select
            onChange={(e) => {
              setPin(+e.currentTarget.value);
              setIndex(0);
            }}
          >
            <option value="0">Any available piece</option>
            <For each={samplePieces}>
              {(piece) => <option value={piece.id}>{piece.name}</option>}
            </For>
          </select>
        </label>
        <div class="vx-sample-parts">
          <For each={look()}>
            {(item) => (
              <span>
                <Swatch id={item.id - 1} />
                {item.name}
              </span>
            )}
          </For>
        </div>
        <p aria-live="polite">{detail()}</p>
        <div class="vx-line">
          <button class="vx-rotate" onClick={() => setIndex(index() + 1)}>
            <Icon name="shuffle" />
            Try another
          </button>
          <button class="vx-cta" onClick={p.onJoin}>
            {access().signup ? "Start free" : "Join waitlist"}{" "}
            <Icon name="right" />
          </button>
        </div>
      </div>
    </dialog>
  );
}

export function Landing() {
  const [demo, preview] = createSignal(false);
  const [intent, open] = createSignal<Intent | null>(null);
  const [index, setIndex] = createSignal(0),
    [pieces, setPieces] = createSignal(looks[0].items);
  const [custom, edit] = createSignal(false);
  const [annual, yearly] = createSignal(false);
  const [mobile, toggle] = createSignal(false);
  function start(plan: Plan) {
    if (access().signup && (plan === "free" || access().billing)) {
      location.assign("/login");
      return;
    }
    open(plan);
  }
  function swap(i: number) {
    setPieces((prev) =>
      prev.map((v, j) => (j === i ? i * 3 + ((v + 1) % 3) : v)),
    );
    edit(true);
  }
  function mix() {
    const next = (index() + 1) % looks.length;
    setIndex(next);
    setPieces(looks[next].items);
    edit(false);
  }
  function jump(id: string) {
    toggle(false);
    const el = document.getElementById(id);
    el?.scrollIntoView({
      behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
      block: "start",
    });
    el?.focus({ preventScroll: true });
  }
  return (
    <div class="vx" id="home">
      <header class="vx-header">
        <div class="vx-width vx-line">
          <a href="/" aria-label="Vutadex home">
            <Brand />
          </a>
          <div
            class={"vx-links" + (mobile() ? " is-open" : "")}
            id="vx-menu"
            role="navigation"
            aria-label="Explore"
          >
            <button onClick={() => jump("how")}>How it works</button>
            <button onClick={() => jump("pricing")}>Pricing</button>
            <button onClick={() => jump("faq")}>FAQ</button>
          </div>
          <div class="vx-account">
            <a class="vx-sign" href="/login">
              Sign in
            </a>
            <button class="vx-cta" onClick={() => start("free")}>
              {access().signup ? "Start free" : "Join waitlist"}{" "}
              <Icon name="right" />
            </button>
            <button
              class="vx-menu"
              aria-label="Menu"
              aria-expanded={mobile() ? "true" : "false"}
              aria-controls="vx-menu"
              onClick={() => toggle(!mobile())}
            >
              {mobile() ? (
                <Icon name="close" />
              ) : (
                <svg
                  width="22"
                  height="22"
                  viewBox="0 0 22 22"
                  stroke="currentColor"
                  stroke-width="2"
                  aria-hidden="true"
                >
                  <path d="M2 6h18M2 15h18" />
                </svg>
              )}
            </button>
          </div>
        </div>
      </header>
      <main>
        <section class="vx-front">
          <div class="vx-width vx-lead">
            <div class="vx-copy">
              <div class="vx-brow">
                <span />
                {access().signup
                  ? "Your digital wardrobe"
                  : "January early access"}
              </div>
              <h1>
                More outfits.
                <br />
                <em>Same closet.</em>
              </h1>
              <p>
                Turn the clothes you already own into a digital closet. Find a
                look for today, plan a trip, and see what you actually wear.
              </p>
              <div class="vx-actions">
                <button class="vx-cta" onClick={() => start("free")}>
                  {access().signup ? "Build my closet" : "Join the waitlist"}{" "}
                  <Icon name="right" />
                </button>
                <button class="vx-demo" onClick={() => preview(true)}>
                  <Icon name="shuffle" />
                  Try the stylist
                </button>
              </div>
              <div class="vx-safe">
                <Icon name="lock" />
                Private by default <b>·</b> No credit card required
              </div>
            </div>
            <div
              class="vx-show"
              id="sample"
              tabindex="-1"
              role="group"
              aria-label="Interactive sample outfit"
            >
              <div class="vx-board">
                <svg class="vx-doodle" viewBox="0 0 560 480" aria-hidden="true">
                  <path
                    d="M95 155C-42 288 36 438 263 420S623 147 474 81 197 53 95 155"
                    fill="none"
                    stroke="#9baef2"
                    stroke-width="1.65"
                    stroke-dasharray="6 8"
                  />
                  <g
                    stroke="#3458df"
                    stroke-linecap="round"
                    stroke-width="4"
                    fill="none"
                  >
                    <path d="M55 54l-14-19m31 13-1-26M43 71l-23-8" />
                    <path d="M511 368l10 13m-25-4 2 16m24-37 16 6" />
                  </g>
                </svg>
                <For each={["top", "bottom", "shoes"]}>
                  {(name, i) => (
                    <button
                      class={"vx-item vx-" + name}
                      aria-label={
                        "Swap " +
                        name +
                        ". Current item: " +
                        goods[pieces()[i()]]
                      }
                      title={"Swap " + goods[pieces()[i()]]}
                      onClick={() => swap(i())}
                    >
                      <Swatch id={pieces()[i()]} />
                      <span class="vx-swap">
                        <Icon name="shuffle" />
                      </span>
                    </button>
                  )}
                </For>
                <div class="vx-tag">
                  <Spark /> Outfit idea
                </div>
                <div class="vx-name">
                  <div aria-live="polite" aria-atomic="true">
                    <strong>
                      {custom() ? "Your own mix" : looks[index()].name}
                    </strong>
                    <span class="vx-caption">
                      {custom()
                        ? "Tap a piece to swap it again"
                        : "Tap a piece to swap it"}
                    </span>
                    <span class="sr-only">
                      {pieces()
                        .map((i) => goods[i])
                        .join(", ")}
                      . {custom() ? "" : looks[index()].note}
                    </span>
                  </div>
                  <button
                    class="vx-round"
                    aria-label="Shuffle entire look"
                    onClick={mix}
                  >
                    <Icon name="shuffle" />
                  </button>
                </div>
              </div>
              <div class="vx-dots" role="group" aria-label="Sample looks">
                <For each={looks}>
                  {(look, idx) => (
                    <button
                      aria-label={"Show " + look.name}
                      aria-pressed={
                        !custom() && index() === idx() ? "true" : "false"
                      }
                      onClick={() => {
                        setIndex(idx());
                        setPieces(look.items);
                        edit(false);
                      }}
                    >
                      <i class={!custom() && index() === idx() ? "on" : ""} />
                    </button>
                  )}
                </For>
              </div>
            </div>
          </div>
        </section>
        <section class="vx-width vx-section" id="how" tabindex="-1">
          <div class="vx-section-title">
            <div class="vx-kicker">How it works</div>
            <h2>
              From clothes to <em>outfits.</em>
            </h2>
          </div>
          <div class="vx-steps">
            <article>
              <div class="vx-art vx-inventory" aria-hidden="true">
                <For each={[2, 1, 0, 5, 3, 7]}>
                  {(i) => (
                    <div>
                      <Swatch id={i} />
                    </div>
                  )}
                </For>
              </div>
              <h3>Build your digital closet</h3>
              <p>
                Snap a photo and add a few tags. Mark summer clothes in storage
                so you can find the right box later.
              </p>
            </article>
            <article>
              <div class="vx-art vx-preview" aria-hidden="true">
                <div>
                  <Spark /> {custom() ? "Your own mix" : looks[index()].name}
                </div>
                <div class="vx-row">
                  <For each={pieces()}>{(i) => <Swatch id={i} />}</For>
                </div>
              </div>
              <h3>Pick a look for the day</h3>
              <p>
                Start with a favorite piece. Set the weather and occasion, then
                save a suggestion or build a packing list.
              </p>
            </article>
            <article>
              <div class="vx-art vx-chart" aria-hidden="true">
                <div>
                  <span>Wears this week</span>
                  <strong>
                    18 <small>wears</small>
                  </strong>
                  <div class="vx-bars">
                    <For each={[2, 4, 3, 1, 2, 4, 2]}>
                      {(n, i) => (
                        <div>
                          <i style={{ height: n * 13 + "px" }} />
                          {["M", "T", "W", "T", "F", "S", "S"][i()]}
                        </div>
                      )}
                    </For>
                  </div>
                </div>
              </div>
              <h3>See what earns its space</h3>
              <p>
                Log what you wear. Bring a forgotten piece back into rotation or
                decide what you’re ready to retire.
              </p>
            </article>
          </div>
        </section>
        <section id="pricing" tabindex="-1" class="vx-pricing">
          <div class="vx-width vx-section">
            <div class="vx-section-title">
              <div class="vx-kicker">
                {access().billing ? "Pricing" : "Plans"}
              </div>
              <h2>
                Start with <em>Free.</em>
              </h2>
              <p>
                {access().signup
                  ? "A private closet comes with every account."
                  : "Tell us which plan you’d like. The waitlist is free either way."}
              </p>
            </div>
            <div class="vx-period" role="group" aria-label="Billing period">
              <button
                aria-pressed={!annual() ? "true" : "false"}
                onClick={() => yearly(false)}
              >
                Monthly
              </button>
              <button
                aria-pressed={annual() ? "true" : "false"}
                onClick={() => yearly(true)}
              >
                Yearly · Save 32%
              </button>
            </div>
            <div class="vx-plans">
              <For each={plans}>
                {(v) => (
                  <article class={"vx-plan " + v.id}>
                    <h3>{v.name}</h3>
                    <p>{v.line}</p>
                    <div class="vx-price">
                      {v.id === "free" ? "$0" : annual() ? "$49" : "$5.99"}
                      <small>{annual() ? "/ year" : "/ month"}</small>
                    </div>
                    <ul>
                      <For each={v.features}>
                        {(feature) => (
                          <li>
                            <Icon name="check" />
                            {feature}
                          </li>
                        )}
                      </For>
                    </ul>
                    <button class="vx-cta" onClick={() => start(v.id)}>
                      {!access().signup
                        ? "Join " + v.name + " waitlist"
                        : v.id === "free"
                          ? "Start free"
                          : access().billing
                            ? "Sign in to upgrade"
                            : "Join Plus waitlist"}{" "}
                      <Icon name="right" />
                    </button>
                  </article>
                )}
              </For>
            </div>
            <p class="vx-tiny">
              {access().billing
                ? "Prices in USD. Plus renews monthly or yearly until canceled. AI requests are subject to rate and daily service limits."
                : "Plus pricing is proposed in USD. The waitlist is free and never starts a subscription."}
            </p>
          </div>
        </section>
        <section id="faq" tabindex="-1" class="vx-width vx-section vx-faq">
          <div>
            <div class="vx-kicker">FAQ</div>
            <h2>
              Good to <em>know.</em>
            </h2>
          </div>
          <div>
            <For each={questions()}>
              {([q, a]) => (
                <details>
                  <summary>
                    {q}
                    <Icon name="plus" />
                  </summary>
                  <p>{a}</p>
                </details>
              )}
            </For>
          </div>
        </section>
      </main>
      <footer>
        <div class="vx-width vx-line">
          <a href="/" aria-label="Back to Vutadex">
            <Brand />
          </a>
          <div class="vx-foot">
            <button onClick={() => open("remove")}>Leave waitlist</button>
            <a href="/login">Sign in</a>
            <button onClick={() => start("free")}>
              {access().signup ? "Start free" : "Get early access"}{" "}
              <Icon name="right" />
            </button>
          </div>
        </div>
      </footer>
      <Show when={demo()}>
        <Demo
          onClose={() => preview(false)}
          onJoin={() => {
            preview(false);
            start("free");
          }}
        />
      </Show>
      <Show when={intent()}>
        {(which) => (
          <Waitlist
            annual={annual()}
            intent={which()}
            close={() => open(null)}
          />
        )}
      </Show>
    </div>
  );
}
