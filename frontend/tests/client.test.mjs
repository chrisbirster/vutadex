import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
const preview = process.env.VITE_SITE_PREVIEW === "1";
const dir = preview ? "./site-build/assets/" : "./dist/assets/";
const windows = new Set();
afterEach(() => {
  windows.forEach((w) => w.close());
  windows.clear();
});
const js = readdirSync(dir).find((x) => x.endsWith(".js"));
const source = readFileSync(dir + js, "utf8");
const sleep = async () => {
  await new Promise((r) => setTimeout(r, 28));
};
const demo = {
  revision: 1,
  user: { id: "user-1", email: "private@example.com" },
  data: {
    outfits: [],
    trips: [],
    split: false,
    items: ["Test shirt", "Test chinos", "Test layer"].map((name, i) => ({
      name,
      id: i + 1,
      category: ["Shirts", "Bottoms", "Layers"][i],
      color: "Gray",
      photo: "test-" + i,
      status: "active",
      seasons: [],
      tags: [],
      wears: [],
      since: "2026-01-01",
      notes: "",
      location: "",
      favorite: false,
    })),
  },
};
const mock = async (path, logged = false, seed = demo.data) => {
  const dom = new JSDOM(
    '<!doctype html><html><head></head><body><div id="app"></div></body></html>',
    {
      url: "https://wardrobe.example" + path,
      runScripts: "outside-only",
      pretendToBeVisual: true,
    },
  );
  const w = dom.window;
  windows.add(w);
  w.performance.getEntriesByType = () => [];
  const logs = [],
    errors = [];
  w.Response = Response;
  w.Headers = Headers;
  w.Request = Request;
  w.AbortController = AbortController;
  w.TextDecoder = TextDecoder;
  w.TextEncoder = TextEncoder;
  w.scrollTo = () => {};
  w.HTMLElement.prototype.scrollIntoView = () => {};
  w.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  w.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  w.addEventListener("error", (e) => errors.push(String(e.error)));
  const record = structuredClone({ ...demo, data: seed });
  let uploadCount = 0;
  w.fetch = async (url, options = {}) => {
    if (url === "/api/image") {
      assert.equal(options.method, "POST");
      assert.equal(options.credentials, "same-origin");
      assert.equal(options.headers["Content-Type"], "image/jpeg");
      assert.equal(options.headers["x-closet"], "photo");
      assert.equal(options.headers["X-Vutadex-User"], record.user.id);
      assert.equal(options.body.type, "image/jpeg");
      logs.push([url]);
      return Response.json({ key: "new-photo-" + ++uploadCount });
    }
    const data = options.body && JSON.parse(options.body);
    logs.push([url, data]);
    if (url === "/api/auth/preview")
      return data.token === "sample"
        ? Response.json({ email: "private@example.com" })
        : Response.json({ error: "Invalid" }, { status: 400 });
    if (url === "/api/auth/confirm" && data.token === "sample") logged = true;
    if (url === "/api/closet") {
      if (!logged) return Response.json({ error: "login" }, { status: 401 });
      if (options.method === "PUT") {
        assert.equal(options.headers["X-Vutadex-User"], record.user.id);
        assert.equal(data.revision, record.revision);
        record.data = data.data;
        record.revision++;
      }
      return Response.json(record);
    }
    return Response.json({ ok: true });
  };
  w.eval(source);
  await sleep();
  const q = (s) => w.document.querySelector(s);
  const set = async (selector, value) => {
    const input = q(selector);
    assert.ok(input, "Missing " + selector);
    input.value = value;
    input.dispatchEvent(
      new w.Event(input.tagName === "SELECT" ? "change" : "input", {
        bubbles: true,
      }),
    );
    await sleep();
  };
  const selectPhoto = async () => {
    w.URL.createObjectURL = () => "blob:mock";
    w.URL.revokeObjectURL = () => {};
    w.createImageBitmap = async () => ({
      width: 2200,
      height: 1100,
      close() {},
    });
    w.HTMLCanvasElement.prototype.getContext = () => ({
      fillRect() {},
      drawImage() {},
    });
    w.HTMLCanvasElement.prototype.toBlob = function (done, mime) {
      assert.equal(this.width, 1250);
      assert.equal(this.height, 625);
      done(new w.Blob(["example"], { type: mime }));
    };
    const input = q("dialog input[type=file]");
    // jsdom has no file picker. Simulate the file selection and its change event.
    Object.defineProperty(input, "files", {
      configurable: true,
      value: [new w.File(["jpeg"], "example.jpg", { type: "image/jpeg" })],
    });
    input.required = false;
    input.dispatchEvent(new w.Event("change", { bubbles: true }));
    await sleep();
  };
  const body = () => w.document.body.textContent;
  const click = async (s) => {
    assert.ok(q(s), "Missing " + s + " in " + body().slice(0, 600));
    q(s).click();
    await sleep();
  };
  const button = async (s) => {
    const all = [...w.document.querySelectorAll("button")];
    const b = all.find((b) => b.textContent.trim() === s);
    assert.ok(b, "Missing " + s + " in " + body().slice(0, 600));
    b.click();
    await sleep();
  };
  const end = () => {
    w.close();
    assert.deepEqual(errors, []);
  };
  return {
    w,
    logs,
    errors,
    body,
    click,
    button,
    q,
    set,
    selectPhoto,
    end,
    record,
  };
};
if (preview)
  test("Preview requires the platform session and never sends email", async () => {
    const { body, q, logs, end } = await mock("/login#token=sample");
    assert.match(body(), /Session unavailable/);
    assert.equal(q("form"), null);
    assert.deepEqual(
      logs.map((i) => i[0]),
      ["/api/closet"],
    );
    end();
  });
