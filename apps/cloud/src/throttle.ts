import type { Ctx } from "./context";
import { hmacHex } from "./crypto";
import { Refusal } from "./http";
import { networkOf } from "./network";

/** The caller's network as a keyed hash, never the address itself (the privacy policy's "keyed IP code for limits"). */
export const networkKey = (c: Ctx): Promise<string> => hmacHex(c.env.CODE_HMAC_SECRET, `ip:${networkOf(c.req.headers.get("cf-connecting-ip") ?? "local")}`);

/**
 * A fixed-window counter in one statement (atomic in D1): counts this call and refuses past `limit` with when to try
 * again. Old windows are dropped as new ones open, so the table stays as small as its live keys.
 */
export async function throttle(db: D1Database, key: string, limit: number, windowMs: number, now: number): Promise<void> {
  const row = await db
    .prepare(
      `INSERT INTO throttles (key, window_start, count) VALUES (?1, ?2, 1)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN window_start <= ?3 THEN 1 ELSE count + 1 END,
         window_start = CASE WHEN window_start <= ?3 THEN ?2 ELSE window_start END
       RETURNING count, window_start`,
    )
    .bind(key, now, now - windowMs)
    .first<{ count: number; window_start: number }>();
  if (row && row.window_start === now) await db.prepare("DELETE FROM throttles WHERE window_start <= ?").bind(now - 24 * 60 * 60_000).run();
  if (row && row.count > limit) throw new Refusal("too_many_tries", 429, row.window_start + windowMs);
}
