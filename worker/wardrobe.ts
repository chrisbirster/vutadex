import { z } from "zod";
import {
  body,
  jsonBody,
  response,
  notFound,
  type User,
  type Env,
} from "./http.ts";
const id = z.number().int().positive().safe(),
  uuid = z.string().uuid(),
  date = z.string().date();
const ids = z.array(id).min(1).max(50);
const piece = z
  .object({
    id,
    name: z.string().trim().min(1).max(120),
    category: z.string().min(1).max(32),
    color: z.string().max(60),
    seasons: z.array(z.enum(["Spring", "Summer", "Fall", "Winter"])).max(4),
    tags: z.array(z.string().max(64)).max(40),
    wears: z
      .array(date)
      .max(5000)
      .transform((ds) => [...new Set(ds)].sort()),
    status: z.enum(["active", "stored", "retired"]),
    favorite: z.boolean(),
    location: z.string().max(120),
    since: date,
    notes: z.string().max(2000),
    photo: uuid,
    original: z
      .string()
      .max(512)
      .regex(/^https:\/\/photos\.google\.com\/album\/[\w-]+\/photo\/[\w-]+$/)
      .optional(),
  })
  .strict();
const look = z.object({ id, name: z.string().min(1).max(100), ids }).strict();
const trip = z
  .object({
    id,
    name: z.string().min(1).max(100),
    start: date,
    weather: z.string(),
    season: z.string(),
    style: z.string(),
    // Deleting the last piece on a day must preserve the dates of later days.
    days: z.array(z.array(id).max(50)).min(1).max(14),
    packed: z.array(id),
  })
  .strict();
const input = z
  .object({
    revision: z.number().int().positive().safe(),
    data: z
      .object({
        items: z.array(piece),
        outfits: z.array(look),
        trips: z.array(trip),
        split: z.boolean(),
      })
      .strict(),
  })
  .strict();
export const storageKey = (uid: string, pid: string) =>
  "users/" + uid + "/photos/" + pid;

type Storage = Pick<Env, "DB" | "BUCKET">;

// Never accept object keys from the client. D1 already revoked access before
// this runs. A failed delete or acknowledgement can be retried idempotently.
async function flushPhotoCleanup(env: Storage, owner: string) {
  try {
    const pending = await env.DB.prepare(
      `
      SELECT c.id FROM photo_cleanup c
      WHERE c.user_id = ?
        AND NOT EXISTS (SELECT 1 FROM photos p WHERE p.id=c.id AND p.user_id=c.user_id)
      LIMIT 1000
    `,
    )
      .bind(owner)
      .all<{ id: string }>();
    if (!pending.results.length) return;
    const removed = pending.results.map(({ id }) => id);
    await env.BUCKET.delete(removed.map((id) => storageKey(owner, id)));
    await env.DB.prepare(
      "DELETE FROM photo_cleanup WHERE user_id=? AND id IN (SELECT value FROM json_each(?))",
    )
      .bind(owner, JSON.stringify(removed))
      .run();
  } catch {
    console.warn(
      "Vutadex will retry private photo cleanup on the next closet access.",
    );
  }
}
type Membership = Awaited<
  ReturnType<typeof import("./billing.ts").plusStatus>
