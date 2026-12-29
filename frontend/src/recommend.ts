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
  if (!a.color || !b.color) return 0;
  const neutral = /^(gray|grey|cream|white|navy|black|tan|khaki|olive)$/i;
  if (a.color.toLowerCase() === b.color.toLowerCase()) return -3;
  if (neutral.test(a.color) || neutral.test(b.color) || has(b, "jeans"))
    return 2;
  return -1;
}

const slot = (p: Piece) => {
  if (
    p.category === "Layers" ||
    (p.category === "Knitwear" && has(p, "sweater"))
  )
    return "layer";
  if (["Tees", "Shirts", "Polos", "Jerseys", "Knitwear"].includes(p.category))
    return "top";
  if (p.category === "Bottoms") return "bottom";
  if (p.category === "Shoes") return "shoes";
  return "accessory";
};

export const occasions = ["Casual", "Smart casual", "Game day"];

type Daily = {
  pin: number;
  recentSince: string;
};

// The planner reuses pieces to pack less. Daily alternatives vary the pair
// and can hold a particular garment fixed while rotating its companions.
export function suggest(
  items: Piece[],
  season: string,
  weather: string,
  style: string,
  days: number,
  seed: number,
  daily?: Daily,
): number[][] {
  const active = items.filter(
    (p) =>
      p.status === "active" &&
      (!p.seasons.length || p.seasons.includes(season)),
  );
  const pin = daily?.pin ? active.find((p) => p.id === daily.pin) : undefined;
  // A stale anchor must never silently turn into an unrelated recommendation.
  if (daily?.pin && !pin) return [];
  const pool = pin
    ? active.filter(
        (p) => p === pin || (slot(p) !== slot(pin) && compatible(p, pin)),
      )
    : active;
  const bottoms = pool.filter((p) => slot(p) === "bottom");
  const layers = pool.filter((p) => slot(p) === "layer");
  const shoes = pool.filter((p) => slot(p) === "shoes");
  const paired = new Map<number, Set<number>>();
  const available = (top: Piece, bottom: Piece) =>
    !paired.get(top.id)?.has(bottom.id) && compatible(top, bottom);
  const tops = pool.filter(
    (p) => slot(p) === "top" && bottoms.some((b) => compatible(p, b)),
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
      Math.min(4, Math.log2(1 + p.wears.length)) -
      (daily && p.wears.some((day) => day >= daily.recentSince) ? 3 : 0)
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
    score(p) +
    (daily ? -used(p) * 2 : used(p) ? 4 - 2 * Math.floor(used(p) / 3) : 0);
  const best = (options: Piece[], rank: (p: Piece) => number) =>
    options.reduce((a, b) => (rank(b) > rank(a) ? b : a));
  for (let day = 0; day < Math.min(14, Math.floor(days)); day++) {
    const candidates = daily
      ? tops.filter(
          (t) => !paired.has(t.id) || bottoms.some((b) => available(t, b)),
        )
      : tops;
    if (!candidates.length) break;
    const fewest = Math.min(...candidates.map(used));
    const top = best(
      candidates.filter((p) => used(p) === fewest),
      topScore,
    );
    const bottom = best(
      bottoms.filter((b) => available(top, b)),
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
    if (cold || (pin && slot(pin) === "layer")) {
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
    if (daily) {
      if (!paired.has(top.id)) paired.set(top.id, new Set());
      paired.get(top.id)!.add(bottom.id);
      if (pin && slot(pin) === "accessory") outfit.push(pin);
      const matching = shoes.filter((s) =>
        outfit.every((p) => compatible(s, p)),
      );
      if (matching.length)
        outfit.push(
          best(
            matching,
            (s) =>
              pack(s) +
              contrast(bottom, s) / 2 +
              (smart && has(s, "formal") ? 3 : 0),
          ),
        );
    }
    colors.set(top.color, (colors.get(top.color) ?? 0) + 1);
    outfit.forEach((p) => counts.set(p.id, used(p) + 1));
    trip.push(outfit.map((p) => p.id));
  }
  return trip;
}

export function explainIdea(
  look: Piece[],
  weather: string,
  style: string,
  recentSince?: string,
) {
  const [top, bottom] = look;
  const layer = look.some((p) => slot(p) === "layer");
  const fit =
    style === "Game day" && (team(top) || top.category === "Jerseys")
      ? "The team top sets the tone for game day."
      : style === "Smart casual" &&
          (has(top, "collared") ||
            has(top, "dress shirt") ||
            top.category === "Polos")
        ? "A collar gives the outfit a smarter finish."
        : contrast(top, bottom) > 0
          ? "The " +
            bottom.color.toLowerCase() +
            " bottoms balance the " +
            top.color.toLowerCase() +
            " top."
          : top.color && top.color.toLowerCase() === bottom.color.toLowerCase()
            ? "Matching colors keep the look tonal."
            : "These pieces are in rotation for the season.";
  const comfort =
    weather === "Cold"
      ? layer
        ? "Add the layer for warmth."
        : "No matching layer is in rotation. Check your outerwear before heading out."
      : weather === "Warm" && layer
        ? "Leave the extra layer open if it gets warm."
        : weather === "Warm" && has(top, "short sleeve")
          ? "Short sleeves suit the warmth."
          : recentSince &&
              look.every((p) => !p.wears.some((d) => d >= recentSince))
            ? "No wear logged for these pieces in the last week."
            : look.some((p) => p.favorite)
              ? "It includes a favorite."
              : "";
  return [fit, comfort].filter(Boolean).join(" ");
}
