// Trusted, command-line-only first import. No Worker endpoint accepts a manifest.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { readConfig } from "../infra/helpers.mjs";
import { validateCurrentCatalog } from "./catalog-check.mjs";
const load = (p) => JSON.parse(readFileSync(p, "utf8"));
const mode = process.argv[2];
if (!["--local", "--remote"].includes(mode))
  throw Error("Choose --local or --remote");
const { userId, photos, data, fingerprint } = load("private/manifest.json");
const uid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
assert(uid.test(userId) && photos.length === 144 && data.items.length === 144);
assert.equal(new Set(photos.map((p) => p.id)).size, 144);
assert.equal(new Set(data.items.map((p) => p.photo)).size, 144);
for (const p of photos) {
  assert(p.userId === userId && uid.test(p.id) && p.mime === "image/webp");
  assert.equal(p.objectKey, "users/" + userId + "/photos/" + p.id);
  assert(data.items.some((i) => i.photo === p.id));
}
let q, put, get, dispose, owner;
if (mode === "--local") {
  const { getPlatformProxy } = await import("wrangler");
  const platform = await getPlatformProxy({
    configPath: "wrangler.dev.jsonc",
    persist: { path: ".wrangler/state/v3" },
  });
  const { DB, BUCKET } = platform.env;
  dispose = platform.dispose;
  owner = platform.env.OWNER_EMAIL;
  assert.equal(
    owner,
    "owner@example.test",
    "Use the reserved local test identity only.",
  );
  q = async (sql, ...args) =>
    (
      await (
        args.length ? DB.prepare(sql).bind(...args) : DB.prepare(sql)
      ).all()
    ).results;
  put = (key, b) =>
    BUCKET.put(key, b, { httpMetadata: { contentType: "image/webp" } });
  get = async (key) => Buffer.from(await (await BUCKET.get(key)).arrayBuffer());
} else {
  const out = load(".sst/outputs.json");
  const conf = readConfig(process.env);
  owner = conf.owner;
  assert.equal(
    createHash("sha256").update(owner).digest("hex"),
    fingerprint,
    "Owner does not match the private export. No import performed.",
  );
  assert.equal(out.accountId, conf.accountId);
  assert.equal(out.url, conf.origin);
  assert.equal(
    out.stage,
    "production",
    "Use the production deployment outputs for the private catalog.",
  );
  assert(
    /^[0-9a-f-]{36}$/.test(out.databaseId) &&
      /^[a-z0-9-]+$/.test(out.bucketName),
  );
  const api = async (path, opt = {}) => {
    const r = await fetch(
      "https://api.cloudflare.com/client/v4/accounts/" + conf.accountId + path,
      {
        ...opt,
        redirect: "error",
        headers: {
          ...opt.headers,
          Authorization: "Bearer " + process.env.CLOUDFLARE_API_TOKEN,
        },
      },
    );
    if (!r.ok) throw Error("Cloudflare API returned " + r.status);
    return r;
  };
  const json = async (path, opt) => {
    const v = await (await api(path, opt)).json();
    if (!v.success) throw Error("Cloudflare API did not acknowledge request");
    return v.result;
  };
  const b = "/r2/buckets/" + out.bucketName;
  const domain = await json(b + "/domains/managed");
  const custom = await json(b + "/domains/custom");
  assert(
    domain.enabled === false &&
      Array.isArray(custom.domains) &&
      custom.domains.length === 0,
    "Refusing import to a bucket with public access or unknown exposure",
  );
  q = async (sql, ...params) => {
    const values = await json("/d1/database/" + out.databaseId + "/query", {
      method: "POST",
      body: JSON.stringify({ sql, params }),
      headers: { "Content-Type": "application/json" },
    });
    if (!values[0]?.success) throw Error("D1 statement failed");
    return values[0].results;
  };
  const object = (k) =>
    b + "/objects/" + k.split("/").map(encodeURIComponent).join("/");
  put = (key, body) =>
    api(object(key), {
      method: "PUT",
      body,
      headers: { "Content-Type": "application/octet-stream" },
    });
  get = async (key) =>
    Buffer.from(await (await api(object(key))).arrayBuffer());
}
try {
  const users = await q(
    "SELECT id,email FROM users WHERE id=? OR email=?",
    userId,
    owner,
  );
  assert(
    users.length === 0 ||
      (users.length === 1 &&
        users[0].id === userId &&
        users[0].email === owner),
    "This database belongs to a different owner.",
  );
  const current = await q(
    "SELECT revision,data FROM wardrobes WHERE user_id=?",
    userId,
  );
  if (!users.length) {
    const any = await q("SELECT 1 AS populated FROM users LIMIT 1");
    assert(
      !any.length,
      "Owner is missing in a populated database. Import refused.",
    );
  }
  const existing = await q(
    "SELECT id,user_id,object_key FROM photos WHERE user_id=?",
    userId,
  );
  const index = new Map(existing.map((p) => [p.id, p]));
  for (const p of photos) {
    const prev = index.get(p.id);
    if (prev)
      assert(prev.user_id === userId && prev.object_key === p.objectKey);
  }
  if (current.length) {
    validateCurrentCatalog(current[0], existing, userId);
    console.log(
      "Existing closet verified. Preserved all additions, edits and deletions.",
    );
  } else {
    if (!users.length)
      await q("INSERT INTO users (id,email) VALUES (?,?)", userId, owner);
    for (let n = 0; n < photos.length; n += 4) {
      await Promise.all(
        photos.slice(n, n + 4).map(async (p) => {
          const bytes = readFileSync("private/photos/" + p.id + ".webp");
          assert(bytes.subarray(8, 12).toString() === "WEBP");
          if (!index.has(p.id)) await put(p.objectKey, bytes);
          assert(
            bytes.equals(await get(p.objectKey)),
            "Image verification failed",
          );
        }),
      );
    }
    await q(
      `INSERT OR IGNORE INTO photos (id,user_id,object_key,mime)
   SELECT json_extract(value,'$.id'),?,json_extract(value,'$.objectKey'),'image/webp' FROM json_each(?)`,
      userId,
      JSON.stringify(photos),
    );
    const rows = await q(
      "SELECT id,user_id,object_key FROM photos WHERE user_id=?",
      userId,
    );
    assert(
      photos.every((p) =>
        rows.some(
          (r) =>
            r.id === p.id &&
            r.user_id === userId &&
            r.object_key === p.objectKey,
        ),
      ),
    );
    await q(
      "INSERT INTO wardrobes (user_id,revision,data) VALUES (?,1,?)",
      userId,
      JSON.stringify(data),
    );
    console.log(
      "Verified 144 private R2 objects and 144 owner-scoped photo rows. Imported 143 wardrobe items.",
    );
  }
} finally {
  if (dispose) await dispose();
}
