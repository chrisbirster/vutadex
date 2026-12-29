import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, jpeg, other, owner } from "./helpers.mjs";

function wardrobe(count, photo) {
  // Multiple pieces may legitimately share one picture, so limits must
  // count items even when all the rows use the same photo.
  const items = Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    name: "Shirt " + (i + 1),
    category: "Shirts",
    color: "Blue",
    tags: [],
    seasons: [],
    location: "",
    status: "active",
    favorite: false,
    wears: [],
    notes: "",
    since: "2026-01-01",
    photo,
  }));
  return { items, outfits: [], trips: [], split: true };
}

async function setup(t) {
  const f = fixture(t);
  f.env.PUBLIC_SIGNUP = "1";
  async function account(email) {
    const cookie = await f.login(email);
    const { user } = await f.closet(cookie);
    return {
      id: user.id,
      get: () => f.closet(cookie),
      put: (revision, data) =>
        f.api("closet", { cookie, method: "PUT", json: { revision, data } }),
      upload: () => f.upload(cookie),
      tryUpload: () =>
        f.api("image", {
          cookie,
          body: jpeg,
          headers: { "Content-Type": "image/jpeg", "X-Closet": "photo" },
        }),
      photo: (id) => f.api("image?id=" + id, { cookie }),
      object: (id) => f.env.BUCKET.get("users/" + user.id + "/photos/" + id),
      count: () =>
        f.db
          .prepare("SELECT count(*) AS n FROM photos WHERE user_id=?")
          .get(user.id).n,
    };
  }
  const age = (photo) =>
    f.db
      .prepare("UPDATE photos SET created_at=unixepoch()-90000 WHERE id=?")
      .run(photo);
  return { ...f, account, age };
}

test("Free has 100 items and the owner has 1,000, including pieces sharing photos", async (t) => {
  const { account } = await setup(t);
  for (const [email, limit] of [
    [other, 100],
    [owner, 1000],
  ]) {
    const user = await account(email);
    const photo = await user.upload();
    const full = wardrobe(limit, photo);
    assert.equal((await user.put(1, full)).status, 200);
    const tooMany = wardrobe(limit + 1, photo);
    const rejected = await user.put(2, tooMany);
    assert.equal(rejected.status, 402);
    assert.match((await rejected.json()).error, new RegExp(String(limit)));
    const unchanged = await user.get();
    assert.equal(unchanged.revision, 2);
    assert.equal(unchanged.data.items.length, limit);
    const replacement = await user.upload();
    full.items[0].photo = replacement;
    assert.equal((await user.put(2, full)).status, 200);
    assert.equal((await user.photo(replacement)).status, 200);
    assert.equal((await user.photo(photo)).status, 200);
  }
});

test("expired Plus preserves a large closet, allows edits, photo replacement and deletion, and blocks growth", async (t) => {
  const { account, db, env } = await setup(t);
  // A synthetic subscription period, without invoking Stripe.
  env.STRIPE_SECRET_KEY = "sk_test_" + "C".repeat(24);
  env.STRIPE_WEBHOOK_SECRET = "whsec_" + "D".repeat(32);
  const user = await account("former-plus@example.test");
  db.prepare(
    `INSERT INTO billing_accounts(user_id,customer_id,live,paid_until,reset_at)
    VALUES(?,'cus_storage',0,unixepoch()+3600,unixepoch()+60)`,
  ).run(user.id);
  assert.equal((await user.get()).membership.plan, "plus");
  const shared = await user.upload();
  const old = await user.upload();
  const data = wardrobe(145, shared);
  data.items[0].photo = old;
  assert.equal((await user.put(1, data)).status, 200);
  db.prepare(
    "UPDATE billing_accounts SET paid_until=unixepoch()-1 WHERE user_id=?",
  ).run(user.id);
  const expired = await user.get();
  assert.equal(expired.membership.plan, "free");
  assert.deepEqual(expired.data, data);
  assert.equal((await user.put(1, data)).status, 409);
  assert.equal((await user.put(2, wardrobe(146, shared))).status, 402);
  data.items[1].name = "New name";
  data.items[1].tags.push("favorite");
  const replacement = await user.upload();
  data.items[0].photo = replacement;
  assert.equal((await user.put(2, data)).status, 200);
  assert.deepEqual((await user.get()).data, data);
  assert.equal((await user.photo(old)).status, 404);
  assert.equal(await user.object(old), null);
  assert.equal((await user.photo(replacement)).status, 200);
  data.items = data.items.slice(1, 121);
  assert.equal((await user.put(3, data)).status, 200);
  assert.equal((await user.photo(replacement)).status, 404);
  assert.equal((await user.put(4, wardrobe(121, shared))).status, 402);
  assert.equal((await user.put(4, wardrobe(99, shared))).status, 200);
  assert.equal((await user.put(5, wardrobe(100, shared))).status, 200);
  assert.equal((await user.put(6, wardrobe(101, shared))).status, 402);
});

