type Piece = {
  id: number;
  category: string;
  name: string;
  color: string;
  seasons: string[];
  tags: string[];
  wears: string[];
  favorite: boolean;
  status: string;
};

const has = (p: Piece, tag: string) =>
  p.tags.some((t) => t.toLowerCase() === tag);
const team = (p: Piece) => {
  const text = [p.name, ...p.tags].join(" ").toLowerCase();
  if (/\bbears\b/.test(text)) return "bears";
  if (/\bcubs\b/.test(text)) return "cubs";
  if (/penn state|nittany lions/.test(text)) return "penn state";
  return p.tags
    .find((t) => /^team:\s*\S/i.test(t))
    ?.trim()
    .toLowerCase();
};
function compatible(a: Piece, b: Piece) {
  return !team(a) || !team(b) || team(a) === team(b);
}
function contrast(a: Piece, b: Piece) {
  const neutral = /^(gray|grey|cream|white|navy|black|tan|khaki|olive)$/i;
  if (a.color.toLowerCase() === b.color.toLowerCase()) return -3;
  if (neutral.test(a.color) || neutral.test(b.color) || has(b, "jeans"))
    return 2;
  return -1;
}

// A single day's suggestion is also a one-day trip. IDs always refer to supplied pieces.
export function suggest(
  items: Piece[],
  season: string,
  weather: string,
  style: string,
  days: number,
  seed: number,
): number[][] {
  const pool = items.filter(
    (p) =>
      p.status === "active" &&
      (!p.seasons.length || p.seasons.includes(season)),
  );
  const bottoms = pool.filter((p) => p.category === "Bottoms");
  const layers = pool.filter(
    (p) =>
      p.category === "Layers" ||
      (p.category === "Knitwear" && has(p, "sweater")),
  );
  const tops = pool.filter(
    (p) =>
      ["Tees", "Shirts", "Polos", "Jerseys", "Knitwear"].includes(p.category) &&
      !layers.includes(p) &&
      bottoms.some((b) => compatible(p, b)),
  );
  if (!tops.length) return [];
  const trip: number[][] = [];
  const colors = new Map<string, number>();
  const counts = new Map<number, number>();
  const used = (p: Piece) => counts.get(p.id) ?? 0;
  const smart = style === "Smart casual",
    game = style === "Game day",
    cold = weather === "Cold";
  // Stable tiebreaker for a given shuffle, independent of current date or random state.
  function score(p: Piece) {
    const variety = Math.sin(p.id * 17.71 + seed * 2.41);
    return (
      variety +
      (p.favorite ? 1.25 : 0) -
      Math.min(4, Math.log2(1 + p.wears.length))
    );
  }
  function topScore(p: Piece) {
    const long = has(p, "long sleeve");
    const comfort = weather === "Warm" ? (long ? -5 : 2) : cold && long ? 3 : 0;
    const fit = game
      ? team(p) || p.category === "Jerseys"
        ? 10
        : 0
      : smart
        ? (has(p, "collared") || has(p, "dress shirt") || p.category === "Polos"
            ? 5
            : 0) - (team(p) || has(p, "graphic") || has(p, "tropical") ? 4 : 0)
        : has(p, "casual") || has(p, "basic")
          ? 2
          : has(p, "office")
            ? -2
            : 0;
    return (
      score(p) + comfort + fit - Math.min(4, 1.75 * (colors.get(p.color) ?? 0))
    );
  }
  const pack = (p: Piece) =>
    score(p) + (used(p) ? 4 - 2 * Math.floor(used(p) / 3) : 0);
  const best = (options: Piece[], rank: (p: Piece) => number) =>
    options.reduce((a, b) => (rank(b) > rank(a) ? b : a));
  for (let day = 0; day < Math.min(14, Math.floor(days)); day++) {
    const fewest = Math.min(...tops.map(used));
    const top = best(
      tops.filter((p) => used(p) === fewest),
      topScore,
    );
    const bottom = best(
      bottoms.filter((b) => compatible(top, b)),
      (b) =>
        pack(b) +
        contrast(top, b) +
        (smart
          ? has(b, "chinos") || has(b, "formal")
            ? 3
            : 0
          : has(b, "jeans")
            ? 2
            : has(b, "formal")
              ? -2
              : has(b, "chinos")
                ? 1
                : 0),
    );
    const outfit = [top, bottom];
    if (cold) {
      const options = layers.filter(
        (p) => compatible(p, top) && compatible(p, bottom),
      );
      if (options.length)
        outfit.push(
          best(
            options,
            (p) =>
              pack(p) +
              contrast(top, p) / 2 +
              (team(p) ? (game && team(top) === team(p) ? 5 : -3) : 0) +
              (smart && has(p, "sweater") ? 3 : 0) -
              (has(p, "vest") && has(top, "short sleeve") ? 4 : 0),
          ),
        );
    }
    colors.set(top.color, (colors.get(top.color) ?? 0) + 1);
    outfit.forEach((p) => counts.set(p.id, used(p) + 1));
    trip.push(outfit.map((p) => p.id));
  }
  return trip;
}
