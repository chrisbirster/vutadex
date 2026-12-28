import { createSignal, createMemo, Show, For } from "solid-js";
import { useNavigate } from "@solidjs/router";
import { Icon, Picture, Pieces, Modal } from "./common";
import {
  currentSeason,
  seasons,
  pretty,
  step,
  iso,
  last,
  inSeason,
  toggle,
  type Piece,
  type Look,
  type Trip,
} from "./model";
import {
  items,
  find,
  save,
  data,
  wear,
  today,
  begin,
  busy,
  inspect,
  reset,
  apply,
  clearFilter,
  stateName,
} from "./state";
import { suggest } from "./recommend";
const styles = ["Casual", "Smart casual", "Game day"];
function LookCard(p: {
  ids: number[];
  title: string;
  look?: Look;
  planned?: string;
  eligible?: Look[];
  override?: number;
  pick?: (n: number) => void;
}) {
  const go = useNavigate();
  const unavailable = () => p.ids.some((id) => find(id)?.status !== "active"),
    date = () => p.planned || today(),
    logged = () => p.ids.every((id) => find(id)?.wears.includes(date()));
  return (
    <article class="look">
      <div class="line">
        <h3>{p.title}</h3>
        <Show when={p.look}>
          <button
            class="icon"
            aria-label={"Delete " + p.title}
            onClick={() => {
              if (
                confirm(
                  "Delete this outfit? Your clothes and wear history will stay.",
                )
              )
                save(
                  {
                    outfits: data().outfits.filter((l) => l.id !== p.look?.id),
                  },
                  "Outfit deleted",
                );
            }}
          >
            <Icon name="trash" />
          </button>
        </Show>
      </div>
      <Show when={p.eligible?.length}>
        <select
          aria-label={"Outfit for " + p.title}
          value={p.override || 0}
          onChange={(e) => p.pick?.(+e.currentTarget.value)}
        >
          <option value={0}>Suggested outfit</option>
          <For each={p.eligible}>
            {(l) => <option value={l.id}>{l.name}</option>}
          </For>
        </select>
      </Show>
      <Pieces ids={p.ids} />
      <p>{p.ids.map((id) => find(id).name).join(" · ")}</p>
      <Show when={unavailable()}>
        <small>
          Includes stored or retired items. Return them to rotation before
          wearing this outfit.
        </small>
      </Show>
      <div class="wrap">
        <button
          class="btn"
          disabled={unavailable()}
          onClick={() => {
            begin("look", p.ids, p.look);
            go("/");
          }}
        >
          <Icon name="edit" />
          {p.look ? "Edit outfit" : "Customize"}
        </button>
        <Show when={date() <= today()}>
          <button
            class="btn blue"
            disabled={unavailable() || logged() || busy()}
            onClick={() => wear(p.ids, date())}
          >
            <Icon name="check" />
            {logged()
              ? "Logged"
              : date() === today()
                ? "Wore today"
                : "Log this day"}
          </button>
        </Show>
      </div>
    </article>
  );
}
export function Outfits() {
  const go = useNavigate(),
    [seed, set] = createSignal(0);
  const looks = createMemo(() =>
    styles
      .map((style) => ({
        style,
        ids: suggest(
          items(),
          currentSeason(),
          currentSeason() === "Winter" ? "Cold" : "Mild",
          style,
          1,
          seed(),
        )[0],
      }))
      .filter((l) => l.ids),
  );
  return (
    <>
      <div class="heading">
        <div class="title">
          <h1>My outfits</h1>
          <span class="count">{data().outfits.length} saved</span>
        </div>
        <button
          class="btn blue"
          onClick={() => {
            begin("look");
            go("/");
          }}
        >
          <Icon name="plus" />
          Build outfit
        </button>
      </div>
      <div class="looks">
        <For each={data().outfits}>
          {(l) => <LookCard title={l.name} ids={l.ids} look={l} />}
        </For>
      </div>
      <div class="line section">
        <h2>Ideas from your closet</h2>
        <button class="btn" onClick={() => set(seed() + 1)}>
          <Icon name="shuffle" />
          Shuffle
        </button>
      </div>
      <div class="looks">
        <For
          each={looks()}
          fallback={
            <p>
              Add an available top and bottom for the season to get outfit
              ideas.
            </p>
          }
        >
          {(l) => <LookCard title={l.style} ids={l.ids} />}
        </For>
      </div>
    </>
  );
}
function Packing(p: { trip: Trip; close: () => void }) {
  const list = () => [...new Set(p.trip.days.flat())];
  return (
    <Modal title={p.trip.name} close={p.close}>
      <div class="stack">
        <p>
          {pretty(p.trip.start)} · {p.trip.season} · {p.trip.weather} ·{" "}
          {p.trip.style}
        </p>
        <h3>
          {p.trip.packed.length} of {list().length} packed
        </h3>
        <div>
          <For each={list()}>
            {(id) => (
              <button
                class="row"
                disabled={busy()}
                onClick={() =>
                  save(
                    {
                      trips: data().trips.map((t) =>
                        t.id === p.trip.id
                          ? { ...t, packed: toggle(t.packed, id) }
                          : t,
                      ),
                    },
                    p.trip.packed.includes(id) ? "Unchecked" : "Packed",
                  )
                }
              >
                <Picture i={find(id)} />
                <span>
                  {find(id).name}
                  <small>
                    {stateName[find(id).status]} ·{" "}
                    {find(id).location || "No location"}
                  </small>
                </span>
                <Show
                  when={p.trip.packed.includes(id)}
                  fallback={<span class="checkbox" />}
                >
                  <Icon name="check" />
                </Show>
              </button>
            )}
          </For>
        </div>
        <h2>Daily outfits</h2>
        <For each={p.trip.days}>
          {(ids, j) => (
            <div>
              <h3>{pretty(step(p.trip.start, j()))}</h3>
              <Show
                when={ids.length}
                fallback={<p>No pieces left for this day.</p>}
              >
                <Pieces ids={ids} />
                <p>{ids.map((id) => find(id).name).join(" · ")}</p>
              </Show>
              <Show when={ids.length && step(p.trip.start, j()) <= today()}>
                <button
                  class="btn"
                  onClick={() => wear(ids, step(p.trip.start, j()))}
                >
                  Log this day
                </button>
              </Show>
            </div>
          )}
        </For>
        <button
          class="btn"
          onClick={() => {
            if (confirm("Remove this packing list?"))
              save(
                { trips: data().trips.filter((t) => t.id !== p.trip.id) },
                "Plan removed",
                p.close,
              );
          }}
        >
          Delete plan
        </button>
      </div>
    </Modal>
  );
}
export function Planner() {
  const [season, setSeason] = createSignal(currentSeason()),
    [weather, forecast] = createSignal(
      currentSeason() === "Winter" ? "Cold" : "Mild",
    ),
    [style, styleAs] = createSignal("Casual"),
    [start, depart] = createSignal(iso()),
    [days, duration] = createSignal(1),
    [seed, shuffle] = createSignal(0),
    [tripName, destination] = createSignal(""),
    [tripId, seeTrip] = createSignal(0);
  const [overrides, setOverrides] = createSignal<Record<number, number>>({});
  const usable = createMemo(() =>
    data().outfits.filter((l) =>
      l.ids.every(
        (id) => find(id).status === "active" && inSeason(find(id), season()),
      ),
    ),
  );
  const custom = (j: number) => usable().find((l) => l.id === overrides()[j]);
  const suggestions = createMemo(() =>
    suggest(items(), season(), weather(), style(), days(), seed()).map(
      (ids, j) => custom(j)?.ids || ids,
    ),
  );
  const plan = () => data().trips.find((t) => t.id === tripId());
  const store = () => {
    const t = {
      id: Date.now(),
      name: tripName().trim() || pretty(start()),
      days: suggestions(),
      season: season(),
      weather: weather(),
      style: style(),
      start: start(),
      packed: [],
    };
    save({ trips: [t, ...data().trips] }, "Plan saved", () => seeTrip(t.id));
  };
  return (
    <>
      <div class="heading">
        <h1>Outfit planner</h1>
        <button class="btn" onClick={() => shuffle(seed() + 1)}>
          <Icon name="shuffle" />
          Shuffle
        </button>
      </div>
      <div class="planner">
        <aside class="panel stack">
          <h2>Plan a day or trip</h2>
          <label>
            Destination or occasion
            <input
              value={tripName()}
              maxlength={100}
              placeholder="Weekend in Chicago"
              onInput={(e) => destination(e.currentTarget.value)}
            />
          </label>
          <div class="pair">
            <label>
              Start date
              <input
                type="date"
                value={start()}
                onChange={(e) => depart(e.currentTarget.value)}
              />
            </label>
            <label>
              Days
              <select
                value={days()}
                onChange={(e) => duration(+e.currentTarget.value)}
              >
                <For each={Array.from({ length: 14 }, (_, i) => i + 1)}>
                  {(n) => <option>{n}</option>}
                </For>
              </select>
            </label>
          </div>
          <label>
            Season
            <select
              value={season()}
              onChange={(e) => setSeason(e.currentTarget.value)}
            >
              <For each={seasons}>{(s) => <option>{s}</option>}</For>
            </select>
          </label>
          <label>
            Expected weather
            <select
              value={weather()}
              onChange={(e) => forecast(e.currentTarget.value)}
            >
              <option>Warm</option>
              <option>Mild</option>
              <option>Cold</option>
            </select>
          </label>
          <label>
            Style
            <select
              value={style()}
              onChange={(e) => styleAs(e.currentTarget.value)}
            >
              <For each={styles}>{(s) => <option>{s}</option>}</For>
            </select>
          </label>
          <p>
            Set the conditions you expect. Suggestions use your season tags,
            colors, favorites and wear history. Stored and retired pieces stay
            out.
          </p>
          <button
            class="btn blue"
            disabled={!suggestions().length || !start() || busy()}
            onClick={store}
          >
            <Icon name="planner" />
            Save packing list
          </button>
          <Show when={data().trips.length}>
            <h3>Saved plans</h3>
            <For each={data().trips}>
              {(t) => (
                <button class="row" onClick={() => seeTrip(t.id)}>
                  <span>
                    {t.name}
                    <small>
                      {pretty(t.start)} · {t.days.length} days
                    </small>
                  </span>
                  <Icon name="right" />
                </button>
              )}
            </For>
          </Show>
        </aside>
        <div>
          <div class="line">
            <h2>{days() === 1 ? "Your day" : "Daily looks"}</h2>
            <small>{new Set(suggestions().flat()).size} pieces</small>
          </div>
          <Show
            when={
              weather() === "Cold" &&
              suggestions().some(
                (d) =>
                  !d.some((id) =>
                    ["Layers", "Knitwear"].includes(find(id).category),
                  ),
              )
            }
          >
            <p class="alert">
              Some days have no outer layer. Check season tags before packing.
            </p>
          </Show>
          <div class="looks">
            <For
              each={suggestions()}
              fallback={<p>No top and bottom available in this season.</p>}
            >
              {(ids, j) => (
                <LookCard
                  ids={ids}
                  title={
                    start() ? pretty(step(start(), j())) : "Day " + (j() + 1)
                  }
                  planned={start() ? step(start(), j()) : undefined}
                  eligible={usable()}
                  override={custom(j())?.id}
                  pick={(id) => setOverrides({ ...overrides(), [j()]: id })}
                />
              )}
            </For>
          </div>
        </div>
      </div>
      <Show when={plan()}>
        {(t) => <Packing trip={t()} close={() => seeTrip(0)} />}
      </Show>
    </>
  );
}
export function Stats() {
  const go = useNavigate(),
    [days, period] = createSignal(90),
    [season, set] = createSignal(currentSeason());
  const cutoff = () => step(today(), 1 - days());
  const counts = createMemo(() =>
    items()
      .map((p) => ({
        ...p,
        n: p.wears.filter((d) => d >= cutoff() && d <= today()).length,
      }))
      .sort((a, b) => b.n - a.n),
  );
  const review = () =>
    counts().filter(
      (p) =>
        p.status === "active" &&
        inSeason(p, season()) &&
        !p.n &&
        (p.since <= cutoff() || !!last(p)),
    );
  const history = createMemo(() =>
    [...new Set(items().flatMap((p) => p.wears))]
      .filter((d) => d >= cutoff())
      .sort()
      .reverse(),
  );
  const list = (a: (Piece & { n: number })[]) => (
    <For each={a}>
      {(p) => (
        <button class="row" onClick={() => inspect(p.id)}>
          <Picture i={p} />
          <span>
            {p.name}
            <small>
              {last(p) ? "Last worn " + pretty(last(p)!) : "No wear logged"}
            </small>
          </span>
          <b>{p.n}×</b>
          <Icon name="right" />
        </button>
      )}
    </For>
  );
  return (
    <>
      <div class="heading">
        <h1>Wear stats</h1>
        <select
          aria-label="Statistics period"
          value={days()}
          onChange={(e) => period(+e.currentTarget.value)}
        >
          <For each={[30, 60, 90, 180, 365]}>
            {(x) => <option value={x}>Last {x} days</option>}
          </For>
        </select>
      </div>
      <div class="totals">
        <For
          each={[
            [history().length, "Days logged"],
            [counts().reduce((sum, p) => sum + p.n, 0), "Item wears"],
            [counts().filter((p) => p.n).length, "Pieces worn"],
            [items().filter((i) => i.status === "stored").length, "In storage"],
          ]}
        >
          {([n, label]) => (
            <div class="panel">
              <b>{n}</b>
              <p>{label}</p>
            </div>
          )}
        </For>
      </div>
      <div class="columns">
        <section class="panel">
          <h2>Most worn</h2>
          {list(
            counts()
              .filter((p) => p.n)
              .slice(0, 10),
          )}
          <Show when={!history().length}>
            <p>
              Open a piece or outfit and tap “Wore today” to start tracking.
              Each piece counts once per day.
            </p>
          </Show>
        </section>
        <section class="panel">
          <div class="line">
            <h2>Review for retirement</h2>
            <select
              aria-label="Review season"
              value={season()}
              onChange={(e) => set(e.currentTarget.value)}
            >
              <For each={seasons}>{(s) => <option>{s}</option>}</For>
            </select>
          </div>
          <p>
            In rotation for {season().toLowerCase()} with no logged wear in{" "}
            {days()} days. New pieces get a full tracking period. Nothing
            retires automatically.
          </p>
          <Show
            when={review().length}
            fallback={<h3>No pieces due for review</h3>}
          >
            {list(review())}
          </Show>
        </section>
        <section class="panel">
          <h2>Wear history</h2>
          <For
            each={history()}
            fallback={<p>Logged items will appear here by date.</p>}
          >
            {(d) => (
              <div>
                <h3>{pretty(d)}</h3>
                <div class="wrap">
                  <For each={items().filter((p) => p.wears.includes(d))}>
                    {(p) => (
                      <button
                        class="tiny"
                        onClick={() => inspect(p.id)}
                        title={p.name}
                      >
                        <Picture i={p} />
                      </button>
                    )}
                  </For>
                </div>
              </div>
            )}
          </For>
        </section>
        <section class="panel">
          <h2>Inventory</h2>
          <For each={Object.keys(stateName)}>
            {(k) => (
              <button
                class="row"
                onClick={() => {
                  reset();
                  apply({ ...clearFilter, status: k });
                  go("/");
                }}
              >
                <span>{stateName[k]}</span>
                <b>{items().filter((p) => p.status === k).length}</b>
                <Icon name="right" />
              </button>
            )}
          </For>
          <button
            class="row"
            onClick={() => {
              reset();
              apply({ ...clearFilter, wear: "never" });
              go("/");
            }}
          >
            <span>No wear recorded</span>
            <b>
              {
                items().filter((p) => p.status !== "retired" && !p.wears.length)
                  .length
              }
            </b>
            <Icon name="right" />
          </button>
        </section>
      </div>
    </>
  );
}
