import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, jpeg, other, owner } from "./helpers.mjs";

function wardrobe(photo) {
  return {
    items: [
      {
        id: 1,
        name: "Summer shirt",
        category: "Shirts",
        color: "White",
        tags: ["Linen"],
        seasons: ["Summer"],
        location: "Box 1",
        status: "stored",
        favorite: false,
        wears: ["2025-08-02"],
        notes: "Private note",
        since: "2025-08-01",
        photo,
      },
    ],
    outfits: [{ id: 1, name: "Weekend", ids: [1] }],
    trips: [],
    split: false,
  };
}

test("anonymous visitors cannot read data, mutate a closet or upload a picture", async (t) => {
  const { api } = fixture(t);
  assert.equal((await api("closet")).status, 401);
  assert.equal(
    (await api("closet", { cookie: "session=invalid" })).status,
    401,
  );
  assert.equal((await api("image?id=" + crypto.randomUUID())).status, 401);
  assert.equal(
    (
      await api("closet", {
        method: "PUT",
        json: { revision: 1, data: wardrobe(crypto.randomUUID()) },
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await api("image", {
        body: jpeg,
        headers: { "Content-Type": "image/jpeg", "x-closet": "photo" },
      })
    ).status,
    401,
  );
});

test("only the provisioned owner receives mail, without revealing membership", async (t) => {
  const { api, mail, db } = fixture(t);
  const request = (email) => api("auth/request", { json: { email } });
  const unknown = await request("stranger@example.test");
  const nonOwner = await request(other);
  assert.equal(mail.length, 0);
  assert.equal(db.prepare("SELECT count(*) AS n FROM users").get().n, 2);
  const authorized = await request(owner);
  assert.equal(mail.length, 1);
  assert.equal(mail[0].to, owner);
  const expected = await authorized.json();
  for (const response of [unknown, nonOwner]) {
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), expected);
  }
});

test("magic links are sent as fragments, stored hashed, and consumed exactly once", async (t) => {
  const { api, requestToken, db } = fixture(t);
  const token = await requestToken();
  assert.notEqual(
    db.prepare("SELECT token_hash FROM magic_links").get().token_hash,
    token,
  );
  const confirm = () => api("auth/confirm", { json: { token } });
  const results = await Promise.all([confirm(), confirm()]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 400]);
  assert.equal(
    results.find((r) => r.status === 400).headers.has("Set-Cookie"),
    false,
  );
  assert.equal((await confirm()).status, 400);
  assert.equal(db.prepare("SELECT count(*) AS n FROM sessions").get().n, 1);
});

test("expired magic links do not create a session", async (t) => {
  const { api, requestToken, db } = fixture(t);
  const token = await requestToken();
  db.exec("UPDATE magic_links SET expires_at = unixepoch() - 1");
  const res = await api("auth/confirm", { json: { token } });
  assert.equal(res.status, 400);
  assert.equal(res.headers.has("Set-Cookie"), false);
  assert.equal(db.prepare("SELECT count(*) AS n FROM sessions").get().n, 0);
});

test("session binds the owner identity and expires even with a retained cookie", async (t) => {
  const { api, login, closet, db } = fixture(t);
  const cookie = await login();
  assert.notEqual(
    db.prepare("SELECT token_hash FROM sessions").get().token_hash,
    cookie.split("=")[1],
  );
  const row = db
    .prepare("SELECT id, email FROM users WHERE email = ?")
    .get(owner);
  assert.deepEqual((await closet(cookie)).user, { ...row });
  db.exec("UPDATE sessions SET expires_at = unixepoch() - 1");
  assert.equal((await api("closet", { cookie })).status, 401);
});

test("logout invalidates a copied session for data and photos", async (t) => {
  const { api, login, upload } = fixture(t);
  const cookie = await login();
  const key = await upload(cookie);
  const res = await api("auth/logout", { cookie, json: {} });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("Set-Cookie"), /Max-Age=0/i);
  assert.equal((await api("closet", { cookie })).status, 401);
  assert.equal((await api("image?id=" + key, { cookie })).status, 401);
});