> & { aiEnabled: boolean };
export async function wardrobe(
  req: Request,
  env: Storage,
  user: User,
  membership?: Membership,
) {
  const itemLimit = membership?.plan === "plus" ? 1000 : 100;
  const db = env.DB,
    url = new URL(req.url);
  if (url.pathname === "/api/image") {
    if (req.method === "GET") {
      const id = url.searchParams.get("id");
      if (!uuid.safeParse(id).success) return notFound();
      const row = await db
        .prepare("SELECT object_key,mime FROM photos WHERE id=? AND user_id=?")
        .bind(id, user.id)
        .first<{ object_key: string; mime: string }>();
      if (!row || row.object_key !== storageKey(user.id, id!))
        return notFound();
      const image = await env.BUCKET.get(row.object_key);
      if (!image) return notFound();
      return new Response(image.body, {
        headers: {
          "Content-Type": row.mime,
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "private, no-store",
          "Cross-Origin-Resource-Policy": "same-origin",
          "Content-Security-Policy": "default-src 'none'; sandbox",
        },
      });
    }
    if (req.method === "POST") {
      if (
        req.headers.get("content-type") !== "image/jpeg" ||
        req.headers.get("x-closet") !== "photo"
      )
        return response({ error: "Expected a JPEG photo." }, 415);
      const bytes = await body(req, 4000000);
      if (
        bytes.length < 4 ||
        bytes[0] !== 255 ||
        bytes[1] !== 216 ||
        bytes.at(-2) !== 255 ||
        bytes.at(-1) !== 217
      )
        return response({ error: "Invalid image." }, 400);
      const allowed = await db
        .prepare(
          `
        INSERT INTO mail_limits(scope,reset_at,attempts) VALUES(?,unixepoch()+600,1)
        ON CONFLICT(scope) DO UPDATE SET
          attempts=CASE WHEN reset_at<=unixepoch() THEN 1 ELSE attempts+1 END,
          reset_at=CASE WHEN reset_at<=unixepoch() THEN excluded.reset_at ELSE reset_at END
        WHERE reset_at<=unixepoch() OR attempts<120 RETURNING attempts
      `,
        )
        .bind("upload:" + user.id)
        .first();
      if (!allowed)
        return response(
          { error: "Please wait ten minutes before uploading again." },
          429,
        );
      // Preserve recent unattached uploads for retries. Remove abandoned
      // uploads only if they still have no reference in this user's closet.
      await db
        .prepare(
          `
        DELETE FROM photos WHERE user_id=? AND created_at < unixepoch()-86400
        AND id NOT IN (SELECT json_extract(i.value,'$.photo')
          FROM wardrobes w, json_each(w.data,'$.items') i WHERE w.user_id=?)
      `,
        )
        .bind(user.id, user.id)
        .run();
      await flushPhotoCleanup(env, user.id);
      const id = crypto.randomUUID(),
        key = storageKey(user.id, id);
      // Reserve a pending slot before writing R2. A new ID remains private
      // until the upload succeeds. Distinct photos bound the replacement margin.
      const stored = await db
        .prepare(
          `
        INSERT INTO photos(id,user_id,object_key,mime)
        SELECT ?,?,?,? WHERE (SELECT count(*) FROM photos WHERE user_id=?) <
        (SELECT count(DISTINCT json_extract(i.value,'$.photo'))+8
         FROM wardrobes w,json_each(w.data,'$.items') i WHERE w.user_id=?)
        RETURNING id
      `,
        )
        .bind(id, user.id, key, "image/jpeg", user.id, user.id)
        .first();
      if (!stored)
        return response(
          {
            error:
              "Too many pending photos. Finish saving your items or try again tomorrow.",
          },
          429,
        );
      try {
        await env.BUCKET.put(key, bytes, {
          httpMetadata: {
            contentType: "image/jpeg",
            cacheControl: "private, no-store",
          },
        });
      } catch (err) {
        await db
          .prepare("DELETE FROM photos WHERE user_id=? AND id=?")
          .bind(user.id, id)
          .run();
        await flushPhotoCleanup(env, user.id);
        throw err;
      }
      return response({ key: id });
    }
    return notFound();
  }
  if (url.pathname !== "/api/closet") return notFound();
  if (req.method === "GET") {
    const row = await db
      .prepare(
        "SELECT revision,data, EXISTS(SELECT 1 FROM photo_cleanup WHERE photo_cleanup.user_id=wardrobes.user_id) AS cleanup FROM wardrobes WHERE user_id=?",
      )
      .bind(user.id)
      .first<{ revision: number; data: string; cleanup: number }>();
    if (!row)
      return response(
        { error: "The private closet has not been imported yet." },
        503,
      );
    if (row.cleanup) await flushPhotoCleanup(env, user.id);
    return response({
      user,
      membership,
      revision: row.revision,
      data: JSON.parse(row.data),
    });
  }
  if (req.method !== "PUT") return notFound();
  const checked = input.safeParse(await jsonBody(req, 1700000));
  if (!checked.success)
    return response({ error: "Invalid wardrobe data." }, 400);
  const { data, revision } = checked.data;
  if (data.items.length > itemLimit) {
    // Downgrades retain every piece. Editing, removing and exporting stay available.
    const prior = await db
      .prepare(
        "SELECT json_array_length(data,'$.items') AS n FROM wardrobes WHERE user_id=? AND revision=?",
      )
      .bind(user.id, revision)
      .first<{ n: number }>();
    if (!prior) return response({ error: "Reload to see newer changes." }, 409);
    if (data.items.length > prior.n)
      return response(
        {
          error:
            "Your plan supports up to " +
            itemLimit +
            " closet items. Remove an item or change plans to add more.",
        },
        402,
      );
  }
  const ids = new Set(data.items.map((i) => i.id));
  const refs = [
    ...data.outfits.flatMap((l) => l.ids),
    ...data.trips.flatMap((t) => [...t.packed, ...t.days.flat()]),
  ];
  if (ids.size !== data.items.length || refs.some((id) => !ids.has(id)))
    return response({ error: "Check the item list." }, 400);
  const pics = [...new Set(data.items.map((i) => i.photo))];
  // Check ownership and the supplied revision in the same statement. Photos
  // removed by a competing save cannot be referenced by a stale document.
  const updated = await db
    .prepare(
      `
    UPDATE wardrobes SET revision=revision+1,data=?
     WHERE user_id=? AND revision=?
       AND ?=(SELECT count(*) FROM photos WHERE user_id=?
         AND id IN (SELECT value FROM json_each(?)))
     RETURNING revision
  `,
    )
    .bind(
      JSON.stringify(data),
      user.id,
      revision,
      pics.length,
      user.id,
      JSON.stringify(pics),
    )
    .first<{ revision: number }>();
  if (!updated) {
    const current = await db
      .prepare("SELECT revision FROM wardrobes WHERE user_id=?")
      .bind(user.id)
      .first<{ revision: number }>();
    if (current?.revision === revision) return notFound();
    return response({ error: "Reload to see newer changes." }, 409);
  }
  await flushPhotoCleanup(env, user.id);
  return response({ revision: updated.revision });
}
