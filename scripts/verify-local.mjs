import assert from "node:assert/strict";
import { getPlatformProxy } from "wrangler";
import worker from "../worker/index.ts";
import { readFileSync } from "node:fs";
const config = await getPlatformProxy({
  configPath: "wrangler.dev.jsonc",
  persist: { path: ".wrangler/state/v3" },
});
const { env } = config;
const msg = [],
  pending = [];
const origin = "http://localhost:8787";
const req = async (path, { cookie, body, method } = {}) => {
  const headers = { "Content-Type": "application/json", Origin: origin };
  if (cookie) headers.Cookie = cookie;
  const request = new Request(origin + "/api/" + path, {
    method: method || (body ? "POST" : "GET"),
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const r = await worker.fetch(
    request,
    {
      ...env,
      EMAIL: {
        async send(x) {
          msg.push(x);
        },
      },
    },
    {
      waitUntil(p) {
        pending.push(p);
      },
    },
  );
  await Promise.all(pending.splice(0));
  return r;
};
try {
  assert.equal(env.OWNER_EMAIL, "owner@example.test");
  const data = JSON.parse(readFileSync("private/manifest.json", "utf8"));
  const stored = await env.DB.prepare(
    "SELECT count(*) AS n FROM photos WHERE user_id=?",
  )
    .bind(data.userId)
    .first();
  assert.equal(stored.n, 144);
  // Only reset the synthetic sender's development throttles. Production has no test endpoint.
  await env.DB.prepare("DELETE FROM mail_limits WHERE scope IN (?,?)")
    .bind("send:" + data.userId, "hour:" + data.userId)
    .run();
  assert.equal((await req("closet")).status, 401);
  await req("auth/request", { body: { email: env.OWNER_EMAIL } });
  assert.equal(msg.length, 1);
  const token = msg[0].text.match(/#token=([0-9a-f]+)/)[1];
  const res = await req("auth/confirm", { body: { token } });
  assert.equal(res.status, 200);
  const cookie = res.headers.get("Set-Cookie").split(";")[0];
  assert.equal((await req("auth/confirm", { body: { token } })).status, 400);
  const closet = await (await req("closet", { cookie })).json();
  assert.equal(closet.user.id, data.userId);
  assert.equal(closet.data.items.length, 144);
  for (const p of data.photos) {
    const url = "image?id=" + p.id;
    assert.equal((await req(url)).status, 401);
    const r = await req(url, { cookie });
    assert.equal(r.status, 200);
    assert(
      Buffer.from(await r.arrayBuffer()).equals(
        readFileSync("private/photos/" + p.id + ".webp"),
      ),
    );
  }
  assert.equal(
    (
      await req("closet", {
        cookie,
        method: "PUT",
        body: { revision: closet.revision, data: closet.data },
      })
    ).status,
    200,
  );
  assert.equal((await req("auth/logout", { cookie, body: {} })).status, 200);
  assert.equal((await req("closet", { cookie })).status, 401);
  console.log(
    "Verified all 144 real images with local D1 and R2, anonymous denial, captured email, sign-in, session, save, replay denial and logout.",
  );
} finally {
  await config.dispose();
}