test("cross-site and missing-origin requests cannot trigger mail, use a link, mutate or log out", async (t) => {
  const { api, requestToken, mail, closet } = fixture(t);
  const external = "https://elsewhere.example.test";
  for (const from of [external, null]) {
    assert.equal(
      (await api("auth/request", { from, json: { email: owner } })).status,
      403,
    );
  }
  assert.equal(mail.length, 0);
  const token = await requestToken();
  assert.equal(
    (await api("auth/confirm", { from: external, json: { token } })).status,
    403,
  );
  const login = await api("auth/confirm", { json: { token } });
  const cookie = login.headers.get("Set-Cookie").split(";")[0];
  const { revision, data } = await closet(cookie);
  for (const from of [external, null]) {
    assert.equal(
      (
        await api("closet", {
          from,
          cookie,
          method: "PUT",
          json: { revision, data },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await api("image", {
          from,
          cookie,
          body: jpeg,
          headers: { "Content-Type": "image/jpeg", "x-closet": "photo" },
        })
      ).status,
      403,
    );
    assert.equal(
      (await api("auth/logout", { from, cookie, json: {} })).status,
      403,
    );
  }
  assert.equal((await closet(cookie)).revision, revision);
});

test("a real JPEG round-trips and cannot be retrieved without a session", async (t) => {
  const { api, login, upload } = fixture(t);
  const cookie = await login();
  const key = await upload(cookie);
  const path = "image?id=" + key;
  const res = await api(path, { cookie });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Content-Type"), "image/jpeg");
  assert.match(res.headers.get("Cache-Control"), /no-store|private/i);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), jpeg);
  assert.equal((await api(path)).status, 401);
});

test("a stale client cannot overwrite newer wardrobe edits", async (t) => {
  const { api, login, closet, upload } = fixture(t);
  const cookie = await login();
  const { revision } = await closet(cookie);
  const data = wardrobe(await upload(cookie));
  const put = (value) =>
    api("closet", { cookie, method: "PUT", json: { revision, data: value } });
  const res = await put(data);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).revision, revision + 1);
  assert.equal((await put({ ...data, outfits: [] })).status, 409);
  const newer = await closet(cookie);
  assert.equal(newer.revision, revision + 1);
  assert.deepEqual(newer.data, data);
});

test("a second owner cannot read or reference the first owner’s images or wardrobe", async (t) => {
  const { env, api, login, closet, upload } = fixture(t);
  const first = await login();
  const key = await upload(first);
  const data = wardrobe(key);
  const { revision } = await closet(first);
  const saved = await api("closet", {
    cookie: first,
    method: "PUT",
    json: { revision, data },
  });
  assert.equal(saved.status, 200);
  env.OWNER_EMAIL = other;
  const second = await login(other);
  const before = await closet(second);
  assert.equal(before.user.email, other);
  assert.deepEqual(before.data.items, []);
  assert.equal((await api("closet", { cookie: first })).status, 401);
  const denied = await api("image?id=" + key, { cookie: second });
  assert.equal(denied.status, 404);
  const ownData = wardrobe(await upload(second));
  const mixed = {
    ...ownData,
    items: [...ownData.items, { ...data.items[0], id: 2 }],
  };
  const foreign = await api("closet", {
    cookie: second,
    method: "PUT",
    json: { revision: before.revision, data: mixed },
  });
  assert.equal(foreign.status, 404);
  assert.deepEqual(await closet(second), before);
});

test("repeated requests are throttled without duplicate email", async (t) => {
  const { api, requestToken, mail } = fixture(t);
  await requestToken();
  const repeat = () => api("auth/request", { json: { email: owner } });
  for (let i = 1; i < 12; i++) assert.equal((await repeat()).status, 200);
  assert.equal((await repeat()).status, 429);
  assert.equal(mail.length, 1);
});

test("changing the configured address invalidates previously issued links", async (t) => {
  const { env, api, requestToken, db } = fixture(t);
  const token = await requestToken();
  env.OWNER_EMAIL = other;
  assert.equal((await api("auth/confirm", { json: { token } })).status, 400);
  assert.equal(db.prepare("SELECT count(*) AS n FROM sessions").get().n, 0);
});

