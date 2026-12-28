import { z } from "zod";
import { type Env, type User, response, jsonBody } from "./http.ts";
const COOKIE = "__Host-vutadex";
const TTL = 14 * 24 * 3600;
const now = () => Math.floor(Date.now() / 1000);
const random = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
const hash = async (s: string) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)),
    ),
    (n) => n.toString(16).padStart(2, "0"),
  ).join("");
const cookie = (value: string, max: number) =>
  COOKIE +
  "=" +
  value +
  "; Max-Age=" +
  max +
  "; Path=/; Secure; HttpOnly; SameSite=Lax";
const tokenFrom = (r: Request) =>
  r.headers
    .get("cookie")
    ?.split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith(COOKIE + "="))
    ?.slice(COOKIE.length + 1);
export async function session(req: Request, env: Env): Promise<User | null> {
  const token = tokenFrom(req);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  return env.DB.prepare(
    "SELECT u.id,u.email FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.email=?",
  )
    .bind(await hash(token), now(), env.OWNER_EMAIL.trim().toLowerCase())
    .first<User>();
}
async function limit(
  db: D1Database,
  key: string,
  seconds: number,
  max: number,
) {
  const at = now();
  const row = await db
    .prepare(
      `INSERT INTO mail_limits(scope,reset_at,attempts) VALUES(?,?,1)
 ON CONFLICT(scope) DO UPDATE SET attempts=CASE WHEN reset_at<=? THEN 1 ELSE attempts+1 END,
 reset_at=CASE WHEN reset_at<=? THEN excluded.reset_at ELSE reset_at END RETURNING attempts`,
    )
    .bind(key, at + seconds, at, at)
    .first<{ attempts: number }>();
  return !!row && row.attempts <= max;
}
function clean(db: D1Database) {
  const t = now();
  return db.batch([
    db.prepare("DELETE FROM magic_links WHERE expires_at<=?").bind(t),
    db.prepare("DELETE FROM sessions WHERE expires_at<=?").bind(t),
    db.prepare("DELETE FROM mail_limits WHERE reset_at<=?").bind(t),
  ]);
}
async function send(env: Env, email: string) {
  const owner = env.OWNER_EMAIL.trim().toLowerCase();
  if (owner !== email) return;
  const db = env.DB;
  const user = await db
    .prepare(
      "SELECT u.id,u.email FROM users u JOIN wardrobes w ON w.user_id=u.id WHERE u.email=?",
    )
    .bind(owner)
    .first<User>();
  if (
    !user ||
    !(await limit(db, "send:" + user.id, 60, 1)) ||
    !(await limit(db, "hour:" + user.id, 3600, 6))
  )
    return;
  const token = random(),
    digest = await hash(token);
  await db
    .prepare(
      "INSERT INTO magic_links(token_hash,user_id,expires_at) VALUES(?,?,?)",
    )
    .bind(digest, user.id, now() + 600)
    .run();
  try {
    const url = env.APP_ORIGIN + "/login#token=" + token;
    await env.EMAIL.send({
      to: owner,
      from: env.MAIL_FROM,
      subject: "Sign in to your Vutadex closet",
      text:
        "Open this link to sign in to your private closet. Confirm in the browser to finish.\n\n" +
        url +
        "\n\nThis link works once and expires in 10 minutes. If you did not request it, ignore this email.",
    });
  } catch (err) {
    await db
      .prepare("DELETE FROM magic_links WHERE token_hash=?")
      .bind(digest)
      .run();
    throw err;
  }
}
export async function auth(
  path: string,
  req: Request,
  env: Env,
  ctx: ExecutionContext,
) {
  const data = await jsonBody(req);
  if (path === "/api/auth/request") {
    const email = z
      .object({ email: z.string().trim().email().max(254) })
      .safeParse(data);
    if (!email.success)
      return response({ error: "Enter an email address." }, 400);
    const scope =
      "requests:" +
      (await hash(req.headers.get("CF-Connecting-IP") || "local"));
    if (!(await limit(env.DB, scope, 600, 12)))
      return response({ error: "Please wait and retry." }, 429);
    // Asynchronous, identical response even if the address is unknown or delivery fails.
    ctx.waitUntil(
      send(env, email.data.email.toLowerCase()).catch(() =>
        console.error("Vutadex email delivery unavailable"),
      ),
    );
    ctx.waitUntil(
      clean(env.DB).catch(() => console.warn("Session cleanup deferred")),
    );
    return response({ ok: true });
  }
  if (path === "/api/auth/confirm") {
    const parsed = z
      .object({ token: z.string().regex(/^[0-9a-f]{64}$/) })
      .safeParse(data);
    const invalid = () =>
      response({ error: "This sign-in link is invalid or has expired." }, 400);
    if (!parsed.success) return invalid();
    const id = await hash(parsed.data.token);
    // A single statement both claims and invalidates a link across concurrent requests.
    const claimed = await env.DB.prepare(
      `DELETE FROM magic_links WHERE token_hash=? AND expires_at>?
   AND user_id IN (SELECT u.id FROM users u JOIN wardrobes w ON w.user_id=u.id WHERE u.email=?) RETURNING user_id`,
    )
      .bind(id, now(), env.OWNER_EMAIL.trim().toLowerCase())
      .first<{ user_id: string }>();
    if (!claimed) return invalid();
    const secret = random();
    await env.DB.prepare(
      "INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)",
    )
      .bind(await hash(secret), claimed.user_id, now() + TTL)
      .run();
    return response({ ok: true }, 200, { "Set-Cookie": cookie(secret, TTL) });
  }
  const token = tokenFrom(req);
  if (token)
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?")
      .bind(await hash(token))
      .run();
  return response({ ok: true }, 200, {
    "Set-Cookie": cookie("", 0),
    "Clear-Site-Data": '"cache", "storage"',
  });
}
