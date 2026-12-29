import {
  createSignal,
  createMemo,
  For,
  Show,
  Match,
  Switch,
  untrack,
  onSettled,
} from "solid-js";
import { MembershipDialog } from "./membership";
import { useNavigate } from "@solidjs/router";
import { Heart, Picture, Icon, Pieces, Seasons, Modal } from "./common";
import {
  categories,
  seasons,
  iso,
  source,
  inSeason,
  rank,
  pretty,
  last,
  toggle,
  empty,
  upload,
  uniqueTags,
  validTags,
  removalPlan,
  type Piece,
} from "./model";
import {
  items,
  cat,
  category,
  clear,
  clearFilter,
  query,
  search,
  mode,
  setMode,
  begin,
  reset,
  filter,
  apply,
  show,
  dialog,
  hide,
  sort,
  setSort,
  today,
  picked,
  pick,
  notice,
  inspect,
  find,
  selected,
  reverse,
  flip,
  data,
  update,
  wear,
  save,
  busy,
  editing,
  report,
  logout,
  record,
  load,
} from "./state";
const orders = [
  "Featured",
  "Album order",
  "Name A–Z",
  "Most worn",
  "Least worn",
  "Last worn",
];
const states = {
  active: "In rotation",
  stored: "In storage",
  retired: "Retired",
};
const state = (p: Piece) => states[p.status as keyof typeof states];
const unique = (a: string[]) => [...new Set(a.filter(Boolean))].sort();
const availableTags = () =>
  uniqueTags(items().flatMap((i) => i.tags)).sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: "base" }),
  );
const count = () =>
  Object.entries(filter()).filter(
    ([k, v]) => clearFilter[k as keyof typeof clearFilter] !== v,
  ).length;