test("auth rejects non-JSON, oversized, malformed or invalid messages before sending mail", async (t) => {
  const { api, mail } = fixture(t);
  const path = "auth/request";
  const body = JSON.stringify({ email: owner });
  const headers = { "Content-Type": "application/json" };
  assert.equal((await api(path, { body })).status, 400);
  assert.equal(
    (await api(path, { body: body + " ".repeat(1024), headers })).status,
    400,
  );
  assert.equal((await api(path, { body: "{", headers })).status, 400);
  assert.equal((await api(path, { json: { email: "invalid" } })).status, 400);
  assert.equal(mail.length, 0);
});

test("invalid image uploads are declined without creating database records", async (t) => {
  const { api, db, login } = fixture(t);
  const cookie = await login();
  const headers = { "Content-Type": "image/jpeg", "x-closet": "photo" };
  assert.equal(
    (
      await api("image", {
        cookie,
        body: jpeg,
        headers: { "Content-Type": "image/jpeg" },
      })
    ).status,
    415,
  );
  assert.equal(
    (await api("image", { cookie, body: "plain text", headers })).status,
    400,
  );
  assert.equal(
    (await api("image", { cookie, body: jpeg.subarray(0, -2), headers }))
      .status,
    400,
  );
  assert.equal(db.prepare("SELECT count(*) AS n FROM photos").get().n, 0);
});

test("closet validates references, rejects spoofed identities and normalizes wear dates", async (t) => {
  const { api, login, closet, upload } = fixture(t);
  const cookie = await login();
  const before = await closet(cookie);
  const data = wardrobe(await upload(cookie));
  const put = (data, extra) =>
    api("closet", {
      cookie,
      method: "PUT",
      json: { revision: before.revision, data, ...extra },
    });
  assert.equal((await put(data, { user: { email: other } })).status, 400);
  assert.equal(
    (await put({ ...data, items: [...data.items, ...data.items] })).status,
    400,
  );
  assert.equal(
    (await put({ ...data, outfits: [{ ...data.outfits[0], ids: [2] }] }))
      .status,
    400,
  );
  assert.equal(
    (
      await put({
        ...data,
        items: [
          { ...data.items[0], original: "https://elsewhere.example.test/" },
        ],
      })
    ).status,
    400,
  );
  const trip = {
    id: 1,
    name: "Weekend",
    days: [[1]],
    packed: [1],
    start: "2025-08-08",
    season: "Summer",
    style: "Casual",
    weather: "Mild",
  };
  assert.equal(
    (await put({ ...data, trips: [{ ...trip, packed: [2] }] })).status,
    400,
  );
  assert.equal(
    (await put({ ...data, trips: [{ ...trip, days: [[2]] }] })).status,
    400,
  );
  assert.deepEqual(await closet(cookie), before);
  data.trips.push(trip);
  data.items[0].wears.push("2025-08-01", "2025-08-02");
  assert.equal((await put(data)).status, 200);
  const saved = await closet(cookie);
  assert.deepEqual(saved.data.items[0].wears, ["2025-08-01", "2025-08-02"]);
  assert.deepEqual(saved.data.trips, [trip]);
});

test("private image routes cannot fall through to public assets or cross-site fetches", async (t) => {
  const { api, login, env, upload } = fixture(t);
  const cookie = await login();
  const key = await upload(cookie);
  const headers = { "Sec-Fetch-Site": "cross-site" };
  assert.equal((await api("image?id=" + key, { cookie, headers })).status, 403);
  assert.equal((await api("closet", { cookie, headers })).status, 403);
  assert.equal((await api("../catalog/" + key + ".jpg")).status, 404);
  assert.equal((await api("../users/example/photos/" + key)).status, 404);
  const page = await api("../login");
  assert.equal(page.status, 200);
  assert.match(
    page.headers.get("Content-Security-Policy"),
    /frame-ancestors 'none'/,
  );
  assert.equal(page.headers.get("Referrer-Policy"), "no-referrer");
  env.APP_ORIGIN = "https://elsewhere.example.test";
  assert.equal((await api("closet", { cookie })).status, 404);
});

const empty = { items: [], outfits: [], trips: [], split: false };

