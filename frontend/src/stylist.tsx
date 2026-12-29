import { createSignal, createMemo, For, Show } from "solid-js";
import { useNavigate } from "@solidjs/router";
import { Icon, Picture } from "./common";
import { currentSeason, inSeason, seasons, step } from "./model";
import {
  begin,
  busy,
  data,
  find,
  inspect,
  items,
  record,
  save,
  show,
  submit,
  today,
  wear,
} from "./state";
import { explainIdea, occasions, suggest } from "./recommend";
import "./stylist.css";

const preferences = [
  "Polished and minimal",
  "Bold contrast",
  "Comfort first",
  "Unexpected pairing",
];
type Pick = { ids: number[]; reason: string; remaining: number };

export function Stylist() {
  const go = useNavigate();
  const [season, setSeason] = createSignal(currentSeason());
  const [weather, setWeather] = createSignal(
    currentSeason() === "Winter"
      ? "Cold"
      : currentSeason() === "Summer"
        ? "Warm"
        : "Mild",
  );
  const [occasion, setOccasion] = createSignal(occasions[0]);
  const [pin, setPin] = createSignal(0);
  const [index, setIndex] = createSignal(0);
  const [preference, setPreference] = createSignal(preferences[0]);
  const [pending, setPending] = createSignal(false);
  const [pick, setPick] = createSignal<(Pick & { key: string }) | null>(null);
  const [problem, setProblem] = createSignal({ key: "", message: "" });
  const membership = () => record()?.membership;
  const canAsk = () => membership()?.plan === "plus" && membership()?.aiEnabled;
  const settings = () => ({
    season: season(),
    weather: weather(),
    occasion: occasion(),
    pin: pin(),
    day: today(),
    revision: record()?.revision,
    preference: preference(),
  });
  const key = () => JSON.stringify([record()?.user.id, settings()]);
  const eligible = createMemo(() =>
    items()
      .filter((i) => i.status === "active" && inSeason(i, season()))
      .sort((a, b) => a.name.localeCompare(b.name)),
  );
  const recentSince = () => step(today(), -6);
  const choices = createMemo(() =>
    suggest(
      eligible(),
      season(),
      weather(),
      occasion(),
      8,
      Number(today().replaceAll("-", "")),
      { pin: pin(), recentSince: recentSince() },
    ),
  );
  const position = () => index() % (choices().length || 1);
  const ids = () => choices()[position()] ?? [];
  const activePick = () => {
    const result = pick();
    return canAsk() &&
      result?.key === key() &&
      result.ids.join() === ids().join()
      ? result
      : null;
  };
  async function requestPick() {
    if (!canAsk() || !ids().length || busy() || pending()) return;
    const context = key();
    setPick(null);
    setProblem({ key: "", message: "" });
    setPending(true);
    try {
      const result = (await submit("stylist", {
        ...settings(),
        consent: true,
      })) as Pick;
      if (context !== key() || !canAsk()) return;
      const chosen = choices().findIndex(
        (look) => look.join() === result.ids?.join(),
      );
      if (chosen < 0 || !result.reason)
        throw Error("No AI match. Try another style goal.");
      setIndex(chosen);
      setPick({ ...result, key: context });
    } catch (err) {
      if (context === key())
        setProblem({
          key: context,
          message:
            (err instanceof Error ? err.message : "AI is unavailable.") +
            " You can still browse local suggestions.",
        });
    } finally {
      setPending(false);
    }
  }
  const saved = () =>
    data().outfits.some(
      (l) =>
        l.ids.length === ids().length &&
        ids().every((id) => l.ids.includes(id)),
    );
  const logged = () => ids().every((id) => find(id).wears.includes(today()));
  function store() {
    if (!ids().length || saved() || busy()) return;
    const look = {
      id: Date.now(),
      ids: ids(),
      name: (occasion() + " · " + find(pin() || ids()[0]).name).slice(0, 100),
    };
    save({ outfits: [look, ...data().outfits] }, "Outfit saved");
  }
  return (
    <section class="stylist" aria-labelledby="stylist-title">
      <div class="stylist-inputs">
        <h2 id="stylist-title">What should I wear?</h2>
        <label>
          Occasion
          <select
            value={occasion()}
            onChange={(e) => {
              setOccasion(e.currentTarget.value);
              setIndex(0);
            }}
          >
            <For each={occasions}>{(name) => <option>{name}</option>}</For>
          </select>
        </label>
        <div class="pair">
          <label>
            Season
            <select
              value={season()}
              onChange={(e) => {
                const next = e.currentTarget.value;
                if (
                  !eligible().some((i) => i.id === pin() && inSeason(i, next))
                )
                  setPin(0);
                setSeason(next);
                setIndex(0);
              }}
            >
              <For each={seasons}>{(s) => <option>{s}</option>}</For>
            </select>
          </label>
          <label>
            Weather
            <select
              value={weather()}
              onChange={(e) => {
                setWeather(e.currentTarget.value);
                setIndex(0);
              }}
            >
              <option>Warm</option>
              <option>Mild</option>
              <option>Cold</option>
            </select>
          </label>
        </div>
        <label>
          Build around
          <select
            value={pin()}
            onChange={(e) => {
              setPin(+e.currentTarget.value);
              setIndex(0);
            }}
          >
            <option value={0}>Any available piece</option>
            <For each={eligible()}>
              {(i) => <option value={i.id}>{i.name}</option>}
            </For>
          </select>
        </label>
        <small>
          Uses your favorites and wear history. Stored and retired pieces stay
          out.
        </small>
        <Show when={membership() && choices().length}>
          <Show
            when={membership()?.plan === "plus"}
            fallback={
              <button class="btn" onClick={() => show("membership")}>
                Explore the Plus AI stylist <Icon name="right" />
              </button>
            }
          >
            <Show
              when={canAsk()}
              fallback={
                <small>
                  The AI stylist is offline. You can still browse local
                  suggestions.
                </small>
              }
            >
              <details class="stylist-ai">
                <summary>
                  AI stylist <span>Plus</span>
                </summary>
                <label>
                  Style goal
                  <select
                    value={preference()}
                    onChange={(e) => setPreference(e.currentTarget.value)}
                  >
                    <For each={preferences}>
                      {(goal) => <option>{goal}</option>}
                    </For>
                  </select>
                </label>
                <small id="ai-notice">
                  Asking sends your choices and generic garment types, colors
                  and style tags to Cloudflare Workers AI. Photos, names, notes
                  and wear history stay private.
                </small>
                <button
                  class="btn blue"
                  disabled={busy() || pending()}
                  onClick={requestPick}
                  aria-describedby="ai-notice ai-limits"
                >
                  <Icon name="outfits" />
                  {pending() ? "Choosing a look…" : "Ask AI to pick"}
                </button>
                <small id="ai-limits">
                  Up to 3 requests per minute and 100 per month (UTC). Failed
                  attempts count toward your limit. The app shares a daily
                  allowance of 120 requests.
                </small>
                <a
                  href="https://github.com/meta-llama/llama-models/blob/main/models/llama3_3/LICENSE"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Built with Llama
                </a>
              </details>
            </Show>
          </Show>
        </Show>
        <Show when={problem().key === key()}>
          <small class="stylist-problem" role="status">
            {problem().message}
          </small>
        </Show>
      </div>
      <div class="stylist-result">
        <Show
          when={ids().length}
          fallback={
            <div class="stack">
              <h3>No matching outfit yet</h3>
              <Show
                when={pin()}
                fallback={
                  <p>
                    Add an active top and bottom or choose a different season.
                  </p>
                }
              >
                <p>Try another starting piece or change the season.</p>
                <button
                  class="btn"
                  onClick={() => {
                    setPin(0);
                    setIndex(0);
                  }}
                >
                  Clear starting piece
                </button>
              </Show>
            </div>
          }
        >
          <div class="line">
            <h3 aria-live="polite">
              Look {position() + 1} of {choices().length}
            </h3>
            <button
              class="btn"
              disabled={choices().length < 2}
              onClick={() => setIndex(position() + 1)}
            >
              <Icon name="shuffle" />
              Try another
            </button>
          </div>
          <div class="stylist-gallery">
            <For each={ids()}>
              {(id) => (
                <button
                  onClick={() => inspect(id)}
                  aria-label={"View " + find(id).name}
                >
                  <span>
                    <Picture i={find(id)} decorative />
                  </span>
                  <strong>{find(id).name}</strong>
                </button>
              )}
            </For>
          </div>
          <p aria-live="polite">
            <Show
              when={activePick()}
              fallback={explainIdea(
                ids().map(find),
                weather(),
                occasion(),
                recentSince(),
              )}
            >
              <strong class="stylist-pick">AI pick</strong>{" "}
              {activePick()?.reason}
              <small class="stylist-quota">
                {activePick()?.remaining} AI requests left this month
              </small>
            </Show>
          </p>
          <div class="wrap">
            <button
              class="btn blue"
              disabled={busy() || saved()}
              onClick={store}
            >
              <Icon name={saved() ? "check" : "plus"} />
              {saved() ? "Saved" : "Save outfit"}
            </button>
            <button
              class="btn"
              onClick={() => {
                begin("look", ids());
                go("/");
              }}
            >
              <Icon name="edit" />
              Customize
            </button>
            <button
              class="btn"
              disabled={busy() || logged()}
              onClick={() => wear(ids())}
            >
              <Icon name="check" />
              {logged() ? "Logged" : "Wore today"}
            </button>
          </div>
        </Show>
      </div>
    </section>
  );
}
