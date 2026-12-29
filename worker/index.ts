import { auth, session } from "./auth.ts";
import { type Env, InputError, response, notFound } from "./http.ts";
import { wardrobe } from "./wardrobe.ts";
import { waitlist } from "./waitlist.ts";
const authRoutes = new Set([
  "/api/auth/request",
  "/api/auth/confirm",
  "/api/auth/logout",
]);
async function dispatch(req: Request, env: Env, ctx: ExecutionContext) {
  const url = new URL(req.url),
    path = url.pathname;
  if (
    url.origin !== env.APP_ORIGIN ||
    (!env.APP_ORIGIN.startsWith("https://") && url.hostname !== "localhost")
  )
    return notFound();
  if (path.startsWith("/api/")) {
    if (req.headers.get("sec-fetch-site") === "cross-site")
      return response({ error: "Cross-site request denied." }, 403);
    if (req.method !== "GET" && req.headers.get("origin") !== env.APP_ORIGIN)
      return response({ error: "Invalid request origin." }, 403);
    if (path === "/api/waitlist" || path === "/api/waitlist/remove")
      return req.method === "POST" ? waitlist(path, req, env.DB) : notFound();
    if (authRoutes.has(path))
      return req.method === "POST" ? auth(path, req, env, ctx) : notFound();
    const user = await session(req, env);
    if (!user) return response({ error: "Sign in to view your closet." }, 401);
    return wardrobe(req, env, user);
  }
  if (!["GET", "HEAD"].includes(req.method) || path.startsWith("/catalog/"))
    return notFound();
  const asset = path.startsWith("/assets/") || path === "/favicon.svg";
  if (
    !asset &&
    !["/", "/login", "/closet", "/outfits", "/planner", "/stats"].includes(path)
  )
    return notFound();
  const result = await env.ASSETS.fetch(
    asset ? req : new Request(url.origin + "/", { method: req.method }),
  );
  const r = new Response(result.body, result);
  r.headers.set(
    "Content-Security-Policy",
    "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'",
  );
  r.headers.set("X-Content-Type-Options", "nosniff");
  r.headers.set("Referrer-Policy", "no-referrer");
  const landing =
    env.APP_ORIGIN === "https://vutadex.com" &&
    path === "/" &&
    !url.search &&
    r.ok;
  r.headers.set("X-Robots-Tag", landing ? "index, follow" : "noindex, nofollow");
  if (!asset) r.headers.set("Cache-Control", "no-store");
  return r;
}
export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext) {
    try {
      return await dispatch(req, env, ctx);
    } catch (err) {
      if (err instanceof InputError)
        return response({ error: "Invalid request." }, 400);
      console.error("Vutadex request could not be completed");
      return response({ error: "Service unavailable. Try again." }, 503);
    }
  },
} satisfies ExportedHandler<Env>;
