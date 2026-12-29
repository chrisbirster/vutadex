import { createSignal } from "solid-js";
import { iso, log, type Wardrobe, type Piece, type Look } from "./model";

export const sitePreview = import.meta.env.VITE_SITE_PREVIEW === "1";
export interface Account {
  id: string;
  email: string;
}
export const [access, setAccess] = createSignal({
  signup: false,
  billing: false,
});
export interface Membership {
  plan: "free" | "plus";
  billingEnabled: boolean;
  aiEnabled: boolean;
  canManage: boolean;
  periodEnd: number | null;
}
export interface Session {
  membership?: Membership;
  user: Account;
  revision: number;
  data: Wardrobe;
}
type Result = {
  email?: string;
  url?: string;
  error?: string;
  ok?: boolean;
  revision?: number;
};

export const [record, replace] = createSignal<Session | null>(null);
export const [status, setStatus] = createSignal<
  "loading" | "guest" | "ready" | "error"
>("loading");
export const [error, report] = createSignal("");
export const [busy, setBusy] = createSignal(false);
export const [message, tell] = createSignal("");
export const [today, setToday] = createSignal(iso());
export const [dialog, show] = createSignal("");
export const [focus, setFocus] = createSignal(0);
export const [reverse, flip] = createSignal(false);
export const [cat, category] = createSignal("All items");
export const [query, search] = createSignal("");
export const [mode, setMode] = createSignal<"" | "look" | "bulk">("");
export const [picked, pick] = createSignal<number[]>([]);
export const [editing, setEditing] = createSignal<Look | null>(null);
export const [sort, setSort] = createSignal("Featured");
export const clearFilter = {
  status: "current",
  season: "",
  tag: "",
  color: "",
  location: "",
  favorite: false,
  wear: "",
};
export const [filter, apply] = createSignal({ ...clearFilter });
export const stateName: Record<string, string> = {
  active: "In rotation",
  stored: "In storage",
  retired: "Retired",
};
export const data = (): Wardrobe =>
  record()?.data ?? { items: [], outfits: [], trips: [], split: false };
export const items = () =>
  data().items.filter((i) => i.id !== 76 || data().split || !find(75));
export const find = (id: number) => data().items.find((i) => i.id === id)!;
export const selected = () => find(focus());
export function inspect(id: number) {
  setFocus(id);
  flip(false);
  show("detail");
}
export function hide() {
  show("");
  report("");
}
export function clear() {
  apply({ ...clearFilter });
  search("");
  category("All items");
}
export function reset() {
  clear();
  hide();
  pick([]);
  setEditing(null);
  setMode("");
}
export function begin(which: "bulk" | "look", ids: number[] = [], look?: Look) {
  reset();
  setMode(which);
  pick(ids);
  setEditing(look ?? null);
}
let timeout = 0,
  writing = false,
  epoch = 0;
export function notice(msg: string) {
  tell(msg);
  clearTimeout(timeout);
  timeout = window.setTimeout(() => tell(""), 2500);
}
const channel =
  typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel("vutadex-auth")
    : null;
function clearAccount() {
  epoch++;
  reset();
  setFocus(0);
  flip(false);
  tell("");
  replace(null);
  setStatus("guest");
}
export function signedIn() {
  channel?.postMessage("identity");
  return load();
}
if (channel)
  channel.onmessage = (e) => {
    if (e.data === "logout") clearAccount();
    if (e.data === "identity") {
      clearAccount();
      void load();
    }
  };
export async function submit(path: string, body: unknown, method = "POST") {
  const response = await fetch("/api/" + path, {
    method,
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      ...(record() && !path.startsWith("auth/")
        ? { "X-Vutadex-User": record()!.user.id }
        : {}),
    },
    body: JSON.stringify(body),
  });
  const result = (await response.json().catch(() => ({}))) as Result;
  if (response.status === 401 || response.status === 403) clearAccount();
  if (!response.ok)
    throw new Error(
      response.status === 409
        ? "Your closet changed on another device. Reload to see the latest version."
        : response.status === 429
          ? result.error || "Please wait before trying again."
          : result.error ||
            "Could not complete this request. Please try again.",
    );
  return result;
}
export async function load(quiet = false) {
  const before = epoch;
  if (!quiet) setStatus("loading");
  try {
    const res = await fetch("/api/closet", {
      cache: "no-store",
      redirect: "error",
      credentials: "same-origin",
    });
    if (before !== epoch) return;
    if (res.status === 401 || res.status === 403) {
      const flags = await res.json().catch(() => ({}));
      if (before !== epoch) return;
      setAccess({
        signup: flags.signup === true,
        billing: flags.billing === true,
      });
      clearAccount();
      return;
    }
    if (!res.ok) throw Error();
    const payload = (await res.json()) as Session;
    if (before !== epoch) return;
    if (!payload.user?.id || !Array.isArray(payload.data?.items)) throw Error();
    const prev = record();
    if (
      !prev ||
      prev.user.id !== payload.user.id ||
      (!writing && !dialog() && payload.revision > prev.revision)
    ) {
      // A selection can include an item removed from another device.
      if (prev && (prev.user.id !== payload.user.id || mode())) reset();
      replace(payload);
    }
    if (
      prev &&
      prev.user.id === payload.user.id &&
      !writing &&
      JSON.stringify(prev.membership) !== JSON.stringify(payload.membership)
    )
      replace({ ...record()!, membership: payload.membership });
    setStatus("ready");
  } catch {
    if (before === epoch && !quiet) {
      replace(null);
      setStatus("error");
    }
  }
}
export async function logout() {
  if (sitePreview) {
    channel?.postMessage("logout");
    window.location.assign("/signout-with-chatgpt?return_to=/");
    return;
  }
  if (writing) return;
  setBusy(true);
  try {
    const result = await submit("auth/logout", {});
    if (!result.ok) throw Error();
    clearAccount();
    channel?.postMessage("logout");
    location.replace("/login");
  } catch {
    report("Could not confirm sign-out. Check your connection and try again.");
  } finally {
    setBusy(false);
  }
}
export async function save(
  patch: Partial<Wardrobe>,
  success: string,
  done?: () => void,
) {
  const s = record(),
    before = epoch;
  if (!s || writing) return;
  writing = true;
  setBusy(true);
  report("");
  const next = { ...s.data, ...patch };
  try {
    const r = await submit(
      "closet",
      { revision: s.revision, data: next },
      "PUT",
    );
    if (before !== epoch) return;
    if (typeof r.revision !== "number")
      throw Error("Save failed. Please reload your closet.");
    replace({ ...s, revision: r.revision, data: next });
    notice(success);
    done?.();
  } catch (e) {
    report(e instanceof Error ? e.message : "Unable to save. Try again.");
  } finally {
    writing = false;
    setBusy(false);
  }
}
export const update = (
  piece: Piece,
  patch: Partial<Piece>,
  msg: string,
  done?: () => void,
) =>
  save(
    {
      items: data().items.map((p) =>
        p.id === piece.id ? { ...p, ...patch } : p,
      ),
    },
    msg,
    done,
  );
export function wear(ids: number[], day = today(), remove = false) {
  if (!day || day > iso()) return report("Select today or a past date.");
  if (!remove && ids.every((i) => find(i).wears.includes(day)))
    return notice("Already logged for that date.");
  return save(
    { items: log(data().items, ids, day, remove) },
    remove ? "Wear removed" : "Wear logged",
  );
}
