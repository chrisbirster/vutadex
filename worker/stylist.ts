import { z } from "zod";
import { suggest } from "../frontend/src/recommend.ts";
import { type Env, type User, jsonBody, response } from "./http.ts";

const input = z
  .object({
    consent: z.literal(true),
    season: z.enum(["Spring", "Summer", "Fall", "Winter"]),
    weather: z.enum(["Warm", "Mild", "Cold"]),
    occasion: z.enum(["Casual", "Smart casual", "Game day"]),
    preference: z.enum([
      "Polished and minimal",
      "Bold contrast",
      "Comfort first",
      "Unexpected pairing",
    ]),
    pin: z.number().int().nonnegative().safe(),
    revision: z.number().int().positive().safe(),
    day: z.string().date(),
  })
  .strict();
type Garment = Parameters<typeof suggest>[0][number];

// The model sees only these generic labels. Even an item name or a custom
// color/tag containing instructions, an email or a URL can't enter the prompt.
const categories = new Set([
  "Shirts",
  "Tees",
  "Polos",
  "Bottoms",
  "Layers",
  "Knitwear",
  "Jerseys",
  "Shoes",
  "Accessories",
]);
const colors = new Set(
  "black white tan brown camel cream gray grey navy blue teal indigo cobalt burgundy olive khaki green red pink yellow orange purple lilac beige denim charcoal silver gold coral maroon rust ivory aqua".split(
    " ",
  ),
);
const tags = new Set([
  "long sleeve",
  "short sleeve",
  "sweater",
  "vest",
  "collared",
  "graphic",
  "denim",
  "dress shirt",
  "tropical",
  "jeans",
  "chinos",
  "formal",
  "basic",
  "striped",
  "plaid",
  "linen",
  "wool",
  "cotton",
  "fleece",
  "leather",
  "cardigan",
  "blazer",
  "jacket",
  "coat",
  "hoodie",
  "sneakers",
  "loafers",
  "boots",
  "casual",
  "office",
  "shorts",
]);
function describe(item: Garment) {
  const color = item.color.trim().toLowerCase();
  const traits = item.tags
    .map((t) => t.trim().toLowerCase())
    .filter((t) => tags.has(t))
    .slice(0, 2);
  return [
    ...(colors.has(color) ? [color] : []),
    ...traits,
    categories.has(item.category) ? item.category : "Accessory",
  ].join(" ");
}

const monthlyLimit = 100;
const dailyLimit = 120;
const perMinute = 3;

// Reserve before inference. The check, window rollovers and all increments
// share one SQLite statement, including the aggregate across all members.
// Failed model attempts also count since they can consume inference capacity.
async function reserve(db: D1Database, uid: string) {
  const now = new Date();
  const day = now.toISOString().slice(0, 10),
    month = day.slice(0, 7);
  const minute = Math.floor(now.getTime() / 60_000);
  const row = await db
    .prepare(
      `
    INSERT INTO stylist_usage(user_id,utc_month,monthly,utc_day,daily,minute,recent)
    SELECT ?,?,1,?,1,?,1
    WHERE (SELECT coalesce(sum(daily),0) FROM stylist_usage WHERE utc_day=?) < ?
    ON CONFLICT(user_id) DO UPDATE SET
      utc_month=excluded.utc_month, monthly=CASE WHEN utc_month=excluded.utc_month THEN monthly+1 ELSE 1 END,
      utc_day=excluded.utc_day, daily=CASE WHEN utc_day=excluded.utc_day THEN daily+1 ELSE 1 END,
      minute=excluded.minute, recent=CASE WHEN minute=excluded.minute THEN recent+1 ELSE 1 END
    WHERE (utc_month<>excluded.utc_month OR monthly<?)
      AND (minute<>excluded.minute OR recent<?)
    RETURNING monthly
  `,
    )
    .bind(uid, month, day, minute, day, dailyLimit, monthlyLimit, perMinute)
    .first<{ monthly: number }>();
  if (row) return { remaining: monthlyLimit - row.monthly };
  const usage = await db
    .prepare(
      "SELECT utc_month,monthly,minute,recent FROM stylist_usage WHERE user_id=?",
    )
    .bind(uid)
    .first<{
      utc_month: string;
      monthly: number;
      minute: number;
      recent: number;
    }>();
  if (usage?.utc_month === month && usage.monthly >= monthlyLimit)
    return {
      error:
        "You’ve used 100 AI requests. Your allowance resets on the first of the month at 00:00 UTC.",
    };
  if (usage?.minute === minute && usage.recent >= perMinute)
    return {
      error:
        "You can request three AI picks per minute. Try again in a minute.",
    };
  return {
    error: "Today’s shared AI allowance is used up. Try again after 00:00 UTC.",
  };
}

