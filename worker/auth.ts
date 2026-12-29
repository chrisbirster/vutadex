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
const ownerOf = (env: Env) => env.OWNER_EMAIL.trim().toLowerCase();
const open = (env: Env) => env.PUBLIC_SIGNUP === "1";

export async function session(req: Request, env: Env): Promise<User | null> {
  const token = tokenFrom(req);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  return env.DB.prepare(
    `SELECT u.id,u.email FROM sessions s
       JOIN users u ON u.id=s.user_id JOIN wardrobes w ON w.user_id=u.id
      WHERE s.token_hash=? AND s.expires_at>? AND (u.email=? OR ?=1)`,
  )
    .bind(await hash(token), now(), ownerOf(env), Number(open(env)))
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
       ON CONFLICT(scope) DO UPDATE SET
         attempts=CASE WHEN reset_at<=? THEN 1 ELSE attempts+1 END,
         reset_at=CASE WHEN reset_at<=? THEN excluded.reset_at ELSE reset_at END
       WHERE reset_at<=? OR attempts<? RETURNING attempts`,
    )
    .bind(key, at + seconds, at, at, at, max)
    .first<{ attempts: number }>();
  return !!row && row.attempts <= max;
}
function clean(db: D1Database) {
  const t = now();
  return db.batch([
    db.prepare("DELETE FROM magic_links WHERE expires_at<=?").bind(t),
    db.prepare("DELETE FROM signup_links WHERE expires_at<=?").bind(t),
    db.prepare("DELETE FROM sessions WHERE expires_at<=?").bind(t),
    db.prepare("DELETE FROM mail_limits WHERE reset_at<=?").bind(t),
  ]);
}

async function reservePublicMail(env: Env) {
  const daily = Number(env.PUBLIC_EMAIL_DAILY_LIMIT ?? "500");
  return (
    Number.isSafeInteger(daily) &&
    daily > 0 &&
    (await limit(env.DB, "public:hour", 3600, 100)) &&
    (await limit(env.DB, "public:day", 86400, daily))
  );
}

async function send(env: Env, email: string) {
  const owner = ownerOf(env) === email;
  if (!owner && !open(env)) return;
  const db = env.DB;
  const user = await db
    .prepare(
      `SELECT u.id,w.user_id FROM users u
       LEFT JOIN wardrobes w ON w.user_id=u.id WHERE u.email=?`,
    )
    .bind(email)
    .first<{ id: string; user_id: string | null }>();
  // The imported owner can only sign in to their pre-provisioned closet.
  // Never attach an empty closet to a partial import.
  if ((owner && !user) || (user && !user.user_id)) return;
  // Keep one limit per mailbox across the transition from signup to login.
  const recipient = owner && user ? user.id : await hash(email);
  if (
    !(await limit(db, "send:" + recipient, 60, 1)) ||
    !(await limit(db, "hour:" + recipient, 3600, 6)) ||
    (!owner && !(await reservePublicMail(env)))
  )
    return;
  const token = random(),
    digest = await hash(token);
  const link = user
    ? db.prepare(
        "INSERT INTO magic_links(token_hash,user_id,expires_at) VALUES(?,?,?)",
      )
    : db.prepare(
        "INSERT INTO signup_links(token_hash,email,expires_at) VALUES(?,?,?)",
      );
  await link.bind(digest, user?.id ?? email, now() + 600).run();
  try {
    const url = env.APP_ORIGIN + "/login#token=" + token;
    await env.EMAIL.send({
      to: email,
      from: env.MAIL_FROM,
      subject: "Sign in to your Vutadex closet",
      text:
        "Open this link and confirm your email address to access your private closet. If this is your first visit, confirmation creates a free account.\n\n" +
        url +
        "\n\nThis link works once and expires in 10 minutes. Do not forward it. If you did not request it, ignore this email.",
    });
  } catch (err) {
    await db
      .prepare(
        user
          ? "DELETE FROM magic_links WHERE token_hash=?"
          : "DELETE FROM signup_links WHERE token_hash=?",
      )
      .bind(digest)
      .run();
    throw err;
  }
}

// The browser may show the address before the user accepts a link. A preview
// neither consumes the link nor grants a session. Never trust a client-supplied
// email, identity or plan when redeeming a link.
async function destination(env: Env, digest: string) {
  const at = now(),
    owner = ownerOf(env),
    publicAccess = Number(open(env));
  return env.DB.prepare(
    `SELECT u.email FROM magic_links l JOIN users u ON u.id=l.user_id
       JOIN wardrobes w ON w.user_id=u.id
       WHERE l.token_hash=? AND l.expires_at>? AND (u.email=? OR ?=1)
     UNION ALL
     SELECT l.email FROM signup_links l
       WHERE l.token_hash=? AND l.expires_at>? AND l.email<>? AND ?=1
         AND NOT EXISTS(SELECT 1 FROM users WHERE email=l.email)`,
  )
    .bind(digest, at, owner, publicAccess, digest, at, owner, publicAccess)
    .first<{ email: string }>();
}

// D1 executes the batch as a single transaction. A signup can only grant a
// session for the new random ID inserted by this very redemption. If a second
// link wins first, no row is overwritten, and no second session is issued.
async function redeem(env: Env, digest: string, secretHash: string) {
  const db = env.DB,
    at = now(),
    owner = ownerOf(env),
    publicAccess = Number(open(env)),
    id = crypto.randomUUID();
  const [, , session] = await db.batch([
    db
      .prepare(
        `INSERT INTO users(id,email)
       SELECT ?,email FROM signup_links
       WHERE token_hash=? AND expires_at>? AND email<>? AND ?=1
       ON CONFLICT(email) DO NOTHING`,
      )
      .bind(id, digest, at, owner, publicAccess),
    db
      .prepare(
        `INSERT INTO wardrobes(user_id,data)
       SELECT id,'{"items":[],"outfits":[],"trips":[],"split":true}'
       FROM users WHERE id=?`,
      )
      .bind(id),
    db
      .prepare(
        `INSERT INTO sessions(token_hash,user_id,expires_at)
       SELECT ?,u.id,? FROM magic_links l JOIN users u ON u.id=l.user_id
         JOIN wardrobes w ON w.user_id=u.id
         WHERE l.token_hash=? AND l.expires_at>? AND (u.email=? OR ?=1)
       UNION ALL
       SELECT ?,u.id,? FROM signup_links l JOIN users u ON u.email=l.email
         WHERE u.id=? AND l.token_hash=? AND l.expires_at>? AND l.email<>? AND ?=1
       RETURNING user_id`,
      )
      .bind(
        secretHash,
        at + TTL,
        digest,
        at,
        owner,
        publicAccess,
        secretHash,
        at + TTL,
        id,
        digest,
        at,
        owner,
        publicAccess,
      ),
    db.prepare("DELETE FROM magic_links WHERE token_hash=?").bind(digest),
    // Other unconfirmed links for this newly activated email are obsolete.
    db
      .prepare(
        "DELETE FROM signup_links WHERE token_hash=? OR email=(SELECT email FROM users WHERE id=?)",
      )
      .bind(digest, id),
  ]);
  return session.results.length === 1;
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
      .strict()
      .safeParse(data);
    if (!email.success)
      return response({ error: "Enter an email address." }, 400);
    const scope =
      "requests:" +
      (await hash(req.headers.get("CF-Connecting-IP") || "local"));
    if (!(await limit(env.DB, scope, 600, 12)))
      return response({ error: "Please wait and retry." }, 429);
    // Return the same response for signup, login and delivery throttling.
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
  if (path === "/api/auth/confirm" || path === "/api/auth/preview") {
    const parsed = z
      .object({ token: z.string().regex(/^[0-9a-f]{64}$/) })
      .strict()
      .safeParse(data);
    const invalid = () =>
      response({ error: "This sign-in link is invalid or has expired." }, 400);
    if (!parsed.success) return invalid();
    const digest = await hash(parsed.data.token);
    const target = await destination(env, digest);
    if (!target) return invalid();
    if (path === "/api/auth/preview") return response(target);
    const secret = random();
    if (!(await redeem(env, digest, await hash(secret)))) return invalid();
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
