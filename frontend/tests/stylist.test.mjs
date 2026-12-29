import test from "node:test";
import assert from "node:assert/strict";
import { suggest, explainIdea } from "../src/recommend.ts";

const piece = (id, category, attrs = {}) => ({
  id,
  category,
  name: "Piece " + id,
  color: "Navy",
  seasons: [],
  tags: [],
  wears: [],
  favorite: false,
  status: "active",
  ...attrs,
});
const base = [
  piece(1, "Tees", { tags: ["short sleeve"] }),
  piece(2, "Polos"),
  piece(3, "Bottoms", { color: "Khaki", tags: ["chinos"] }),
  piece(4, "Bottoms", { color: "Gray", tags: ["jeans"] }),
  piece(5, "Knitwear", { tags: ["sweater"] }),
  piece(6, "Shoes"),
  piece(7, "Accessories"),
  piece(8, "Shirts", { status: "stored" }),
  piece(9, "Layers", { status: "retired" }),
  piece(10, "Tees", { seasons: ["Summer"] }),
];
const recentSince = "2026-12-22";
const ideas = (pieces, pin = 0, weather = "Cold", style = "Casual") =>
  suggest(pieces, "Winter", weather, style, 8, 32, { pin, recentSince });

test("Daily ideas rotate distinct pairs, honor every kind of anchor and use only available pieces", () => {
  const result = ideas(base);
  assert.equal(result.length, 4);
  assert.equal(new Set(result.map((ids) => ids.slice(0, 2).join())).size, 4);
  assert.deepEqual(result, ideas(base));
  for (const ids of result) {
    assert.deepEqual(ids.slice(2), [5, 6]);
    assert.ok(ids.every((id) => id >= 1 && id <= 6));
  }
  for (let pin = 1; pin <= 7; pin++) {
    const pinned = ideas(base, pin, "Mild");
    assert.ok(pinned.length >= 2);
    assert.ok(
      pinned.every(
        (ids) => ids.includes(pin) && new Set(ids).size === ids.length,
      ),
    );
  }
  for (const pin of [8, 9, 10, 11]) assert.deepEqual(ideas(base, pin), []);
  assert.deepEqual(ideas(base.filter((i) => i.category !== "Bottoms")), []);
});

test("Freshness, smart casual, weather and game-day tags influence real recommendations", () => {
  const top = piece(11, "Shirts", { wears: [recentSince], favorite: true });
  assert.equal(
    ideas([top, piece(12, "Shirts"), piece(13, "Bottoms")])[0][0],
    12,
  );
  const smart = ideas(base, 0, "Mild", "Smart casual")[0];
  assert.deepEqual(smart, [2, 3, 6]);
  assert.match(
    explainIdea(
      smart.map((id) => base[id - 1]),
      "Mild",
      "Smart casual",
      recentSince,
    ),
    /collar/,
  );
  assert.match(
    explainIdea([base[0], base[2]], "Cold", "Casual", recentSince),
    /No matching layer/,
  );
  const game = [
    ...base,
    piece(12, "Jerseys", { tags: ["team:hawks"] }),
    piece(13, "Shoes", { tags: ["team:jets"] }),
  ];
  const result = ideas(game, 0, "Warm", "Game day");
  assert.equal(result[0][0], 12);
  assert.ok(
    result.every(
      (ids) => !ids.includes(5) && !(ids.includes(12) && ids.includes(13)),
    ),
  );
  assert.ok(ideas(game, 13).every((ids) => !ids.includes(12)));
});

test("Trip planning can still reuse the same pair every day for two weeks", () => {
  const trip = suggest(base.slice(1, 3), "Winter", "Mild", "Casual", 17, 0);
  assert.equal(trip.length, 14);
  assert.ok(trip.every((ids) => ids.join() === "2,3"));
});
