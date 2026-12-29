export interface Env {
  DB: D1Database;
  BUCKET: R2Bucket;
  ASSETS: Fetcher;
  EMAIL: SendEmail;
  PUBLIC_SIGNUP?: string;
  PUBLIC_EMAIL_DAILY_LIMIT?: string;
  AI?: Ai;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_PORTAL_CONFIGURATION_ID?: string;
  APP_ORIGIN: string;
  MAIL_FROM: string;
  OWNER_EMAIL: string;
}
export type User = { id: string; email: string };
export function response(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow",
      ...headers,
    },
  });
}
export class InputError extends Error {}
export async function body(req: Request, max: number) {
  if (Number(req.headers.get("content-length")) > max || !req.body)
    throw new InputError();
  const reader = req.body.getReader(),
    parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      void reader.cancel();
      throw new InputError();
    }
    parts.push(value);
  }
  const input = new Uint8Array(size);
  let offset = 0;
  for (const chunk of parts) {
    input.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return input;
}
export async function jsonBody(req: Request, max = 1024) {
  if (
    req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  )
    throw new InputError();
  try {
    return JSON.parse(
      new TextDecoder().decode(await body(req, max)),
    ) as unknown;
  } catch {
    throw new InputError();
  }
}
export const notFound = () => response({ error: "Not found" }, 404);
