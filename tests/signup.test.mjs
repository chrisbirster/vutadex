import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, jpeg, other, owner } from "./helpers.mjs";

const alice = "alice@example.test";
const bob = "bob@example.test";
const empty = { items: [], outfits: [], trips: [], split: true };
function onboard(t) {
  const f = fixture(t);
  f.env.PUBLIC_SIGNUP = "1";
  const count = (table) =>
    f.db.prepare("SELECT COUNT(*) n FROM " + table).get().n;
  const confirm = (token) => f.api("auth/confirm", { json: { token } });
  const preview = (token) => f.api("auth/preview", { json: { token } });
  return { ...f, count, confirm, preview };
}

test("only confirming a single-use emailed link creates a new private account", async (t) => {
  const { db, count, api, requestToken, preview, confirm, closet, mail } =
    onboard(t);
  const token = await requestToken("  AlIcE@Example.Test  ");
  assert.equal(mail[0].to, alice);
  const pending = db.prepare("SELECT * FROM signup_links").get();
  assert.equal(pending.email, alice);
  assert.notEqual(pending.token_hash, token);
  assert.equal(count("users"), 2);
  assert.equal(count("wardrobes"), 2);
  assert.equal(count("sessions"), 0);
  const prompt = await preview(token);
  assert.equal(prompt.status, 200);
  assert.deepEqual(await prompt.json(), { email: alice });
  assert.match(prompt.headers.get("Cache-Control"), /no-store/);
  assert.equal(prompt.headers.has("Set-Cookie"), false);
  assert.equal(count("users"), 2);
  assert.equal(count("sessions"), 0);
  for (const path of ["auth/preview", "auth/confirm"]) {
    assert.equal(
      (await api(path, { json: { token }, from: null })).status,
      403,
    );
    assert.equal(
      (await api(path, { json: { token, email: owner } })).status,
      400,
    );
  }
  const pair = await Promise.all([confirm(token), confirm(token)]);
  assert.deepEqual(pair.map((r) => r.status).sort(), [200, 400]);
  assert.equal(pair.find((r) => !r.ok).headers.has("Set-Cookie"), false);
  const cookie = pair
    .find((r) => r.ok)
    .headers.get("Set-Cookie")
    .split(";")[0];
  const { user, revision, data } = await closet(cookie);
  assert.equal(user.email, alice);
  assert.match(user.id, /^[a-f\d-]{36}$/);
  assert.deepEqual(data, empty);
  assert.equal(revision, 1);
  assert.equal((await confirm(token)).status, 400);
  assert.equal((await preview(token)).status, 400);
  assert.equal(count("signup_links"), 0);
  assert.equal(count("users"), 3);
  assert.equal(count("wardrobes"), 3);
  assert.equal(count("sessions"), 1);
});

test("public signup can never create or repair the imported owner's account", async (t) => {
  const { db, api, mail, count, requestToken, confirm } = onboard(t);
  const send = () => api("auth/request", { json: { email: owner } });
  const token = await requestToken(owner);
  db.prepare(
    "DELETE FROM wardrobes WHERE user_id=(SELECT id FROM users WHERE email=?)",
  ).run(owner);
  db.exec("DELETE FROM mail_limits");
  assert.equal((await send()).status, 200);
  assert.equal((await confirm(token)).status, 400);
  db.prepare("DELETE FROM users WHERE email=?").run(owner);
  assert.equal((await send()).status, 200);
  assert.equal(mail.length, 1);
  assert.equal(count("users"), 1);
  assert.equal(count("signup_links"), 0);
});

test("expired, failed or disabled signup links confer no access", async (t) => {
  const { db, env, count, api, requestToken, preview, confirm } = onboard(t);
  const token = await requestToken(alice);
  db.exec("UPDATE signup_links SET expires_at=unixepoch()-1");
  assert.equal((await preview(token)).status, 400);
  assert.equal((await confirm(token)).status, 400);
  const token2 = await requestToken(bob);
  env.PUBLIC_SIGNUP = "0";
  assert.equal((await preview(token2)).status, 400);
  assert.equal((await confirm(token2)).status, 400);
  env.PUBLIC_SIGNUP = "1";
  const failed = "lost@example.test";
  env.EMAIL.send = async () => {
    throw Error("Simulated delivery failure");
  };
  const res = await api("auth/request", { json: { email: failed } });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(
    db.prepare("SELECT 1 FROM signup_links WHERE email=?").get(failed),
    undefined,
  );
  assert.equal(count("users"), 2);
  assert.equal(count("sessions"), 0);
});