const activeLabels = () => {
  const f = filter();
  return [
    f.season,
    f.color,
    f.tag,
    f.favorite ? "Favorites" : "",
    f.location === "~" ? "Unassigned" : f.location,
    ({ all: "All statuses", current: "", ...states } as Record<string, string>)[
      f.status
    ],
    f.wear === "never" ? "Never logged" : f.wear ? "Worn today" : "",
  ]
    .filter(Boolean)
    .join(" · ");
};
function visibleItems() {
  const f = filter(),
    terms = query().trim().toLowerCase().split(/\s+/);
  return items()
    .filter(
      (i) =>
        (f.status === "all" ||
          (f.status === "current"
            ? i.status !== "retired"
            : i.status === f.status)) &&
        (mode() !== "look" || i.status === "active") &&
        (cat() === "All items" || cat() === i.category) &&
        (!f.favorite || i.favorite) &&
        (!f.tag ||
          i.tags.some((t) => t.toLowerCase() === f.tag.toLowerCase())) &&
        inSeason(i, f.season) &&
        (!f.color || i.color === f.color) &&
        (!f.location ||
          (f.location === "~" ? !i.location : i.location === f.location)) &&
        (!f.wear ||
          (f.wear === "never" ? !i.wears.length : i.wears.includes(today()))) &&
        terms.every((t) =>
          [
            i.name,
            i.category,
            i.color,
            i.location,
            i.notes,
            ...i.seasons,
            ...i.tags,
          ]
            .join(" ")
            .toLowerCase()
            .includes(t),
        ),
    )
    .sort((a, b) => {
      switch (sort()) {
        case "Album order":
          return a.id - b.id;
        case "Name A–Z":
          return a.name.localeCompare(b.name);
        case "Most worn":
          return b.wears.length - a.wears.length;
        case "Least worn":
          return a.wears.length - b.wears.length;
        case "Last worn":
          return (last(b) || "").localeCompare(last(a) || "");
        default:
          return rank(a) - rank(b);
      }
    });
}
function pickItem(id: number) {
  if (!picked().includes(id) && mode() === "look" && picked().length >= 12)
    return notice("Choose up to 12 pieces.");
  pick(toggle(picked(), id));
}
export function Closet() {
  const visible = createMemo(visibleItems);
  const title = () =>
    mode() === "look"
      ? "Build an outfit"
      : mode() === "bulk"
        ? "Select items"
        : filter().favorite
          ? "Favorites"
          : filter().status === "retired"
            ? "Retired items"
            : filter().status === "stored"
              ? "In storage"
              : "My closet";
  return (
    <>
      <div class="heading">
        <div class="title">
          <h1>{title()}</h1>
          <span class="count">
            {visible().length} {visible().length === 1 ? "item" : "items"}
          </span>
        </div>
        <div class="actions">
          <Show
            when={mode()}
            fallback={
              <>
                <button
                  class="btn"
                  disabled={!items().length}
                  onClick={() => begin("look")}
                >
                  <Icon name="closet" />
                  Build outfit
                </button>
                <button class="btn blue" onClick={() => show("add")}>
                  <Icon name="plus" />
                  Add item
                </button>
              </>
            }
          >
            <button class="btn" onClick={reset}>
              Cancel
            </button>
            <Show when={mode() === "bulk"}>
              <button
                class="btn"
                onClick={() =>
                  pick([
                    ...new Set([...picked(), ...visible().map((i) => i.id)]),
                  ])
                }
              >
                Select visible
              </button>
            </Show>
          </Show>
        </div>
      </div>
      <div class="controls">
        <div class="tabs">
          <For
            each={[
              "All items",
              ...categories.filter((c) =>
                items().some((i) => i.category === c),
              ),
            ]}
          >
            {(c) => (
              <button
                class={"chip " + (cat() === c ? "chosen" : "")}
                aria-pressed={cat() === c ? "true" : "false"}
                onClick={() => category(c)}
              >
                {c}
              </button>
            )}
          </For>
        </div>
        <div class="tools">
          <label class="search">
            <Icon name="search" />
            <input
              type="search"
              aria-label="Search closet"
              placeholder="Search closet"
              value={query()}
              onInput={(e) => search(e.currentTarget.value)}
            />
          </label>
          <button
            class={"btn slim " + (count() ? "tint" : "")}
            onClick={() => show("filters")}
          >
            <Icon name="filter" />
            Filters{count() ? " · " + count() : ""}
          </button>
          <button
            title={"Sort by " + sort()}
            aria-label="Sort closet"
            class="icon bordered"
            onClick={() => show("sort")}
          >
            <Icon name="sort" />
          </button>
          <Show when={!mode()}>
            <button
              title="Select multiple items"
              aria-label="Select multiple items"
              class="icon bordered"
              disabled={!items().length}
              onClick={() => setMode("bulk")}
            >
              <Icon name="select" />
            </button>
          </Show>
        </div>
      </div>
      <Show when={count() > 0}>
        <div class="wrap applied">
          {activeLabels()}
          <button class="link" onClick={clear}>
            Reset
          </button>
        </div>
      </Show>
      <Show when={mode()}>
        <p>
          {mode() === "look"
            ? "Choose pieces to combine, then preview and save your outfit."
            : "Select pieces to change their tags, location, status or seasons together."}
        </p>
      </Show>
      <div class="catalog-grid">
        <For each={visible()}>
          {(i) => (
            <article
              class={"card " + (picked().includes(i.id) ? "selected" : "")}
            >
              <button
                class="opener"
                onClick={() => (mode() ? pickItem(i.id) : inspect(i.id))}
              >
                <div class="photo">
                  <Picture i={i} decorative />
                  <Show when={i.status !== "active"}>
                    <span class="flag">{state(i)}</span>
                  </Show>
                </div>
                <h3>{i.name}</h3>
                <div class="sub">
                  <span>{i.category}</span>
                  <span class="wear">
                    {i.wears.length} {i.wears.length === 1 ? "wear" : "wears"}
                  </span>
                </div>
              </button>
              <Show when={mode()} fallback={<Heart i={i} />}>
                <span class="mark">
                  {picked().includes(i.id) && <Icon name="check" />}
                </span>
              </Show>
            </article>
          )}
        </For>
      </div>
      <Show when={!visible().length}>
        <div class="empty">
          <Show
            when={items().length}
            fallback={
              <>
                <Icon name="closet" />
                <h2>Your closet is empty</h2>
                <p>
                  Add a photo of your first piece to start building outfits.
                </p>
                <button
                  class="link"
                  onClick={() => {
                    reset();
                    show("add");
                  }}
                >
                  Add your first item
                </button>
              </>
            }
          >
            <Icon name="search" />
            <h2>No matching items</h2>
            <button
              class="link"
              onClick={() => {
                reset();
                apply({ ...clearFilter, status: "all" });
              }}
            >
              Show my closet
            </button>
          </Show>
        </div>
      </Show>
      <Show when={mode()}>
        <div class="tray">
          <button class="icon" onClick={reset} aria-label="Stop selecting">
            <Icon name="close" />
          </button>
          <b>{picked().length} selected</b>
          <div class="mini">
            <For each={picked().slice(-5)}>
              {(id) => (
                <button
                  onClick={() => pickItem(id)}
                  aria-label={"Unselect " + find(id).name}
                >
                  <Picture i={find(id)} />
                </button>
              )}
            </For>
          </div>
          <button
            class="btn blue"
            disabled={!picked().length}
            onClick={() => show(mode())}
          >
            {mode() === "look" ? "Preview outfit" : "Edit selected"}
          </button>
        </div>
      </Show>
    </>
  );
}