else
  test("No protected content or user-specific images before sign-in", async () => {
    const { w, logs, body, click, q, end } = await mock("/login");
    assert.match(body(), /Open your closet/);
    assert.equal(q("img.piece"), null);
    assert.equal(w.location.pathname, "/login");
    q("input").value = "test@example.com";
    await click("form button");
    assert.deepEqual(logs.at(-1), [
      "/api/auth/request",
      { email: "test@example.com" },
    ]);
    assert.match(body(), /Check your inbox/);
    end();
  });
if (!preview)
  test("Remove the token immediately and require deliberate confirmation", async () => {
    const { w, logs, body, button, end } = await mock("/login#token=sample");
    assert.equal(w.location.hash, "");
    assert.deepEqual(logs, [["/api/auth/preview", { token: "sample" }]]);
    assert.match(body(), /private@example.com/);
    assert.match(body(), /Confirm sign-in/);
    await button("Sign in to Vutadex");
    assert.deepEqual(logs[1], ["/api/auth/confirm", { token: "sample" }]);
    assert.equal(w.location.pathname, "/");
    assert.match(body(), /Test shirt/);
    end();
  });
test("Authenticated image loading, wear log, route navigation and outfit building", async () => {
  const { w, logs, body, click, button, q, record, end } = await mock(
    "/",
    true,
  );
  assert.match(body(), /Test shirt/);
  assert.match(q(".photo img").src, /api\/image\?id=test-/);
  await click(".opener");
  await button("Wore today");
  assert.equal(record.data.items[0].wears.length, 1);
  await button("Undo today");
  assert.equal(record.data.items[0].wears.length, 0);
  await click("dialog .icon");
  await button("Build outfit");
  await click(".opener");
  await click("article:nth-child(2) .opener");
  await button("Preview outfit");
  await button("Save outfit");
  assert.equal(record.data.outfits[0].ids.length, 2);
  assert.equal(w.location.pathname, "/outfits");
  await click('nav a[href="/planner"]');
  assert.match(body(), /Outfit planner/);
  await button("Save packing list");
  assert.equal(record.data.trips.length, 1);
  await click("dialog .icon");
  await click('nav a[href="/stats"]');
  assert.match(body(), /Wear stats/);
  await click('nav a[href="/"]');
  await click('button[aria-label="Select multiple items"]');
  await click(".opener");
  await button("Edit selected");
  await click('dialog input[type="checkbox"]');
  await button("Summer");
  await button("Apply changes");
  assert.deepEqual(record.data.items[0].seasons, ["Summer"]);
  end();
});
test("A rejected session on the next foreground check clears open item details and photo URLs", async () => {
  const { w, body, click, q, end } = await mock("/", true);
  await click(".opener");
  assert.ok(q("dialog img.piece"));
  w.fetch = async () => Response.json({ error: "Sign in" }, { status: 401 });
  w.dispatchEvent(new w.Event("focus"));
  await sleep();
  assert.doesNotMatch(body(), /Test shirt/);
  assert.equal(q("img.piece"), null);
  assert.equal(w.localStorage.length, 0);
  assert.match(body(), preview ? /Session unavailable/ : /More outfits/);
  end();
});
if (!preview)
  test("A rejected one-time link can be replaced without retaining its URL", async () => {
    const { w, body, button, q, end } = await mock("/login#token=invalid");
    assert.doesNotMatch(body(), /Sign in to Vutadex/);
    assert.equal(w.location.hash, "");
    assert.match(body(), /could not be verified/);
    assert.ok(q("form input"));
    assert.equal(q("img.piece"), null);
    end();
  });
