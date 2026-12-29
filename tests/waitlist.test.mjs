import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/index.ts";
import { fixture, owner } from "./helpers.mjs";

const signup = { email: "fan@example.test", plan: "free", consent: true };

test("launch interest is case-insensitive, first-write-only and separate from users", async (t) => {
  const { api, db, mail } = fixture(t);
  const submit = async (json) => {
    const r = await api("waitlist", { json });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true });
    assert.equal(r.headers.has("Set-Cookie"), false);
    assert.match(r.headers.get("Cache-Control"), /no-store/);
    assert.match(r.headers.get("X-Robots-Tag"), /noindex/);
  };
  await submit({ ...signup, email: "  FAN@Example.Test  ", website: "" });
  await submit({ ...signup, plan: "plus" });
  await submit({ ...signup, email: owner, plan: "plus" });
  const rows = db.prepare("SELECT * FROM waitlist ORDER BY email").all();
  assert.deepEqual(rows.map((r) => [r.email, r.plan]), [
    [signup.email, "free"],
    [owner, "plus"],
  ]);
  assert.ok(rows.every((r) => r.consented_at > 0 && r.consent_version === "launch-v1"));
  assert.equal(db.prepare("SELECT count(*) AS n FROM users").get().n, 2);
  assert.equal((await api("closet")).status, 401);
  assert.equal((await api("image?id=1")).status, 401);
  assert.equal((await api("waitlist")).status, 404);
  assert.equal((await api("auth/request", { json: { email: signup.email } })).status, 200);
  assert.equal(mail.length, 0);
});

test("only explicit same-origin JSON requests with consent can join", async (t) => {
  const { api, db } = fixture(t);
  for (const options of [
    { from: null },
    { from: "https://another.example.test" },
    { headers: { "Sec-Fetch-Site": "cross-site" } },
  ]) {
    assert.equal((await api("waitlist", { json: signup, ...options })).status, 403);
  }
  assert.equal((await api("waitlist", { method: "PUT", json: signup })).status, 404);
  assert.equal((await api("waitlist", { body: JSON.stringify(signup) })).status, 400);
  for (const change of [
    { email: "no domain" },
    { email: "a".repeat(250) + "@example.test" },
    { plan: "paid" },
    { consent: false },
    { consent: undefined },
    { consent: "true" },
    { userId: "forged" },
    { website: "x".repeat(1024) },
  ]) {
    const r = await api("waitlist", { json: { ...signup, ...change } });
    assert.equal(r.status, 400);
  }
  const bot = await api("waitlist", { json: { ...signup, website: "bot.test" } });
  assert.deepEqual(await bot.json(), { ok: true });
  assert.equal(db.prepare("SELECT count(*) AS n FROM waitlist").get().n, 0);
});

test("duplicates count toward a separate expiring limit and cannot lock out the owner", async (t) => {
  let time = 1_800_000_000_000;
  t.mock.method(Date, "now", () => time);
  const { api, db, login } = fixture(t);
  for (let n = 0; n < 5; n++)
    assert.equal((await api("waitlist", { json: signup })).status, 200);
  const next = { ...signup, email: "new@example.test" };
  const headers = { "X-Forwarded-For": "192.0.2.44" };
  const denied = await api("waitlist", { json: next, headers });
  assert.equal(denied.status, 429);
  assert.equal(denied.headers.get("Retry-After"), "600");
  assert.equal(db.prepare("SELECT count(*) AS n FROM waitlist").get().n, 1);
  assert.equal(db.prepare("SELECT length(scope) AS n FROM waitlist_limits").get().n, 32);
  const other = await api("waitlist", {
    json: next,
    headers: { "CF-Connecting-IP": "192.0.2.44" },
  });
  assert.equal(other.status, 200);
  assert.ok(await login());
  time += 600_000;
  assert.equal((await api("waitlist", { json: signup })).status, 200);
  assert.equal(db.prepare("SELECT count(*) AS n FROM waitlist_limits").get().n, 1);
});

test("only the production landing page can be indexed", async (t) => {
  const { env } = fixture(t);
  const robots = async (path) => {
    const r = await worker.fetch(new Request(env.APP_ORIGIN + path), env, {});
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("Cache-Control"), "no-store");
    return r.headers.get("X-Robots-Tag");
  };
  assert.match(await robots("/"), /noindex/);
  env.APP_ORIGIN = "https://vutadex.com";
  assert.equal(await robots("/"), "index, follow");
  for (const path of ["/?token=test", "/login", "/closet", "/outfits", "/planner", "/stats"])
    assert.match(await robots(path), /noindex/);
});

test("withdrawal deletes only the requested contact without confirming membership", async (t) => {
  const { api, db, login, closet, mail } = fixture(t);
  const cookie = await login();
  const before = await closet(cookie);
  await api("waitlist", { json: signup });
  await api("waitlist", { json: { ...signup, email: owner } });
  const withdraw = (email) => api("waitlist/remove", { json: { email } });
  for (const email of [owner.toUpperCase(), owner, "absent@example.test"]) {
    const r = await withdraw(email);
    assert.equal(r.status, 200);
    assert.equal(r.headers.has("Set-Cookie"), false);
    assert.deepEqual(await r.json(), { ok: true });
  }
  assert.equal((await api("waitlist/remove", { json: signup })).status, 400);
  assert.equal((await withdraw("not an email")).status, 400);
  const crossSite = await api("waitlist/remove", {
    json: { email: signup.email },
    from: "https://other.example.test",
  });
  assert.equal(crossSite.status, 403);
  assert.equal((await api("waitlist/remove")).status, 404);
  assert.deepEqual(db.prepare("SELECT email FROM waitlist").all().map((r) => r.email), [
    signup.email,
  ]);
  assert.deepEqual(await closet(cookie), before);
  assert.equal(mail.length, 1);
});

test("withdrawals have an independent request budget even after repeated joins", async (t) => {
  t.mock.method(Date, "now", () => 1_800_000_000_000);
  const { api, db } = fixture(t);
  for (let n = 0; n < 6; n++) await api("waitlist", { json: signup });
  const remove = () => api("waitlist/remove", { json: { email: signup.email } });
  for (let n = 0; n < 5; n++) assert.equal((await remove()).status, 200);
  assert.equal((await remove()).status, 429);
  assert.equal(db.prepare("SELECT count(*) AS n FROM waitlist").get().n, 0);
});