function Filters() {
  const [f, set] = createSignal({ ...untrack(filter) });
  const field = (k: keyof typeof clearFilter, v: string) =>
    set((a) => ({ ...a, [k]: v }));
  return (
    <Modal title="Filters">
      <div class="stack">
        <label>
          Status
          <select
            value={f().status}
            onChange={(e) => field("status", e.currentTarget.value)}
          >
            <option value="current">All except retired</option>
            <option value="active">In rotation</option>
            <option value="stored">In storage</option>
            <option value="retired">Retired</option>
            <option value="all">All statuses</option>
          </select>
        </label>
        <label>
          Season
          <select
            value={f().season}
            onChange={(e) => field("season", e.currentTarget.value)}
          >
            <option value="">Any season</option>
            <For each={seasons}>{(s) => <option>{s}</option>}</For>
          </select>
          <small>Includes year-round pieces.</small>
        </label>
        <label>
          Tag
          <select
            aria-label="Filter by tag"
            value={f().tag}
            onChange={(e) => field("tag", e.currentTarget.value)}
          >
            <option value="">Any tag</option>
            <For each={availableTags()}>{(t) => <option>{t}</option>}</For>
          </select>
        </label>
        <label>
          Location
          <select
            value={f().location}
            onChange={(e) => field("location", e.currentTarget.value)}
          >
            <option value="">Any location</option>
            <option value="~">No location set</option>
            <For each={unique(items().map((i) => i.location))}>
              {(l) => <option>{l}</option>}
            </For>
          </select>
        </label>
        <div class="pair">
          <label>
            Color
            <select
              value={f().color}
              onChange={(e) => field("color", e.currentTarget.value)}
            >
              <option value="">Any color</option>
              <For each={unique(items().map((i) => i.color))}>
                {(c) => <option>{c}</option>}
              </For>
            </select>
          </label>
          <label>
            Wear history
            <select
              value={f().wear}
              onChange={(e) => field("wear", e.currentTarget.value)}
            >
              <option value="">Any</option>
              <option value="never">Never logged</option>
              <option value="today">Worn today</option>
            </select>
          </label>
        </div>
        <label class="check">
          <input
            type="checkbox"
            checked={f().favorite}
            onChange={() => set((v) => ({ ...v, favorite: !v.favorite }))}
          />
          Favorites only
        </label>
        <div class="pair">
          <button class="btn" onClick={() => set({ ...clearFilter })}>
            Reset
          </button>
          <button
            class="btn blue"
            onClick={() => {
              apply(f());
              hide();
            }}
          >
            Apply filters
          </button>
        </div>
      </div>
    </Modal>
  );
}

