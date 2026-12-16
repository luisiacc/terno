// Plan 475 stages 2–3: what the calendar providers' clients share over HTTP: a body read within a bound (never buffered
// past it) and Retry-After as a wait.

/** Retry-After in seconds or as a date (RFC 9110 §10.2.3); null when absent or unreadable. */
export function retryAfter(headers: Headers, now: number): number | null {
  const v = headers.get("retry-after");
  if (!v) return null;
  if (/^\d+$/.test(v.trim())) return Number(v) * 1000;
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(0, at - now) : null;
}

/** A body read up to `limit` bytes; past it the read stops and `tooLarge()` is thrown (a page is never buffered unbounded). */
export async function boundedText(res: Response, limit: number, tooLarge: () => Error): Promise<string> {
  const length = Number(res.headers.get("content-length"));
  if (Number.isFinite(length) && length > limit) {
    await res.body?.cancel().catch(() => {});
    throw tooLarge();
  }
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      throw tooLarge();
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder().decode(all);
}