test("two different links issued before activation cannot create duplicate accounts or sessions", async (t) => {
  let time = 1_800_000_000_000;
  t.mock.method(Date, "now", () => time);
  const { count, requestToken, confirm, login, closet, api, mail } = onboard(t);
  const token = await requestToken(alice);
  time += 61_000;
  const second = await requestToken(alice);
  const results = await Promise.all([confirm(token), confirm(second)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 400]);
  assert.equal(count("users"), 3);
  assert.equal(count("signup_links"), 0);
  assert.equal(count("sessions"), 1);
  const cookie = results
    .find((r) => r.ok)
    .headers.get("Set-Cookie")
    .split(";")[0];
  const before = await closet(cookie);
  await api("auth/request", { json: { email: alice } });
  assert.equal(mail.length, 2);
  time += 61_000;
  const next = await login(alice);
  assert.deepEqual(await closet(next), before);
  assert.equal(count("users"), 3);
});

test("closet creation, session creation and link redemption roll back together on failure", async (t) => {
  const { db, requestToken, confirm, count } = onboard(t);
  const token = await requestToken(alice);
  db.exec(
    "CREATE TRIGGER fail_session BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT,'unavailable'); END;",
  );
  const failed = await confirm(token);
  assert.equal(failed.status, 503);
  assert.equal(failed.headers.has("Set-Cookie"), false);
  assert.equal(count("users"), 2);
  assert.equal(count("wardrobes"), 2);
  assert.equal(count("signup_links"), 1);
  db.exec("DROP TRIGGER fail_session");
  assert.equal((await confirm(token)).status, 200);
  assert.equal(count("users"), 3);
  assert.equal(count("wardrobes"), 3);
  assert.equal(count("signup_links"), 0);
});

test("per-recipient and global budgets hold across IPs without revealing membership or blocking owner mail", async (t) => {
  let time = 1_800_000_000_000;
  t.mock.method(Date, "now", () => time);
  const { env, api, mail, count, login } = onboard(t);
  env.PUBLIC_EMAIL_DAILY_LIMIT = "2";
  const request = async (email, ip) => {
    const r = await api("auth/request", {
      json: { email },
      headers: { "CF-Connecting-IP": "192.0.2." + ip },
    });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true });
    assert.equal(r.headers.has("Set-Cookie"), false);
  };
  await Promise.all([request(alice, 1), request(alice.toUpperCase(), 2)]);
  assert.equal(mail.length, 1);
  await Promise.all([request(bob, 3), request(other, 4)]);
  assert.equal(mail.length, 2);
  await request("budget@example.test", 5);
  assert.equal(mail.length, 2);
  assert.equal(count("users"), 2);
  assert.ok(await login(owner));
  assert.equal(mail.length, 3);
  time += 86_401_000;
  await request("budget@example.test", 5);
  assert.equal(mail.length, 4);
});

test("a stale tab cannot save data or upload photos under a replacement session", async (t) => {
  const { login, closet, count, api } = onboard(t);
  const first = await closet(await login(alice));
  const cookie = await login(bob);
  const second = await closet(cookie);
  for (const id of ["", first.user.id]) {
    const headers = { "X-Vutadex-User": id };
    assert.equal(
      (
        await api("closet", {
          method: "PUT",
          cookie,
          headers,
          json: { revision: first.revision, data: first.data },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await api("image", {
          cookie,
          body: jpeg,
          headers: {
            ...headers,
            "Content-Type": "image/jpeg",
            "x-closet": "photo",
          },
        })
      ).status,
      403,
    );
  }
  assert.deepEqual(await closet(cookie), second);
  assert.equal(count("photos"), 0);
});

test("a Plus waitlist preference never grants the owner's identity or billing privileges", async (t) => {
  const { api, login, closet, requestToken, preview, confirm, count } =
    onboard(t);
  const optedIn = await api("waitlist", {
    json: { email: alice, plan: "plus", consent: true },
  });
  assert.equal(optedIn.status, 200);
  for (const spoof of [{ id: "spoof" }, { plan: "plus" }, { isOwner: true }]) {
    assert.equal(
      (
        await api("auth/request", {
          json: { email: alice, ...spoof },
        })
      ).status,
      400,
    );
  }
  const user = await closet(await login(alice));
  assert.equal(user.membership.plan, "free");
  assert.equal(user.membership.canManage, false);
  const token = await requestToken(owner);
  const prompt = await preview(token);
  assert.equal(prompt.status, 200);
  assert.deepEqual(await prompt.json(), { email: owner });
  const result = await confirm(token);
  const original = await closet(result.headers.get("Set-Cookie").split(";")[0]);
  assert.equal(original.user.email, owner);
  assert.equal(original.membership.plan, "plus");
  assert.notEqual(original.user.id, user.user.id);
  assert.equal(count("users"), 3);
  assert.equal(count("billing_accounts"), 0);
  assert.equal(count("waitlist"), 1);
});
