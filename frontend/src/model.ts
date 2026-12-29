export const seasons = ["Spring", "Summer", "Fall", "Winter"];
export const categories = [
  "Shirts",
  "Tees",
  "Polos",
  "Bottoms",
  "Layers",
  "Knitwear",
  "Jerseys",
  "Shoes",
  "Accessories",
];
export type Piece = {
  id: number;
  name: string;
  category: string;
  color: string;
  tags: string[];
  seasons: string[];
} & {
  location: string;
  status: string;
  favorite: boolean;
  wears: string[];
  notes: string;
  since: string;
  photo: string;
  original?: string;
};
export type Look = { id: number; name: string; ids: number[] };
export type Trip = {
  id: number;
  name: string;
  days: number[][];
  weather: string;
  start: string;
  style: string;
  season: string;
  packed: number[];
};
export type Wardrobe = {
  items: Piece[];
  outfits: Look[];
  trips: Trip[];
  split: boolean;
};
// A comma separates tags. The first spelling wins.
export function uniqueTags(tags: string[]) {
  const seen = new Set<string>();
  return tags
    .map((tag) => tag.trim())
    .filter((tag) => {
      const key = tag.toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}
export const validTags = (tags: string[]) =>
  tags.length <= 40 && tags.every((tag) => tag.length <= 64);

// Front and back share a single visible item until the owner splits them.
export function removalPlan(data: Wardrobe, id: number) {
  const paired = !data.split && (id === 75 || id === 76);
  const remove = new Set(paired ? [75, 76] : [id]);
  const keep = (value: number) => !remove.has(value);
  const items = data.items.filter((piece) => keep(piece.id));
  const outfits = data.outfits
    .map((look) => ({ ...look, ids: look.ids.filter(keep) }))
    .filter((look) => look.ids.length);
  const trips = data.trips.map((trip) => ({
    ...trip,
    packed: trip.packed.filter(keep),
    // Keep every date in the plan, including days with no pieces left.
    days: trip.days.map((day) => day.filter(keep)),
  }));
  return {
    next: { items, outfits, trips, split: data.split || paired },
    pictures: data.items.length - items.length,
    affectedOutfits: data.outfits.filter((o) =>
      o.ids.some((i) => remove.has(i)),
    ).length,
    emptiedOutfits: data.outfits.length - outfits.length,
    affectedTrips: data.trips.filter((t) =>
      [...t.packed, ...t.days.flat()].some((i) => remove.has(i)),
    ).length,
  };
}
export function iso(d = new Date()) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
export function step(day: string, n: number) {
  const d = new Date(day + "T12:00:00");
  d.setDate(d.getDate() + n);
  return iso(d);
}
export const pretty = (day: string) =>
  new Date(day + "T12:00:00").toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
export function currentSeason() {
  return ["Winter", "Spring", "Summer", "Fall"][
    Math.floor(((new Date().getMonth() + 1) % 12) / 3)
  ];
}
export function empty(): Piece {
  return {
    id: Date.now(),
    name: "",
    category: "Shirts",
    color: "",
    seasons: [],
    tags: [],
    location: "",
    status: "active",
    favorite: false,
    wears: [],
    notes: "",
    photo: "",
    since: iso(),
  };
}
export const source = (i: Piece) =>
  "/api/image?id=" + encodeURIComponent(i.photo);
export const toggle = <T>(list: T[], v: T) =>
  list.includes(v) ? list.filter((a) => a !== v) : [...list, v];
export const inSeason = (i: Piece, s: string) =>
  !s || !i.seasons.length || i.seasons.includes(s);
export const last = (i: Piece) => i.wears.at(-1);
export function log(
  items: Piece[],
  ids: number[],
  day: string,
  remove = false,
) {
  return items.map((i) =>
    ids.includes(i.id)
      ? {
          ...i,
          wears: remove
            ? i.wears.filter((d) => d !== day)
            : [...new Set([...i.wears, day])].sort(),
        }
      : i,
  );
}
export const displayOrder = [
  1, 33, 125, 8, 93, 95, 2, 124, 7, 40, 35, 24, 128, 119, 127, 61, 39, 59, 52,
  132, 110, 31, 85, 53, 6, 120, 25, 17, 144, 106, 30, 48, 114, 141, 118,
];
export function rank(i: Piece) {
  const r = displayOrder.indexOf(i.id);
  return i.id > 144 ? -i.id : r === -1 ? 100 + i.id : r;
}
export async function upload(file: File, account: string) {
  const bitmap = await createImageBitmap(file);
  const ratio = Math.min(1, 1250 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * ratio);
  canvas.height = Math.round(bitmap.height * ratio);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const body = await new Promise<Blob | null>((ok) =>
    canvas.toBlob(ok, "image/jpeg", 0.92),
  );
  if (!body) throw Error();
  const res = await fetch("/api/image", {
    method: "POST",
    body,
    headers: {
      "Content-Type": "image/jpeg",
      "x-closet": "photo",
      "X-Vutadex-User": account,
    },
    credentials: "same-origin",
    redirect: "error",
  });
  if (res.status === 429) throw Error("limit");
  if (!res.ok)
    throw Error(
      res.status === 401 || res.status === 403 ? "session" : "upload",
    );
  const key = ((await res.json()) as { key: string }).key;
  if (!key) throw Error("upload");
  return key;
}
