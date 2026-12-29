// Local developer harness only. Neither SST nor the production Worker imports this file.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import assert from "node:assert/strict";
import { getPlatformProxy } from "wrangler";
import { checkAssets } from "../infra/helpers.mjs";
import app from "../worker/index.ts";

const host = "localhost:8787";
const origin = "http://" + host;
const owner = "owner@example.test";
const publicDir = "frontend/dist";
checkAssets(publicDir, owner);
const proxy = await getPlatformProxy({
  configPath: "wrangler.dev.jsonc",
  persist: { path: ".wrangler/state/v3" },
});
const { DB, BUCKET } = proxy.env;
assert.equal(proxy.env.APP_ORIGIN, origin);
assert.equal(proxy.env.OWNER_EMAIL, owner);
assert.equal(
  (
    await DB.prepare(
      "SELECT email FROM users WHERE email='owner@example.test'",
    ).first()
  )?.email,
  owner,
  "Run npm run init:local first.",
);
const types = {
  webp: "image/webp",
  html: "text/html",
  js: "text/javascript",
  svg: "image/svg+xml",
  css: "text/css",
  woff: "font/woff",
  woff2: "font/woff2",
};
const env = {
  DB,
  BUCKET,
  APP_ORIGIN: origin,
  OWNER_EMAIL: owner,
  PUBLIC_SIGNUP: "1",
  MAIL_FROM: "closet@example.test",
  EMAIL: {
    async send(msg) {
      assert(msg.to.endsWith("@example.test"));
      const link = msg.text
        .split("\n")
        .find((line) => line.startsWith(origin + "/login#token="));
      assert(link);
      console.log(
        "\nLocal test inbox • private link for this machine only\n" +
          link +
          "\n",
      );
    },
  },
  ASSETS: {
    async fetch(req) {
      const path = new URL(req.url).pathname;
      const name = path === "/" ? "index.html" : path.slice(1);
      if (
        name !== "assets/vutadex-samples.webp" &&
        !/^(index\.html|favicon\.svg|assets\/[\w.\-]+\.(js|css|woff2?))$/.test(
          name,
        )
      )
        return new Response(null, { status: 404 });
      try {
        const bytes = await readFile(publicDir + "/" + name);
        return new Response(req.method === "HEAD" ? null : bytes, {
          headers: { "Content-Type": types[name.split(".").pop()] },
        });
      } catch {
        return new Response(null, { status: 404 });
      }
    },
  },
};
const pending = new Set();
const ctx = {
  waitUntil(p) {
    pending.add(p);
    p.finally(() => pending.delete(p));
  },
};
const server = createServer(async (req, res) => {
  try {
    if (
      req.headers.host !== host ||
      !req.url.startsWith("/") ||
      req.url.startsWith("//")
    ) {
      res.writeHead(403).end();
      return;
    }
    const method = req.method;
    const body = ["GET", "HEAD"].includes(method)
      ? undefined
      : Readable.toWeb(req);
    const request = new Request(origin + req.url, {
      method,
      headers: req.headers,
      body,
      duplex: "half",
    });
    const response = await app.fetch(request, env, ctx);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});
server.listen(8787, "127.0.0.1", () =>
  console.log(
    "Open " +
      origin +
      " and request a link for " +
      owner +
      ". Look for the test link here.",
  ),
);
for (const sig of ["SIGINT", "SIGTERM"])
  process.once(sig, () =>
    server.close(async () => {
      await Promise.allSettled([...pending]);
      await proxy.dispose();
    }),
  );
