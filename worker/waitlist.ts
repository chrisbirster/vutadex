import { z } from "zod";
import { jsonBody, response } from "./http.ts";

const withdrawal = z
  .object({ email: z.string().trim().max(254).email().toLowerCase() })
  .strict();
const entry = withdrawal.extend({
  plan: z.enum(["free", "plus"]),
  consent: z.literal(true),
  website: z.string().optional(),
});

// A fixed window keeps the network identifier short-lived. Only the Cloudflare
// address is used, never a caller-supplied forwarding chain.
const windowSeconds = 600;
async function throttle(db: D1Database, request: Request, path: string) {
  const now = Math.floor(Date.now() / 1000);
  const reset = now - (now % windowSeconds) + windowSeconds;
  const ip = request.headers.get("CF-Connecting-IP") || "local";
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${path}:${reset}:${ip}`),
  );
  const [, counter] = await db.batch([
    db.prepare("DELETE FROM waitlist_limits WHERE reset_at <= ?").bind(now),
    db.prepare(
      `INSERT INTO waitlist_limits(scope,reset_at,attempts) VALUES(?,?,1)
       ON CONFLICT(scope) DO UPDATE SET attempts=attempts+1 WHERE attempts<5
       RETURNING attempts`,
    ).bind(new Uint8Array(digest), reset),
  ]);
  return counter.results.length ? 0 : reset - now;
}

export async function waitlist(path: string, req: Request, db: D1Database) {
  const body = await jsonBody(req);
  let statement: D1PreparedStatement;
  if (path === "/api/waitlist/remove") {
    const result = withdrawal.safeParse(body);
    if (!result.success) return response({ error: "Check your email." }, 400);
    statement = db
      .prepare("DELETE FROM waitlist WHERE email=?")
      .bind(result.data.email);
  } else {
    const result = entry.safeParse(body);
    if (!result.success)
      return response({ error: "Check your email, plan and consent." }, 400);
    const { email, plan, website } = result.data;
    if (website) return response({ ok: true });
    // Repeats preserve the first choice. Neither path discloses membership.
    statement = db
      .prepare(
        "INSERT INTO waitlist(email,plan) VALUES(?,?) ON CONFLICT(email) DO NOTHING",
      )
      .bind(email, plan);
  }
  const retry = await throttle(db, req, path);
  if (retry)
    return response({ error: "Please wait and retry." }, 429, {
      "Retry-After": String(retry),
    });

  await statement.run();
  return response({ ok: true });
}