test("Edits preserve image keys, categories and unrelated item fields", async () => {
  const { w, body, button, click, q, record, end } = await mock("/", true);
  await click("article:nth-child(2) .opener");
  await button("Edit");
  const field = q("dialog input[maxlength='120']");
  assert.equal(field.value, "Test chinos");
  assert.equal(q("dialog select").value, "Bottoms");
  field.value = "Weekend chinos";
  field.dispatchEvent(new w.Event("input", { bubbles: true }));
  await sleep();
  await button("Save changes");
  assert.equal(record.data.items[1].name, "Weekend chinos");
  assert.equal(record.data.items[1].photo, "test-1");
  assert.match(body(), /Weekend chinos/);
  end();
});

if (!preview)
  test("A sign-in link pasted in the waiting tab is consumed only on confirmation", async () => {
    const { w, logs, q, click, button, body, end } = await mock("/login");
    q("input").value = "test@example.com";
    await click("form button");
    w.location.hash = "#token=sample";
    await sleep();
    assert.equal(w.location.hash, "");
    assert.match(body(), /Confirm sign-in/);
    assert.equal(
      logs.some(([path]) => path === "/api/auth/confirm"),
      false,
    );
    await button("Sign in to Vutadex");
    assert.match(body(), /Test shirt/);
    end();
  });

test("Create, inspect, replace a photo, edit tags, cancel deletion, then delete the last item", async () => {
  const { button, click, body, q, set, selectPhoto, record, end } = await mock(
    "/",
    true,
    { ...demo.data, items: [] },
  );
  assert.match(body(), /Your closet is empty/);
  await button("Add item");
  await selectPhoto();
  await set('input[placeholder="Navy Oxford shirt"]', " Cotton shirt ");
  await set('input[aria-label="Tags"]', " linen, Travel, travel, , ");
  await set('input[placeholder="Shelf or box"]', "Box 3");
  await button("Summer");
  await button("Add to closet");
  const created = record.data.items[0];
  assert.equal(created.name, "Cotton shirt");
  assert.equal(created.photo, "new-photo-1");
  assert.deepEqual(created.tags, ["linen", "Travel"]);
  assert.deepEqual(created.seasons, ["Summer"]);
  assert.equal(created.location, "Box 3");
  await click(".opener");
  assert.match(q("dialog").textContent, /Travel/);
  await button("Edit");
  await selectPhoto();
  await set('input[aria-label="Tags"]', "beach");
  await button("Save changes");
  assert.equal(record.data.items[0].photo, "new-photo-2");
  assert.deepEqual(record.data.items[0].tags, ["beach"]);
  await button("Delete item");
  assert.equal(record.data.items.length, 1);
  await button("Cancel");
  assert.equal(record.data.items.length, 1);
  await button("Delete item");
  await button("Delete permanently");
  assert.equal(record.data.items.length, 0);
  assert.match(body(), /Your closet is empty/);
  assert.equal(q("dialog"), null);
  end();
});

test("Filter by an exact tag, add and remove shared tags while preserving others", async () => {
  const seed = structuredClone(demo.data);
  seed.items[0].tags = ["Travel", "City"];
  seed.items[1].tags = ["Travel gear"];
  seed.items[2].tags = ["travel"];
  const { button, click, q, set, record, end } = await mock("/", true, seed);
  await button("Filters");
  await set('[aria-label="Filter by tag"]', "Travel");
  await button("Apply filters");
  assert.equal(q(".catalog-grid").childElementCount, 2);
  assert.doesNotMatch(q(".catalog-grid").textContent, /Test chinos/);
  await click(".opener");
  await button("Travel");
  assert.equal(q(".catalog-grid").childElementCount, 2);
  await click('button[aria-label="Select multiple items"]');
  await button("Select visible");
  await button("Edit selected");
  await set('[aria-label="Selected tags"]', "Weekend, travel");
  await button("Apply changes");
  assert.deepEqual(
    record.data.items.map((i) => i.tags),
    [["Travel", "City", "Weekend"], ["Travel gear"], ["travel", "Weekend"]],
  );
  await click('button[aria-label="Select multiple items"]');
  await button("Select visible");
  await button("Edit selected");
  await set('[aria-label="Tag action"]', "remove");
  await set('[aria-label="Selected tags"]', "TRAVEL");
  await button("Apply changes");
  assert.deepEqual(
    record.data.items.map((i) => i.tags),
    [["City", "Weekend"], ["Travel gear"], ["Weekend"]],
  );
  end();
});

