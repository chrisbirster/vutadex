import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const preview = process.env.VITE_SITE_PREVIEW === "1";
const settle = () => new Promise((r) => setTimeout(r, 35));
async function app(t, plan) {
  const dir = "./dist/assets/";
  const script = readFileSync(
    dir + readdirSync(dir).find((f) => f.endsWith(".js")),
    "utf8",
  );
  const { window: w } = new JSDOM('<div id="app"></div>', {
    url: "https://wardrobe.example/outfits",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  t.after(() => w.close());
  w.performance.getEntriesByType = () => [];
  w.scrollTo = () => {};
  Object.assign(w, {
    Response,
    Headers,
    Request,
    AbortController,
    TextDecoder,
    TextEncoder,
  });
  const calls = [];
  const session = {
    revision: 2,
    user: { id: "current", email: "current@example.test" },
    membership: {
      plan,
      aiEnabled: true,
      billingEnabled: false,
      canManage: false,
      periodEnd: null,
    },
    data: {
      outfits: [],
      trips: [],
      split: true,
      items: ["Tees", "Shirts", "Bottoms"].map((category, i) => ({
        id: i + 1,
        name: category,
        category,
        color: "Gray",
        status: "active",
        tags: [],
        seasons: [],
        wears: [],
        favorite: false,
        location: "",
        notes: "",
        since: "2026-12-15",
        photo: "test-" + i,
      })),
    },
  };
  w.fetch = async (url, options = {}) => {
    if (url === "/api/closet") return Response.json(session);
    if (url === "/api/stylist") {
      calls.push(JSON.parse(options.body));
      if (calls.length > 1)
        return Response.json({ error: "AI is busy." }, { status: 503 });
      return Response.json({
        ids: [2, 3],
        reason: "A simple tonal pairing.",
        remaining: 99,
      });
    }
    return Response.json({});
  };
  w.eval(script);
  await settle();
  const q = (selector) => w.document.querySelector(selector);
  return { q, w, calls };
}
if (!preview) {
  test("An explicit Plus request displays the chosen look, and offline fallback keeps local ideas", async (t) => {
    const { q, w, calls } = await app(t, "plus");
    q(".stylist-ai summary").click();
    const goal = q(".stylist-ai select");
    goal.value = "Bold contrast";
    goal.dispatchEvent(new w.Event("change", { bubbles: true }));
    await settle();
    assert.equal(calls.length, 0);
    q(".stylist-ai button").click();
    await settle();
    assert.equal(calls[0].consent, true);
    assert.equal(calls[0].preference, "Bold contrast");
    assert.equal(calls[0].revision, 2);
    assert.match(q(".stylist-gallery").textContent, /Shirts/);
    assert.match(
      q(".stylist-result").textContent,
      /AI pick.*simple tonal pairing.*99 AI/,
    );
    q(".stylist-result .line button").click();
    await settle();
    assert.equal(q(".stylist-pick"), null);
    assert.equal(calls.length, 1);
    q(".stylist-ai button").click();
    await settle();
    assert.match(q(".stylist-problem").textContent, /local suggestions/);
    assert.ok(q(".stylist-gallery"));
    assert.equal(q(".stylist-pick"), null);
  });
  test("Free users get local picks with no inference", async (t) => {
    const { q, calls } = await app(t, "free");
    assert.equal(q(".stylist-ai"), null);
    assert.ok(q(".stylist-gallery"));
    assert.match(q(".stylist-inputs").textContent, /Plus AI stylist/);
    assert.equal(calls.length, 0);
  });
  test("A late AI response cannot replace a new choice of starting piece", async (t) => {
    const { q, w } = await app(t, "plus");
    let finish;
    w.fetch = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    q(".stylist-ai summary").click();
    q(".stylist-ai button").click();
    await settle();
    assert.ok(q(".stylist-ai button").disabled);
    const pin = q(".stylist-inputs > label:last-of-type select");
    pin.value = "1";
    pin.dispatchEvent(new w.Event("change", { bubbles: true }));
    await settle();
    finish(
      Response.json({
        ids: [2, 3],
        reason: "A simple tonal pairing.",
        remaining: 99,
      }),
    );
    await settle();
    assert.match(q(".stylist-gallery").textContent, /Tees/);
    assert.equal(q(".stylist-pick"), null);
    assert.equal(q(".stylist-problem"), null);
  });
}