async function editor(t) {
  const setup = fixture(t);
  const { login, api, closet, db, env } = setup;
  const cookie = await login();
  const { user } = await closet(cookie);
  const save = (revision, data) =>
    api("closet", { cookie, method: "PUT", json: { revision, data } });
  const check = async (photo, present) => {
    const row = db.prepare("SELECT user_id FROM photos WHERE id=?").get(photo);
    assert.equal(row?.user_id, present ? user.id : undefined);
    assert.equal(
      (await api("image?id=" + photo, { cookie })).status,
      present ? 200 : 404,
    );
    const obj = await env.BUCKET.get("users/" + user.id + "/photos/" + photo);
    assert.equal(Boolean(obj), present);
  };
  return { ...setup, cookie, user, save, check };
}

test("create, tag, replace, remove the last item and create again with a new photo", async (t) => {
  const { cookie, save, upload, check, closet } = await editor(t);
  const first = await upload(cookie);
  const second = await upload(cookie);
  const data = wardrobe(first);
  assert.equal((await save(1, data)).status, 200);
  await check(first, true);
  const item = data.items[0];
  Object.assign(item, {
    name: "Blue linen",
    tags: ["linen", "travel"],
    seasons: ["Summer", "Fall"],
    location: "Downstairs",
    photo: second,
  });
  assert.equal((await save(2, data)).status, 200);
  assert.deepEqual((await closet(cookie)).data, data);
  await check(first, false);
  await check(second, true);
  // A stale browser attempting to reattach an old photo loses the race.
  assert.equal((await save(2, wardrobe(first))).status, 409);
  assert.equal((await save(3, wardrobe(first))).status, 404);
  assert.equal((await save(3, { ...data, items: [] })).status, 400);
  await check(second, true);
  assert.equal((await save(3, empty)).status, 200);
  assert.deepEqual((await closet(cookie)).data, empty);
  await check(second, false);
  const next = wardrobe(await upload(cookie));
  assert.equal((await save(4, next)).status, 200);
  assert.deepEqual((await closet(cookie)).data, next);
});

test("deleting a front and back pair clears both files and keeps later trip dates in place", async (t) => {
  const { cookie, save, upload, check, closet } = await editor(t);
  const data = wardrobe(await upload(cookie));
  const front = await upload(cookie),
    back = await upload(cookie);
  data.items.push(
    { ...data.items[0], id: 75, photo: front },
    { ...data.items[0], id: 76, photo: back },
  );
  data.outfits[0].ids.push(75);
  data.trips.push({
    id: 1,
    name: "City break",
    start: "2026-10-01",
    weather: "Cool",
    style: "Casual",
    season: "Fall",
    days: [[1], [75], [1, 75]],
    packed: [75],
  });
  assert.equal((await save(1, data)).status, 200);
  data.items = data.items.slice(0, 1);
  data.split = true;
  data.outfits[0].ids = [1];
  data.trips[0].days = [[1], [], [1]];
  assert.equal((await save(2, data)).status, 400); // packed still contains 75
  await check(front, true);
  await check(back, true);
  data.trips[0].packed = [];
  assert.equal((await save(2, data)).status, 200);
  assert.deepEqual((await closet(cookie)).data, data);
  await check(front, false);
  await check(back, false);
  await check(data.items[0].photo, true);
});

test("only the last reference releases a photo, and another tab's unattached upload survives", async (t) => {
  const { cookie, save, upload, check } = await editor(t);
  const original = await upload(cookie);
  const data = wardrobe(original);
  data.items.push({ ...data.items[0], id: 2 });
  assert.equal((await save(1, data)).status, 200);
  const replacement = await upload(cookie);
  const waiting = await upload(cookie);
  data.items[0].photo = replacement;
  assert.equal((await save(2, data)).status, 200);
  await check(original, true);
  await check(replacement, true);
  await check(waiting, true);
  data.items.pop();
  assert.equal((await save(3, data)).status, 200);
  await check(original, false);
  await check(replacement, true);
  assert.equal((await save(4, wardrobe(waiting))).status, 200);
  await check(waiting, true);
  await check(replacement, false);
});