const answer = z
  .object({
    look: z.number().int().positive(),
    reason: z
      .string()
      .trim()
      .min(8)
      .max(220)
      .regex(/^[a-zA-Z ,.'’“”"–—-]+$/)
      .refine((text) => !/[a-z]\.[a-z]/i.test(text)),
  })
  .strict();
const unavailable = () =>
  response(
    { error: "The AI stylist couldn’t choose a look. Try again later." },
    503,
  );
const changed = () =>
  response({ error: "Reload your closet to get a current suggestion." }, 409);

// Called only after the router verifies the session and Plus entitlement.
export async function stylist(req: Request, env: Env, user: User) {
  if (!env.AI) return unavailable();
  const parsed = input.safeParse(await jsonBody(req));
  if (!parsed.success)
    return response(
      { error: "Check your styling preferences and consent." },
      400,
    );
  const { day, season, weather, occasion, pin, preference, revision } =
    parsed.data;
  const row = await env.DB.prepare(
    "SELECT data, revision FROM wardrobes WHERE user_id=?",
  )
    .bind(user.id)
    .first<{ data: string; revision: number }>();
  if (!row || row.revision !== revision) return changed();
  const { items, split } = JSON.parse(row.data) as {
    items: Garment[];
    split: boolean;
  };
  // Match the client’s front/back pairing and day. This date influences only
  // the order of outfits. Server UTC alone governs request limits.
  const paired = !split && items.some((i) => i.id === 75);
  const available = items
    .filter(
      (i) =>
        !(paired && i.id === 76) &&
        i.status === "active" &&
        (!i.seasons.length || i.seasons.includes(season)),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  const byId = new Map(available.map((i) => [i.id, i]));
  const recentSince = new Date(Date.parse(day) - 6 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const looks = suggest(
    available,
    season,
    weather,
    occasion,
    8,
    Number(day.replaceAll("-", "")),
    { pin, recentSince },
  ).filter(
    (ids) => (!pin || ids.includes(pin)) && ids.every((id) => byId.has(id)),
  );
  if (!looks.length)
    return response(
      { error: "Try another starting piece or a different season." },
      422,
    );
  const candidates = looks.map((ids, index) => ({
    look: index + 1,
    pieces: ids.map((id) => describe(byId.get(id)!)),
  }));
  const allowance = await reserve(env.DB, user.id);
  if ("error" in allowance) return response({ error: allowance.error }, 429);
  try {
    const result = await env.AI.run(
      "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      {
        messages: [
          {
            role: "system",
            content:
              "Choose one numbered outfit for the occasion, weather and style preference. Use only pieces in that outfit. Return JSON with its look number and a reason in one short English sentence. Explain how its colors, details or layers work together. No other items, numbers, links or shopping advice.",
          },
          {
            role: "user",
            content: JSON.stringify({
              occasion,
              season,
              weather,
              preference,
              candidates,
            }),
          },
        ],
        max_tokens: 96,
        temperature: 0.3,
        response_format: {
          type: "json_schema",
          json_schema: {
            type: "object",
            properties: {
              look: { type: "integer", enum: candidates.map((c) => c.look) },
              reason: { type: "string" },
            },
            required: ["look", "reason"],
            additionalProperties: false,
          },
        },
      },
      { signal: AbortSignal.timeout(12_000) },
    );
    // JSON mode can return a decoded object or a serialized JSON response.
    const output =
      typeof result === "object" && result && "response" in result
        ? result.response
        : result;
    const selected = answer.safeParse(
      typeof output === "string" ? JSON.parse(output) : output,
    );
    if (!selected.success || selected.data.look > looks.length)
      return unavailable();
    // A garment might have been stored or removed during the model call.
    const current = await env.DB.prepare(
      "SELECT 1 FROM wardrobes WHERE user_id=? AND revision=?",
    )
      .bind(user.id, revision)
      .first();
    if (!current) return changed();
    return response({
      ids: looks[selected.data.look - 1],
      reason: selected.data.reason,
      remaining: allowance.remaining,
    });
  } catch {
    // Never log prompts, answers or provider errors containing private data.
    return unavailable();
  }
}