test("concurrent uploads fill only eight pending slots per empty closet and rejected uploads leave no R2 objects", async (t) => {
  const { env, account } = await setup(t);
  const first = await account("photos-one@example.test");
  const second = await account("photos-two@example.test");
  const writes = [];
  const put = env.BUCKET.put;
  env.BUCKET.put = async (key, ...args) => {
    writes.push(key);
    return put(key, ...args);
  };
  const attempts = await Promise.all(
    Array.from({ length: 10 }, () => first.tryUpload()),
  );
  const accepted = attempts.filter((r) => r.ok);
  assert.equal(accepted.length, 8);
  assert.equal(writes.length, 8);
  assert.equal(attempts.filter((r) => r.status === 429).length, 2);
  assert.equal(first.count(), 8);
  const keys = await Promise.all(
    accepted.map(async (r) => (await r.json()).key),
  );
  for (const key of writes) {
    const id = key.split("/").at(-1);
    assert.equal(Boolean(await env.BUCKET.get(key)), keys.includes(id));
  }
  assert.ok(await second.upload());
  assert.equal(second.count(), 1);
  assert.equal((await first.put(1, wardrobe(1, keys[0]))).status, 200);
  const replacement = await first.upload();
  assert.equal((await first.put(2, wardrobe(1, replacement))).status, 200);
  assert.equal((await first.photo(keys[0])).status, 404);
  assert.equal((await first.photo(keys[1])).status, 200);
  assert.equal((await first.photo(replacement)).status, 200);
  assert.equal(first.count(), 8);
});

test("only abandoned photos older than a day in the uploading user's closet are removed", async (t) => {
  const { age, account } = await setup(t);
  const first = await account("storage-one@example.test");
  const second = await account("storage-two@example.test");
  const attached = await first.upload();
  assert.equal((await first.put(1, wardrobe(1, attached))).status, 200);
  const abandoned = await first.upload();
  const pending = await first.upload();
  const foreign = await second.upload();
  for (const key of [attached, abandoned, foreign]) age(key);
  assert.ok(await first.upload());
  assert.equal((await first.photo(abandoned)).status, 404);
  assert.equal(await first.object(abandoned), null);
  for (const key of [attached, pending]) {
    assert.equal((await first.photo(key)).status, 200);
    assert.ok(await first.object(key));
  }
  assert.equal((await second.photo(foreign)).status, 200);
  assert.ok(await second.object(foreign));
  assert.ok(await second.upload());
  assert.equal((await second.photo(foreign)).status, 404);
  assert.equal(await second.object(foreign), null);
  assert.equal((await first.photo(attached)).status, 200);
});

test("a failed abandoned photo deletion is retried only in its original account", async (t) => {
  const { env, db, age, account } = await setup(t);
  const first = await account("retry@example.test");
  const second = await account("separate@example.test");
  const old = await first.upload();
  age(old);
  const remove = env.BUCKET.delete;
  env.BUCKET.delete = async () => {
    throw Error("Simulated R2 outage");
  };
  const recent = await first.upload();
  assert.equal((await first.photo(old)).status, 404);
  assert.ok(await first.object(old));
  const pending = () =>
    db.prepare("SELECT user_id FROM photo_cleanup WHERE id=?").get(old);
  assert.equal(pending().user_id, first.id);
  env.BUCKET.delete = remove;
  await second.get();
  await second.upload();
  assert.equal(pending().user_id, first.id);
  assert.ok(await first.object(old));
  await first.get();
  assert.equal(pending(), undefined);
  assert.equal(await first.object(old), null);
  assert.equal((await first.photo(recent)).status, 200);
});

test("a failed upload releases its D1 slot and any partially written object", async (t) => {
  const { account, env } = await setup(t);
  const user = await account("slot@example.test");
  const put = env.BUCKET.put;
  let key;
  env.BUCKET.put = async (k, ...args) => {
    key = k;
    await put(k, ...args);
    throw Error("Interrupted");
  };
  assert.equal((await user.tryUpload()).status, 503);
  assert.equal(user.count(), 0);
  assert.equal(await env.BUCKET.get(key), null);
});
