import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";
import worker from "../worker/index.ts";

const migrations = new URL("../migrations/", import.meta.url);
const migration = readdirSync(migrations)
  .filter((name) => name.endsWith(".sql"))
  .sort()
  .map((name) => readFileSync(new URL(name, migrations), "utf8"))
  .join("\n");
export const owner = "owner@example.test";
export const other = "other@example.test";
export const origin = "https://closet.example.test";
// A valid single white pixel, with no EXIF or personal information.
export const jpeg = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==",
  "base64",
);

// Execute the Worker's unmodified SQL against the actual schema. Like D1,
// each batch commits together, even when it contains RETURNING statements.
function d1(sqlite) {
  function statement(query, args = []) {
    const execute = () => {
      const results = sqlite
        .prepare(query)
        .all(...args)
        .map((row) => ({ ...row }));
      const meta = sqlite
        .prepare(
          "SELECT changes() AS changes, last_insert_rowid() AS last_row_id",
        )
        .get();
      return { success: true, results, meta };
    };
    return {
      bind: (...values) => statement(query, values),
      async first(column) {
        const [row] = execute().results;
        if (!row) return null;
        return column === undefined ? row : row[column];
      },
      async all() {
        return execute();
      },
      async run() {
        return execute();
      },
      execute,
    };
  }
  return {
    prepare: statement,
    async batch(queries) {
      sqlite.exec("BEGIN");
      try {
        const results = queries.map((q) => q.execute());
        sqlite.exec("COMMIT");
        return results;
      } catch (err) {
        sqlite.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

function memoryBucket() {
  const files = new Map();
  return {
    async put(key, body, { httpMetadata = {} } = {}) {
      const bytes = await new Response(body).arrayBuffer();
      const file = { key, size: bytes.byteLength, httpMetadata, bytes };
      files.set(key, file);
      return file;
    },
    async get(key) {
      const file = files.get(key);
      if (!file) return null;
      return {
        ...file,
        body: new Response(file.bytes).body,
        async arrayBuffer() {
          return file.bytes.slice(0);
        },
        writeHttpMetadata(headers) {
          if (file.httpMetadata.contentType)
            headers.set("Content-Type", file.httpMetadata.contentType);
        },
      };
    },
    async delete(key) {
      for (const id of Array.isArray(key) ? key : [key]) files.delete(id);
    },
  };
}

export function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(migration);
  for (const email of [owner, other]) {
    const id = crypto.randomUUID();
    db.prepare("INSERT INTO users (id, email) VALUES (?, ?)").run(id, email);
    const empty = { items: [], outfits: [], trips: [], split: false };
    db.prepare("INSERT INTO wardrobes (user_id, data) VALUES (?, ?)").run(
      id,
      JSON.stringify(empty),
    );
  }
  const mail = [];
  const env = {
    DB: d1(db),
    BUCKET: memoryBucket(),
    EMAIL: {
      async send(msg) {
        mail.push(msg);
      },
    },
    ASSETS: {
      async fetch() {
        return new Response("Test frontend");
      },
    },
    APP_ORIGIN: origin,
    OWNER_EMAIL: owner,
    MAIL_FROM: "login@example.test",
  };

  async function api(
    path,
    {
      cookie,
      json,
      body,
      method = json === undefined && !body ? "GET" : "POST",
      from = origin,
      headers = {},
    } = {},
  ) {
    const h = new Headers({ "CF-Connecting-IP": "192.0.2.15", ...headers });
    if (cookie) h.set("Cookie", cookie);
    if (method !== "GET" && from !== null) h.set("Origin", from);
    if (cookie && method !== "GET" && !h.has("X-Vutadex-User")) {
      // Simulate the real client's identity guard. A stale-tab test can supply
      // its own header to represent a cookie replaced in another tab.
      const token = cookie.match(
        /(?:^|;\s*)__Host-vutadex=([0-9a-f]{64})/,
      )?.[1];
      if (token) {
        const session = db
          .prepare("SELECT user_id FROM sessions WHERE token_hash=?")
          .get(createHash("sha256").update(token).digest("hex"));
        if (session) h.set("X-Vutadex-User", session.user_id);
      }
    }
    if (json !== undefined) {
      h.set("Content-Type", "application/json");
      body = JSON.stringify(json);
    }
    const req = new Request(origin + "/api/" + path, {
      method,
      headers: h,
      body,
    });
    const pending = [];
    const res = await worker.fetch(req, env, {
      waitUntil(task) {
        pending.push(task);
      },
    });
    await Promise.all(pending);
    return res;
  }

  async function requestToken(email = owner) {
    const before = mail.length;
    const res = await api("auth/request", { json: { email } });
    assert.equal(res.status, 200);
    assert.equal(mail.length, before + 1);
    const msg = mail.at(-1);
    assert.equal(msg.to, email.trim().toLowerCase());
    const url = new URL(
      msg.text.match(/https:\/\/[^\s<>]+\/login#token=[a-zA-Z0-9._~-]+/)?.[0],
    );
    assert.equal(url.origin, origin);
    assert.equal(url.search, "");
    const token = new URLSearchParams(url.hash.slice(1)).get("token");
    assert.ok(token);
    assert.ok(!(await res.text()).includes(token));
    return token;
  }

  async function login(email = owner) {
    const token = await requestToken(email);
    const res = await api("auth/confirm", { json: { token } });
    assert.equal(res.status, 200);
    const setCookie = res.headers.get("Set-Cookie");
    assert.match(setCookie, /;\s*HttpOnly\b/i);
    assert.match(setCookie, /;\s*Secure\b/i);
    assert.match(setCookie, /;\s*SameSite=(Strict|Lax)\b/i);
    return setCookie.split(";")[0];
  }

  async function closet(cookie) {
    const res = await api("closet", { cookie });
    assert.equal(res.status, 200);
    return res.json();
  }

  async function upload(cookie) {
    const res = await api("image", {
      cookie,
      body: jpeg,
      headers: { "Content-Type": "image/jpeg", "x-closet": "photo" },
    });
    assert.ok(res.ok, "image upload status " + res.status);
    const { key } = await res.json();
    assert.match(key, /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i);
    return key;
  }
  return { db, env, mail, api, requestToken, login, closet, upload };
}
