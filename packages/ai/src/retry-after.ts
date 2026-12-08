/** a wait asked for longer than this is read as this: a day is already more than any reader keeps a hold (plan 362) */
const LONGEST_MS = 86_400_000;

/**
 * Plan 362: how long a provider asked to be left alone, in ms from `now`, from its answer's headers: OpenAI's and
 * Anthropic's `retry-after-ms`, else `Retry-After` as seconds or an HTTP date (RFC 9110). Null when it said nothing usable.
 */
export function retryAfterMs(headers: { get(name: string): string | null } | null | undefined, now: number): number | null {
  if (!headers || typeof headers.get !== "function") return null;
  const ms = headers.get("retry-after-ms")?.trim();
  if (ms && /^\d+(\.\d+)?$/.test(ms)) return bounded(Number(ms));
  const value = headers.get("retry-after")?.trim();
  if (!value) return null;
  if (/^\d+$/.test(value)) return bounded(Number(value) * 1000);
  // an HTTP date names its weekday and its zone (GMT); a bare number of another shape isn't one
  if (!/[a-z]/i.test(value)) return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? bounded(at - now) : null;
}

const bounded = (ms: number): number | null => (Number.isFinite(ms) ? Math.min(Math.max(Math.round(ms), 0), LONGEST_MS) : null);
