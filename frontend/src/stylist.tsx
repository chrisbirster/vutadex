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
  save,
  today,
  wear,
} from "./state";
import { explainIdea, occasions, suggest } from "./recommend";
import "./stylist.css";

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
            {explainIdea(ids().map(find), weather(), occasion(), recentSince())}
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