test("Delete linked views together, preserve remaining clothes and keep packing list dates", async () => {
  const seed = structuredClone(demo.data);
  seed.items[0].id = 75;
  seed.items[1].id = 76;
  seed.items[2].id = 100;
  seed.outfits = [
    { id: 1, name: "One piece", ids: [75] },
    { id: 2, name: "Layers", ids: [75, 100] },
  ];
  seed.trips = [
    {
      id: 1,
      name: "Summer break",
      days: [[75], [75, 100], [100]],
      packed: [75, 100],
      start: "2025-08-11",
      season: "Summer",
      weather: "Mild",
      style: "Casual",
    },
  ];
  const { click, button, body, q, record, selectPhoto, end } = await mock(
    "/",
    true,
    seed,
  );
  assert.equal(q(".catalog-grid").childElementCount, 2);
  await click(".opener");
  await button("View back");
  await button("Edit");
  assert.match(body(), /Replace back photo/);
  await selectPhoto();
  await button("Save changes");
  assert.equal(record.data.items[0].photo, "test-0");
  assert.equal(record.data.items[1].photo, "new-photo-1");
  await button("Delete item");
  assert.match(body(), /front and back photos/);
  assert.match(body(), /1 empty outfit/);
  await button("Delete permanently");
  assert.deepEqual(
    record.data.items.map((i) => i.id),
    [100],
  );
  assert.deepEqual(record.data.outfits, [
    { id: 2, name: "Layers", ids: [100] },
  ]);
  assert.deepEqual(record.data.trips[0].days, [[], [100], [100]]);
  assert.deepEqual(record.data.trips[0].packed, [100]);
  await click('nav a[href="/planner"]');
  await click("aside button.row");
  assert.match(q("dialog").textContent, /No pieces left for this day/);
  assert.match(q("dialog").textContent, /Test layer/);
  end();
});

test("A failed delete leaves a split pair intact and retry only removes the selected item", async () => {
  const seed = structuredClone(demo.data);
  seed.items = [
    { ...seed.items[0], id: 75 },
    { ...seed.items[1], id: 76 },
  ];
  seed.split = true;
  const { w, click, button, body, record, q, end } = await mock(
    "/",
    true,
    seed,
  );
  await click(".opener");
  await button("Delete item");
  assert.doesNotMatch(body(), /front and back photos/);
  const fetch = w.fetch;
  w.fetch = async () => Response.json({ error: "Updated" }, { status: 409 });
  await button("Delete permanently");
  assert.match(body(), /changed on another device/);
  assert.equal(record.data.items.length, 2);
  w.fetch = fetch;
  await button("Delete permanently");
  assert.deepEqual(
    record.data.items.map((i) => i.id),
    [76],
  );
  assert.equal(q(".catalog-grid").childElementCount, 1);
  end();
});
if (!preview) {
  test("The public demo shows samples only and joining Plus does not sign in", async () => {
    const { w, body, q, logs, click, set, end } = await mock("/");
    assert.equal(w.location.pathname, "/");
    assert.match(body(), /More outfits/);
    assert.doesNotMatch(body(), /private@example|Test shirt/);
    assert.equal(q("img.piece"), null);
    assert.equal(q(".vx-sign").getAttribute("href"), "/login");
    await click(".vx-top");
    assert.match(q(".vx-name").textContent, /Your own mix/);
    await click(".vx-round");
    assert.match(q(".vx-name").textContent, /office/);
    await click(".vx-period button:last-child");
    assert.match(q(".vx-plan.plus").textContent, /\$49/);
    await click(".vx-plan.plus .vx-cta");
    assert.match(q("dialog [aria-pressed=true]").textContent, /Plus.*49/);
    await set("dialog input[type=email]", "launch@example.test");
    await click("dialog button.vx-cta");
    assert.equal(logs.length, 1, "consent required before sending");
    await click("dialog input[type=checkbox]");
    await click("dialog button.vx-cta");
    assert.deepEqual(logs.at(-1), [
      "/api/waitlist",
      {
        email: "launch@example.test",
        plan: "plus",
        consent: true,
        website: "",
      },
    ]);
    assert.match(body(), /You’re on the list/);
    assert.equal(q("img.piece"), null);
    await click("dialog button.vx-cta");
    await click(".vx-foot button:first-child");
    await set("dialog input[type=email]", "launch@example.test");
    await click("dialog button.vx-cta");
    assert.deepEqual(logs.at(-1), [
      "/api/waitlist/remove",
      { email: "launch@example.test" },
    ]);
    assert.equal(logs.length, 3);
    end();
  });
  test("A guest cannot open a private route through the demo", async () => {
    const { w, q, end } = await mock("/outfits");
    assert.equal(w.location.pathname, "/login");
    assert.equal(q(".stylist"), null);
    assert.equal(q(".vx-board"), null);
    end();
  });
}
test("Outfit ideas can keep a starting piece and save to this closet", async () => {
  const seed = structuredClone(demo.data);
  seed.items.push({
    ...seed.items[1],
    id: 4,
    photo: "test-4",
    name: "Other chinos",
  });
  const { q, click, record, end } = await mock("/outfits", true, seed);
  const pin = q(".stylist-inputs > label:last-of-type select");
  pin.value = "1";
  pin.dispatchEvent(
    new pin.ownerDocument.defaultView.Event("change", { bubbles: true }),
  );
  await sleep();
  assert.match(q(".stylist-gallery").textContent, /Test shirt/);
  const initial = q(".stylist-gallery").textContent;
  await click(".stylist-result .line button");
  assert.notEqual(q(".stylist-gallery").textContent, initial);
  await click(".stylist-result .btn.blue");
  assert.equal(record.data.outfits.length, 1);
  assert.ok(record.data.outfits[0].ids.includes(1));
  assert.ok(q(".stylist-result .btn.blue").disabled);
  end();
});
if (!preview)
  test("The sample stylist runs without fetching any private inventory or images", async () => {
    const { click, q, set, logs, end } = await mock("/");
    await click(".vx-demo");
    await set(".vx-sample-inside > label select", "8");
    const first = q(".vx-sample-parts").textContent;
    assert.match(first, /Penny loafers/);
    await click(".vx-rotate");
    assert.match(q(".vx-sample-parts").textContent, /Penny loafers/);
    assert.notEqual(q(".vx-sample-parts").textContent, first);
    assert.deepEqual(
      logs.map((x) => x[0]),
      ["/api/closet"],
    );
    await click(".vx-sample .vx-cta");
    assert.ok(q(".vx-dialog input[type=email]"));
    assert.equal(q(".vx-sample"), null);
    end();
  });

