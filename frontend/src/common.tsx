import { For, Show, onSettled } from "solid-js";
import type { JSX } from "@solidjs/web";
import { source, seasons, toggle, type Piece } from "./model";
import { busy, error, find, hide, update } from "./state";

const icons = {
  closet:
    "M9.5 6a2.55 2.55 0 1 1 3.3 2.45Q12 8.8 12 10v.7M12 10.7 2.3 17q-1.6 1.5.7 1.5h18q2.3 0 .7-1.5z",
  outfits: "m12 2 10 5-10 5L2 7z M2 12l10 5 10-5M2 17l10 5 10-5",
  planner:
    "M4 5h16q1 0 1 1v14q0 1-1 1H4q-1 0-1-1V6q0-1 1-1Zm3-3v6m10-6v6M3 11h18m-14 4h1m3 0h1m3 0h1",
  stats: "M4 21V12m5 9V6m6 15V3m5 18V9",
  plus: "M12 3v18M3 12h18",
  close: "M5 5l14 14M5 19 19 5",
  check: "m4 12 5 5L20 6",
  heart: "M12 21 4 13C-2 7 6-1 12 6c6-7 14 1 8 7z",
  down: "m6 9 6 6 6-6",
  right: "m9 6 6 6-6 6",
  search: "M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0Zm-2 6 6 6",
  filter:
    "M3 7h3m4 0h11M3 17h11m4 0h3M10 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0m8 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  sort: "M7 21V3L3 7m4-4 4 4m6-4v18l-4-4m4 4 4-4",
  select: "M4 3h16q1 0 1 1v16q0 1-1 1H4q-1 0-1-1V4q0-1 1-1Zm3 9 3 3 7-7",
  box: "M3 3h18v5H3zm2 5v13h14V8m-9 5h4",
  logout: "M10 3H4v18h6m-2-9h13m-5-5 5 5-5 5",
  mail: "M2 5h20v14H2zM2 5l10 8L22 5",
  lock: "M7 10V7a5 5 0 0 1 10 0v3M4 10h16v11H4zm8 4v3",
  external: "M9 4H4v16h16v-5m-10-1L21 3m-8 0h8v8",
  download: "M12 2v14m-5-5 5 5 5-5M3 17v4h18v-4",
  edit: "M4 15 17 2l5 5L9 20l-6 1Zm10-10 5 5",
  shuffle:
    "M3 5h4c5 0 5 14 11 14h3m-4-4 4 4-4 3M3 19h4q2 0 3-3m4-8q1-3 4-3h3m-4-3 4 3-4 4",
  trash: "M3 6h18M6 6l1 15h10l1-15M9 6V3h6v3m-5 4v7m4-7v7",
};
export type Glyph = keyof typeof icons;
export function Icon(p: { name: Glyph; filled?: boolean }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill={p.filled ? "currentColor" : "none"}
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linejoin="round"
      stroke-linecap="round"
      aria-hidden="true"
    >
      <path d={icons[p.name]} />
    </svg>
  );
}
export function Brand() {
  return (
    <div class="brand">
      <img src="/favicon.svg" alt="" />
      Vutadex
    </div>
  );
}
export function Picture(p: { i: Piece; decorative?: boolean }) {
  return (
    <img
      class="piece"
      loading="lazy"
      src={source(p.i)}
      alt={p.decorative ? "" : p.i.name}
    />
  );
}
export function Heart(p: { i: Piece }) {
  return (
    <button
      class={"heart icon " + (p.i.favorite ? "liked" : "")}
      disabled={busy()}
      aria-label={(p.i.favorite ? "Unfavorite " : "Favorite ") + p.i.name}
      aria-pressed={p.i.favorite ? "true" : "false"}
      onClick={() =>
        update(
          p.i,
          { favorite: !p.i.favorite },
          p.i.favorite ? "Removed from favorites" : "Added to favorites",
        )
      }
    >
      <Icon name="heart" filled={p.i.favorite} />
    </button>
  );
}
export function Modal(p: {
  title: string;
  children: JSX.Element;
  close?: () => void;
  locked?: boolean;
}) {
  let el!: HTMLDialogElement;
  const dismiss = () => {
    if (!busy() && !p.locked) (p.close || hide)();
  };
  onSettled(() => {
    el.showModal();
    return () => el.close();
  });
  return (
    <dialog
      ref={el}
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
      onClick={(e) => {
        if (e.target === el) dismiss();
      }}
      aria-label={p.title}
    >
      <div class="inside">
        <div class="dialoghead">
          <h2>{p.title}</h2>
          <button
            class="icon soft"
            aria-label="Close"
            disabled={busy() || p.locked}
            onClick={dismiss}
          >
            <Icon name="close" />
          </button>
        </div>
        {p.children}
        <Show when={error()}>
          <div role="alert" class="message failure">
            {error()}{" "}
            <button class="link" onClick={() => location.reload()}>
              Reload
            </button>
          </div>
        </Show>
      </div>
    </dialog>
  );
}
export function Seasons(p: { value: string[]; set: (a: string[]) => void }) {
  return (
    <div class="field">
      Seasons
      <div class="wrap">
        <For each={seasons}>
          {(s) => (
            <button
              type="button"
              class={"chip " + (p.value.includes(s) ? "chosen" : "")}
              aria-pressed={p.value.includes(s) ? "true" : "false"}
              onClick={() => p.set(toggle(p.value, s))}
            >
              {s}
            </button>
          )}
        </For>
      </div>
      <small>
        {!p.value.length || p.value.length === 4
          ? "All seasons. Choose specific seasons to limit suggestions."
          : "Only suggested in " + p.value.join(", ") + "."}
      </small>
    </div>
  );
}
export function Pieces(p: { ids: number[]; remove?: (id: number) => void }) {
  return (
    <div class="pieces">
      <For each={p.ids}>
        {(id) => (
          <div title={find(id).name} class="tile">
            <Picture i={find(id)} />
            <Show when={p.remove}>
              <button
                aria-label={"Remove " + find(id).name}
                class="smallx"
                onClick={() => p.remove?.(id)}
              >
                <Icon name="close" />
              </button>
            </Show>
          </div>
        )}
      </For>
    </div>
  );
}