test("competing replacement and delete requests can revoke only the winning revision's old photo", async (t) => {
  const { cookie, save, upload, check, closet } = await editor(t);
  const old = await upload(cookie),
    next = await upload(cookie);
  assert.equal((await save(1, wardrobe(old))).status, 200);
  const race = await Promise.all([save(2, wardrobe(next)), save(2, empty)]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  const winning = await closet(cookie);
  assert.equal(winning.revision, 3);
  assert.deepEqual(winning.data, race[0].ok ? wardrobe(next) : empty);
  await check(old, false);
  await check(next, true);
});

test("D1 revokes direct URLs immediately on removal, then retries failed R2 cleanup for that owner only", async (t) => {
  const { env, db, api, login, cookie, save, upload, check, closet } =
    await editor(t);
  const old = await upload(cookie);
  assert.equal((await save(1, wardrobe(old))).status, 200);
  const key = db
    .prepare("SELECT object_key FROM photos WHERE id=?")
    .get(old).object_key;
  const cleanup = env.BUCKET.delete;
  const count = () =>
    db.prepare("SELECT count(*) AS n FROM photo_cleanup").get().n;
  env.BUCKET.delete = async () => {
    throw new Error("Simulated R2 timeout");
  };
  assert.equal((await save(2, empty)).status, 200);
  assert.equal((await api("image?id=" + old, { cookie })).status, 404);
  assert.equal(count(), 1);
  env.BUCKET.delete = cleanup;
  env.OWNER_EMAIL = other;
  const second = await login(other);
  assert.deepEqual((await closet(second)).data, empty);
  const foreign = await upload(second);
  const put = (revision, data) =>
    api("closet", { cookie: second, method: "PUT", json: { revision, data } });
  assert.equal((await put(1, wardrobe(foreign))).status, 200);
  assert.equal((await put(2, empty)).status, 200);
  assert.equal(count(), 1);
  assert.ok(await env.BUCKET.get(key));
  env.OWNER_EMAIL = owner;
  assert.deepEqual((await closet(cookie)).data, empty);
  assert.equal(count(), 0);
  await check(old, false);
});

test("two public signups and the original owner keep separate closets, photos and sessions", async (t) => {
  const { db, env, api, login, upload, closet } = fixture(t);
  const store = async (cookie, photo, name) => {
    const data = wardrobe(photo);
    data.items[0].name = name;
    data.split = true;
    const r = await api("closet", {
      method: "PUT",
      cookie,
      json: { revision: 1, data },
    });
    assert.equal(r.status, 200);
    return data;
  };
  const original = await login();
  const key = await upload(original);
  const ownerData = await store(original, key, "Owner-only photo");
  env.PUBLIC_SIGNUP = "1";
  const first = await login("first@example.test");
  const second = await login("second@example.test");
  const firstKey = await upload(first);
  const secondKey = await upload(second);
  const firstData = await store(first, firstKey, "First private photo");
  const secondData = await store(second, secondKey, "Second private photo");
  const rows = [
    [original, key, ownerData],
    [first, firstKey, firstData],
    [second, secondKey, secondData],
  ];
  for (const [cookie, photo, data] of rows) {
    const account = await closet(cookie);
    assert.deepEqual(account.data, data);
    const savedPhoto = db.prepare("SELECT * FROM photos WHERE id=?").get(photo);
    assert.equal(savedPhoto.user_id, account.user.id);
    assert.equal(
      savedPhoto.object_key,
      "users/" + account.user.id + "/photos/" + photo,
    );
    for (const [otherCookie, otherPhoto, otherData] of rows) {
      if (cookie === otherCookie) continue;
      const otherId = (await closet(otherCookie)).user.id;
      const get = await api("closet?userId=" + otherId, { cookie });
      assert.deepEqual((await get.json()).data, data);
      assert.equal(
        (await api("image?id=" + otherPhoto + "&userId=" + otherId, { cookie }))
          .status,
        404,
      );
      const saveForeign = await api("closet", {
        method: "PUT",
        cookie,
        json: { revision: account.revision, data: otherData },
      });
      assert.equal(saveForeign.status, 404);
      assert.deepEqual(await closet(cookie), account);
    }
  }
  await api("auth/logout", { cookie: second, json: {} });
  assert.equal((await api("closet", { cookie: second })).status, 401);
  assert.deepEqual((await closet(first)).data, firstData);
  assert.deepEqual((await closet(original)).data, ownerData);
  env.PUBLIC_SIGNUP = "0";
  assert.equal((await api("closet", { cookie: first })).status, 401);
  assert.deepEqual((await closet(original)).data, ownerData);
});