if (!preview) {
  test("Open signup routes Free to a private login while keeping paid checkout unavailable without Stripe", async () => {
    const { w, q, body, click, end } = await mock("/", true);
    w.fetch = async () =>
      Response.json({ signup: true, billing: false }, { status: 401 });
    w.dispatchEvent(new w.Event("focus"));
    await sleep();
    assert.match(body(), /Build my closet/);
    assert.doesNotMatch(body(), /invite-only/);
    assert.match(q(".vx-plan.free").textContent, /Start free/);
    await click(".vx-plan.plus .vx-cta");
    assert.match(q("dialog").textContent, /Plus opens/);
    assert.equal(q("dialog .vx-choices"), null);
    end();
  });
  test("Plan changes use the current identity, chosen period and a trusted hosted destination", async () => {
    const { w, record, q, body, button, click, end } = await mock("/", true);
    record.membership = {
      plan: "free",
      billingEnabled: true,
      aiEnabled: true,
      canManage: false,
      periodEnd: null,
    };
    w.dispatchEvent(new w.Event("focus"));
    await sleep();
    await click(".avatar");
    await click("dialog button.row");
    assert.match(q("dialog").textContent, /1,000 pieces/);
    await click(".member-prices button:last-child");
    assert.match(body(), /49 USD each year/);
    const calls = [];
    w.fetch = async (url, options) => {
      calls.push([
        url,
        JSON.parse(options.body),
        options.headers["X-Vutadex-User"],
      ]);
      return Response.json({
        url: "https://checkout.stripe.com.example.test/session",
      });
    };
    await button("Continue to Stripe");
    assert.deepEqual(calls, [
      ["/api/billing/checkout", { period: "year" }, record.user.id],
    ]);
    assert.match(body(), /Unable to verify/);
    assert.equal(w.location.hostname, "wardrobe.example");
    end();
  });
  test("Changing a return URL alone cannot unlock Plus", async () => {
    const { w, q, body, logs, end } = await mock(
      "/outfits?billing=success",
      true,
    );
    assert.equal(w.location.search, "");
    assert.equal(q(".stylist-ai"), null);
    assert.doesNotMatch(body(), /Plus is active/);
    assert.equal(logs.filter(([p]) => p.includes("checkout")).length, 0);
    end();
  });
}
