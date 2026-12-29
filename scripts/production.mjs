// Trusted deployment terminal only. No credentials or private photos reach the browser build.
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { readConfig } from "../infra/helpers.mjs";
import assert from "node:assert/strict";

const appOrigin = process.env.APP_ORIGIN?.trim() || "https://vutadex.com";
const stage = "production";

async function smokeTest() {
  const get = (path) =>
    fetch(appOrigin + path, {
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
      headers: { "Cache-Control": "no-cache" },
    });
  for (let attempt = 1; attempt <= 8; attempt++) {
    try {
      const home = await get("/login");
      assert.equal(home.status, 200);
      const html = await home.text();
      const script = html.match(/src="(\/assets\/[\w.-]+\.js)"/)?.[1];
      assert(script && html.includes("Vutadex"));
      const js = await get(script);
      assert.equal(js.status, 200);
      assert((await js.text()).includes("auth/confirm"));
      for (const path of [
        "/api/closet",
        "/api/image?id=00000000-0000-4000-8000-000000000000",
      ]) {
        const resp = await get(path);
        assert.equal(resp.status, 401);
        assert.match(resp.headers.get("cache-control") || "", /no-store/);
      }
      return;
    } catch {
      if (attempt === 8)
        throw Error(
          "Could not verify the live sign-in page and anonymous access restrictions. Check routing and TLS before importing photos.",
        );
      await sleep(4500);
    }
  }
}
async function run() {
  if (
    !["https://vutadex.com", "https://closet.vutadex.com"].includes(appOrigin)
  ) {
    throw Error("Use the approved Vutadex origin only.");
  }
  const env = {
    ...process.env,
    APP_ORIGIN: appOrigin,
    MAIL_FROM: process.env.MAIL_FROM || "no-reply@mail.vutadex.com",
    VITE_SITE_PREVIEW: "0",
  };
  const keys = [
    "CLOUDFLARE_DEFAULT_ACCOUNT_ID",
    "CLOUDFLARE_API_TOKEN",
    "OWNER_EMAIL",
  ].filter((k) => !env[k]?.trim());
  if (keys.length)
    throw Error(
      "Missing private deployment settings — " +
        keys.join(", ") +
        ". No deployment attempted.",
    );
  const { owner } = readConfig(env);
  const seed = JSON.parse(readFileSync("private/manifest.json", "utf8"));
  if (createHash("sha256").update(owner).digest("hex") !== seed.fingerprint)
    throw Error("The configured owner does not match this export.");
  assert.equal(seed.photos.length, 144);
  for (const p of seed.photos) {
    assert(p.userId === seed.userId && /^[a-f0-9-]{36}$/.test(p.id));
    assert(statSync("private/photos/" + p.id + ".webp").isFile());
  }
  const publicEnv = { ...env };
  for (const key of Object.keys(publicEnv)) {
    if (
      /^(CLOUDFLARE_|STRIPE_|CF_|VITE_|OWNER_EMAIL$|MAIL_FROM$|APP_ORIGIN$|SST_SECRET_)/.test(
        key,
      )
    )
      delete publicEnv[key];
  }
  publicEnv.VITE_SITE_PREVIEW = "0";
  const launch = (name, args, variables = env) =>
    execFileSync(name, args, { env: variables, stdio: "inherit" });
  launch("npm", ["test"], publicEnv);
  launch("npm", ["run", "build"], publicEnv);
  launch("npm", ["--prefix", "frontend", "test"], publicEnv);
  const sst = (...args) =>
    launch(process.execPath, ["node_modules/sst/bin/sst.mjs", ...args]);
  sst("install");
  sst("deploy", "--stage", stage);
  await smokeTest();
  launch(process.execPath, ["scripts/import.mjs", "--remote"]);
  console.log(
    "Verified the sign-in page and private API responses. Open " +
      appOrigin +
      " and request a sign-in link to verify live email delivery.",
  );
}
run().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