function Details() {
  const go = useNavigate(),
    item = selected,
    img = () => (reverse() ? find(76) : item());
  const [day, when] = createSignal(iso());
  const worn = () => item().wears.includes(today());
  return (
    <Modal title={item().name}>
      <div class="stack">
        <div class="hero">
          <Picture i={img()} />
          <Heart i={item()} />
        </div>
        <div class="line">
          <p>
            {[item().category, item().color, state(item())]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <button class="link" onClick={() => show("edit")}>
            <Icon name="edit" />
            Edit
          </button>
        </div>
        <Show when={item().id === 75 && !data().split && find(76)}>
          <div class="line">
            <button class="link" onClick={() => flip(!reverse())}>
              {reverse() ? "View front" : "View back"}
            </button>
            <button class="link" onClick={() => show("review")}>
              Review pairing
            </button>
          </div>
        </Show>
        <div class="line">
          <b>
            {item().wears.length} {item().wears.length === 1 ? "wear" : "wears"}
          </b>
          <small>
            {last(item())
              ? "Last worn " + pretty(last(item())!)
              : "No wear logged yet"}
          </small>
        </div>
        <div class="pair">
          <button
            disabled={busy()}
            class={"btn " + (!worn() ? "blue" : "")}
            onClick={() => wear([item().id], today(), worn())}
          >
            <Icon name="check" />
            {worn() ? "Undo today" : "Wore today"}
          </button>
          <button
            class="btn"
            disabled={item().status !== "active"}
            onClick={() => {
              begin("look", [item().id]);
              go("/");
            }}
          >
            <Icon name="closet" />
            Build outfit
          </button>
        </div>
        <details>
          <summary>Wear log and past dates</summary>
          <div class="pair">
            <input
              type="date"
              aria-label="Wear date"
              value={day()}
              onChange={(e) => when(e.currentTarget.value)}
              max={today()}
            />
            <button
              class="btn"
              disabled={
                !day() || day() > today() || item().wears.includes(day())
              }
              onClick={() => wear([item().id], day())}
            >
              Log wear
            </button>
          </div>
          <For each={item().wears.toReversed()}>
            {(d) => (
              <button class="row" onClick={() => wear([item().id], d, true)}>
                <span>{pretty(d)}</span>Remove <Icon name="close" />
              </button>
            )}
          </For>
        </details>
        <div class="features">
          <div>
            <small>Season</small>
            {item().seasons.length && item().seasons.length < 4
              ? item().seasons.join(", ")
              : "All seasons"}
          </div>
          <div>
            <small>Location</small>
            {item().location || "Unassigned"}
          </div>
        </div>
        <div class="wrap">
          <For each={item().tags}>
            {(t) => (
              <button
                class="tag"
                onClick={() => {
                  reset();
                  apply({
                    ...clearFilter,
                    tag:
                      availableTags().find(
                        (tag) => tag.toLowerCase() === t.toLowerCase(),
                      ) || t,
                    status: item().status === "retired" ? "all" : "current",
                  });
                  go("/");
                }}
              >
                {t}
              </button>
            )}
          </For>
        </div>
        <Show when={item().notes}>
          <p>{item().notes}</p>
        </Show>
        <div class="line">
          <Show when={img().original?.startsWith("https://photos.google.com/")}>
            <a
              target="_blank"
              rel="noreferrer"
              class="link"
              href={img().original}
            >
              Original in Google Photos <Icon name="external" />
            </a>
          </Show>
          <a download={"vutadex-" + img().id} class="link" href={source(img())}>
            Download <Icon name="download" />
          </a>
        </div>
        <Show when={img().original}>
          <small>
            Studio images are AI recreations. Check the original for exact
            colors, labels and prints.
          </small>
        </Show>
        <button
          class="btn"
          disabled={busy()}
          onClick={() =>
            update(
              item(),
              { status: item().status === "active" ? "retired" : "active" },
              "Status saved",
            )
          }
        >
          <Icon name="box" />
          {item().status === "active" ? "Retire item" : "Return to rotation"}
        </button>
        <button
          class="btn danger"
          disabled={busy()}
          onClick={() => show("delete")}
        >
          <Icon name="trash" />
          Delete item
        </button>
      </div>
    </Modal>
  );
}

function DeleteItem() {
  const item = untrack(selected);
  const plan = removalPlan(untrack(data), item.id);
  const cancel = () => {
    report("");
    show("detail");
  };
  return (
    <Modal title="Delete this item?" close={cancel}>
      <div class="stack">
        <div class="delete-preview">
          <Picture i={item} />
          <div>
            <h3>{item.name}</h3>
            <p>
              {item.category} · {item.wears.length}{" "}
              {item.wears.length === 1 ? "wear" : "wears"}
            </p>
          </div>
        </div>
        <p>
          This permanently removes{" "}
          {plan.pictures === 2 ? "both the front and back photos" : "the photo"}
          , tags and wear history from your closet. You can retire the item
          instead to keep its history.
        </p>
        <Show when={item.original}>
          <small>Your original in Google Photos stays unchanged.</small>
        </Show>
        <Show when={plan.affectedOutfits || plan.affectedTrips}>
          <div class="removal-impact">
            <b>Also affected</b>
            <Show when={plan.affectedOutfits}>
              <p>
                {plan.affectedOutfits} saved{" "}
                {plan.affectedOutfits === 1 ? "outfit" : "outfits"} will lose
                this item.
              </p>
            </Show>
            <Show when={plan.emptiedOutfits}>
              <p>
                {plan.emptiedOutfits} empty{" "}
                {plan.emptiedOutfits === 1 ? "outfit" : "outfits"} will be
                deleted.
              </p>
            </Show>
            <Show when={plan.affectedTrips}>
              <p>
                {plan.affectedTrips} packing{" "}
                {plan.affectedTrips === 1 ? "list" : "lists"} will lose this
                item. Dates will stay the same.
              </p>
            </Show>
          </div>
        </Show>
        <div class="pair">
          <button class="btn" disabled={busy()} onClick={cancel}>
            Cancel
          </button>
          <button
            class="btn destructive"
            disabled={busy()}
            onClick={() => save(plan.next, "Item deleted", hide)}
          >
            {busy() ? "Deleting…" : "Delete permanently"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function Editor() {
  const editing = untrack(dialog) === "edit";
  const [v, set] = createSignal<Piece>(
    editing ? { ...untrack(selected) } : empty(),
  );
  const back =
    editing && untrack(reverse) && untrack(v).id === 75 && !untrack(data).split
      ? untrack(() => find(76))
      : undefined;
  const [tags, setTags] = createSignal(untrack(v).tags.join(", ")),
    [preview, display] = createSignal(""),
    [working, work] = createSignal(false);
  let file: File | undefined,
    uploaded = "",
    local = "";
  onSettled(() => () => {
    if (local) URL.revokeObjectURL(local);
  });
  function patch(p: Partial<Piece>) {
    set((i) => ({ ...i, ...p }));
  }
  async function persist() {
    if (working() || busy()) return;
    const t = uniqueTags(tags().split(","));
    if (!v().name.trim()) return report("Enter an item name.");
    if (!validTags(t))
      return report("Use up to 40 tags, each up to 64 characters.");
    if (!editing && !file) return report("Choose a photo first.");
    const current = record();
    const draft = v();
    work(true);
    report("");
    try {
      if (!current) return;
      if (file && !uploaded) uploaded = await upload(file, current.user.id);
      if (record() !== current)
        return report("Your closet changed. Reopen the item to continue.");
      const item: Piece = {
        ...draft,
        name: draft.name.trim(),
        tags: t,
        color: draft.color.trim(),
        location: draft.location.trim(),
      };
      // Editing while viewing the back should replace that photo only.
      const changed = (piece: Piece) => {
        if (!uploaded || piece.id !== (back?.id ?? item.id)) return piece;
        const next = { ...piece, photo: uploaded };
        delete next.original;
        return next;
      };
      await save(
        {
          items: editing
            ? data().items.map((i) => changed(i.id === item.id ? item : i))
            : [changed(item), ...data().items],
        },
        "Item saved",
        () => {
          if (editing) show("detail");
          else {
            reset();
            setSort("Featured");
            if (item.status === "retired")
              apply({ ...clearFilter, status: "retired" });
          }
        },
      );
    } catch (e) {
      if (e instanceof Error && e.message === "session") await load();
      else if (e instanceof Error && e.message === "limit")
        report(
          "Upload limit reached. Finish saving any pending items and try again later.",
        );
      else
        report(
          "Could not upload this photo. Check your connection or try a JPEG, PNG or WebP.",
        );
    } finally {
      work(false);
    }
  }
  return (
    <Modal title={editing ? "Edit item" : "Add an item"} locked={working()}>
      <form
        class="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void persist();
        }}
      >
        <label class="upload">
          <Show
            when={preview()}
            fallback={
              editing ? <Picture i={back || v()} /> : <Icon name="plus" />
            }
          >
            <img src={preview()} alt="Selected" />
          </Show>
          <span>
            {back
              ? "Replace back photo"
              : editing
                ? "Replace photo"
                : "Choose a photo"}
            <small>
              {editing
                ? "Keep the current picture or choose a new one."
                : "New photos are saved without studio retouching."}
            </small>
          </span>
          <input
            type="file"
            disabled={working()}
            required={!editing}
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => {
              file = e.currentTarget.files?.[0];
              uploaded = "";
              if (local) URL.revokeObjectURL(local);
              local = file ? URL.createObjectURL(file) : "";
              display(local);
            }}
          />
        </label>
        <Show when={preview() && editing}>
          <button
            type="button"
            class="link"
            disabled={working()}
            onClick={(e) => {
              const input =
                e.currentTarget.form?.querySelector<HTMLInputElement>(
                  'input[type="file"]',
                );
              if (input) input.value = "";
              file = undefined;
              uploaded = "";
              if (local) URL.revokeObjectURL(local);
              local = "";
              display("");
            }}
          >
            Keep current photo
          </button>
        </Show>
        <label>
          Item name
          <input
            required
            maxlength={120}
            value={v().name}
            onInput={(e) => patch({ name: e.currentTarget.value })}
            placeholder="Navy Oxford shirt"
          />
        </label>
        <div class="pair">
          <label>
            Category
            <select
              value={v().category}
              onChange={(e) => patch({ category: e.currentTarget.value })}
            >
              <For each={categories}>{(c) => <option>{c}</option>}</For>
            </select>
          </label>
          <label>
            Color
            <input
              value={v().color}
              maxlength={60}
              onInput={(e) => patch({ color: e.currentTarget.value })}
              placeholder="Navy"
            />
          </label>
        </div>
        <Seasons value={v().seasons} set={(seasons) => patch({ seasons })} />
        <div class="pair">
          <label>
            Status
            <select
              value={v().status}
              onChange={(e) => patch({ status: e.currentTarget.value })}
            >
              <For each={Object.entries(states)}>
                {([key, val]) => <option value={key}>{val}</option>}
              </For>
            </select>
          </label>
          <label>
            Location
            <input
              list="locations"
              value={v().location}
              onInput={(e) => patch({ location: e.currentTarget.value })}
              maxlength={120}
              placeholder="Shelf or box"
            />
          </label>
        </div>
        <label>
          Tags
          <input
            aria-label="Tags"
            value={tags()}
            onInput={(e) => setTags(e.currentTarget.value)}
            placeholder="linen, travel, short sleeve"
          />
          <small>
            Separate tags with commas. Tap a tag on an item to filter your
            closet.
          </small>
        </label>
        <label>
          Notes
          <textarea
            rows={2}
            value={v().notes}
            maxlength={2000}
            onInput={(e) => patch({ notes: e.currentTarget.value })}
            placeholder="Fit, brand or care instructions"
          />
        </label>
        <button class="btn blue" disabled={working() || busy()}>
          {working() ? "Saving…" : editing ? "Save changes" : "Add to closet"}
        </button>
      </form>
    </Modal>
  );
}
function Bulk() {
  const [status, assign] = createSignal(""),
    [location, locate] = createSignal(""),
    [tags, editTags] = createSignal(""),
    [action, tagAction] = createSignal("add"),
    [replacement, use] = createSignal(false),
    [group, setGroup] = createSignal<string[]>([]);
  const selectedTags = () => uniqueTags(tags().split(","));
  function applyChanges() {
    const tags = selectedTags();
    const remove = new Set(tags.map((t) => t.toLowerCase()));
    const items = data().items.map((i) => {
      if (!picked().includes(i.id)) return i;
      return {
        ...i,
        status: status() || i.status,
        location: location().trim() || i.location,
        seasons: replacement() ? group() : i.seasons,
        tags: !tags.length
          ? i.tags
          : action() === "add"
            ? uniqueTags([...i.tags, ...tags])
            : i.tags.filter((t) => !remove.has(t.toLowerCase())),
      };
    });
    if (items.some((i) => !validTags(i.tags)))
      return report(
        "Each piece can have up to 40 tags, each up to 64 characters.",
      );
    void save(
      { items },
      "Updated " +
        picked().length +
        (picked().length === 1 ? " piece" : " pieces"),
      reset,
    );
  }
  return (
    <Modal title={"Edit " + picked().length + " selected"}>
      <div class="stack">
        <label>
          Status
          <select
            value={status()}
            onChange={(e) => assign(e.currentTarget.value)}
          >
            <option value="">Leave unchanged</option>
            <For each={Object.entries(states)}>
              {([k, v]) => <option value={k}>{v}</option>}
            </For>
          </select>
        </label>
        <label>
          Location
          <input
            maxlength={120}
            placeholder="Leave unchanged"
            list="locations"
            value={location()}
            onInput={(e) => locate(e.currentTarget.value)}
          />
          <small>
            Choose “In storage” to keep boxed clothes out of suggestions.
          </small>
        </label>
        <div class="pair">
          <label>
            Tags
            <select
              aria-label="Tag action"
              value={action()}
              onChange={(e) => tagAction(e.currentTarget.value)}
            >
              <option value="add">Add tags</option>
              <option value="remove">Remove tags</option>
            </select>
          </label>
          <label>
            Separate with commas
            <input
              aria-label="Selected tags"
              placeholder="linen, travel"
              value={tags()}
              onInput={(e) => editTags(e.currentTarget.value)}
            />
          </label>
        </div>
        <label class="check">
          <input
            type="checkbox"
            checked={replacement()}
            onChange={() => use(!replacement())}
          />
          Replace season tags
        </label>
        <Show when={replacement()}>
          <Seasons value={group()} set={setGroup} />
        </Show>
        <button
          class="btn blue"
          disabled={
            (!status() &&
              !location().trim() &&
              !replacement() &&
              !selectedTags().length) ||
            busy()
          }
          onClick={applyChanges}
        >
          Apply changes
        </button>
      </div>
    </Modal>
  );
}
function Preview() {
  const go = useNavigate(),
    [name, label] = createSignal(untrack(editing)?.name || "");
  return (
    <Modal title="Outfit preview">
      <div class="stack">
        <Pieces
          ids={picked()}
          remove={(id) => {
            if (picked().length === 1) hide();
            pickItem(id);
          }}
        />
        <p>
          {picked()
            .map((id) => find(id).name)
            .join(" · ")}
        </p>
        <label>
          Outfit name
          <input
            value={name()}
            onInput={(e) => label(e.currentTarget.value)}
            maxlength={100}
            placeholder="Weekend layers"
          />
        </label>
        <div class="pair">
          <button class="btn" onClick={hide}>
            Keep choosing
          </button>
          <button
            class="btn blue"
            disabled={!picked().length || busy()}
            onClick={() => {
              const look = {
                id: editing()?.id || Date.now(),
                ids: picked(),
                name: name().trim() || "Outfit " + (data().outfits.length + 1),
              };
              save(
                {
                  outfits: [
                    look,
                    ...data().outfits.filter((l) => l.id !== look.id),
                  ],
                },
                "Outfit saved",
                () => {
                  reset();
                  go("/outfits");
                },
              );
            }}
          >
            Save outfit
          </button>
        </div>
      </div>
    </Modal>
  );
}
function Review() {
  const used = () =>
    find(76)?.wears.length > 0 ||
    data().trips.some((t) => t.days.flat().includes(76)) ||
    data().outfits.some((l) => l.ids.includes(76));
  return (
    <Modal title="Review album matches">
      <div class="stack">
        <p>
          These photos may show the same item. Open a photo to compare with the
          original. Retire duplicates without losing them.
        </p>
        <For
          each={[
            [14, 15],
            [63, 64],
            [75, 76],
          ].filter((a) => a.every(find))}
        >
          {([a, b]) => (
            <div>
              <div class="pair">
                <For each={[a, b]}>
                  {(id) => (
                    <button
                      class="compare"
                      onClick={() => {
                        inspect(!data().split && id === 76 ? 75 : id);
                        flip(!data().split && id === 76);
                      }}
                    >
                      <Picture i={find(id)} />
                      {find(id).name}
                    </button>
                  )}
                </For>
              </div>
              <Show when={a === 75}>
                <p>
                  {data().split
                    ? "These photos are separate."
                    : "These views are paired as one item."}
                </p>
                <button
                  class="btn"
                  disabled={data().split && used()}
                  onClick={() =>
                    save(
                      { split: !data().split },
                      data().split ? "Views paired" : "Views separated",
                    )
                  }
                >
                  {data().split ? "Pair as one item" : "Split into two items"}
                </button>
              </Show>
            </div>
          )}
        </For>
      </div>
    </Modal>
  );
}
function Account() {
  const go = useNavigate();
  function exportData() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data(), null, 2)], { type: "application/json" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "Vutadex-" + today() + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  return (
    <Modal title="My wardrobe">
      <div class="stack">
        <p class="break-all">{record()?.user.email}</p>
        <Show when={record()?.membership}>
          {(membership) => (
            <button class="row" onClick={() => show("membership")}>
              <Icon name="outfits" />
              <span>
                Vutadex {membership().plan === "plus" ? "Plus" : "Free"}
                <small>
                  {membership().canManage
                    ? "Manage billing and plan"
                    : membership().plan === "plus"
                      ? "Your plan and usage"
                      : "Explore Plus and AI styling"}
                </small>
              </span>
              <Icon name="right" />
            </button>
          )}
        </Show>
        <button
          class="row"
          onClick={() => {
            begin("bulk");
            go("/");
          }}
        >
          <Icon name="select" />
          <span>
            Organize multiple items
            <small>Set tags, seasons, storage boxes or status</small>
          </span>
          <Icon name="right" />
        </button>
        <For each={["stored", "retired"] as const}>
          {(s) => (
            <button
              class="row"
              onClick={() => {
                reset();
                apply({ ...clearFilter, status: s });
                go("/");
              }}
            >
              <Icon name="box" />
              <span>{states[s]}</span>
              {items().filter((i) => i.status === s).length}
              <Icon name="right" />
            </button>
          )}
        </For>
        <Show when={find(75) && find(76)}>
          <button class="row" onClick={() => show("review")}>
            <Icon name="closet" />
            <span>
              Review album matches
              <small>Check similar shirts and paired photos</small>
            </span>
            <Icon name="right" />
          </button>
        </Show>
        <button class="row" onClick={exportData}>
          <Icon name="download" />
          <span>
            Export my data
            <small>JSON with private links, no embedded photos</small>
          </span>
        </button>
        <button class="btn" onClick={logout} disabled={busy()}>
          <Icon name="logout" />
          Sign out
        </button>
      </div>
    </Modal>
  );
}
export function Dialogs() {
  return (
    <>
      <datalist id="locations">
        <For
          each={unique([
            "Closet",
            "Dresser",
            "Downstairs · Box 1",
            "Downstairs · Box 2",
            ...items().map((i) => i.location),
          ])}
        >
          {(l) => <option value={l} />}
        </For>
      </datalist>
      <Switch>
        <Match when={dialog() === "sort"}>
          <Modal title="Sort closet">
            <For each={orders}>
              {(o) => (
                <button
                  class="row"
                  onClick={() => {
                    setSort(o);
                    hide();
                  }}
                >
                  <span>{o}</span>
                  {o === sort() && <Icon name="check" />}
                </button>
              )}
            </For>
          </Modal>
        </Match>
        <Match when={dialog() === "filters"}>
          <Filters />
        </Match>
        <Match when={dialog() === "membership"}>
          <MembershipDialog />
        </Match>
        <Match
          when={
            dialog() === "add" &&
            !!record()?.membership &&
            data().items.length >=
              (record()?.membership?.plan === "plus" ? 1000 : 100)
          }
        >
          <Modal title="Your closet is full">
            <div class="stack">
              <p>
                All your pieces are safe. To add something new, remove a piece
                from your closet or choose a plan with more space.
              </p>
              <button class="btn blue" onClick={() => show("membership")}>
                View my plan
              </button>
            </div>
          </Modal>
        </Match>
        <Match when={dialog() === "account"}>
          <Account />
        </Match>
        <Match when={dialog() === "review"}>
          <Review />
        </Match>
        <Match when={dialog() === "detail" && selected()}>
          <Details />
        </Match>
        <Match when={dialog() === "delete" && selected()}>
          <DeleteItem />
        </Match>
        <Match when={dialog() === "add" || (dialog() === "edit" && selected())}>
          <Editor />
        </Match>
        <Match when={dialog() === "bulk"}>
          <Bulk />
        </Match>
        <Match when={dialog() === "look"}>
          <Preview />
        </Match>
      </Switch>
    </>
  );
}
