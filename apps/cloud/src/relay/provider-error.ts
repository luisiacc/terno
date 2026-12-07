/** plan 346: a provider's limits: 429 (a rate limit, or a spent quota) and 402 (Anthropic's billing_error) */
export const LIMITS = new Set([402, 429]);

/**
 * The documented codes a limit is reported by (never anything else a provider sends, which could name an org):
 * Anthropic's error types and its spend cap's `details.error_code`, OpenAI's `error.code`. JEV documents no code.
 */
export const LIMIT_CODES: ReadonlySet<string> = new Set(["rate_limit_error", "billing_error", "enforced_spend_limit_reached", "insufficient_quota", "rate_limit_exceeded"]);

/** The most specific documented code in a provider's error body (Anthropic's spend cap before its generic type), else null. */
export function errorCode(text: string): string | null {
  try {
    const body = JSON.parse(text) as { error?: { code?: unknown; type?: unknown; details?: { error_code?: unknown } } | null };
    const error = body.error && typeof body.error === "object" ? body.error : null;
    for (const v of [error?.details?.error_code, error?.code, error?.type]) if (typeof v === "string" && LIMIT_CODES.has(v)) return v;
  } catch {
    // not JSON: no code
  }
  return null;
}

const HEAD_BYTES = 16_384;
const HEAD_MS = 2_000;

/** The start of an error body as text, read within a few seconds; never rejects (a failure reads as nothing). */
export async function readHead(body: ReadableStream<Uint8Array> | null): Promise<string> {
  if (!body) return "";
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const deadline = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), HEAD_MS)));
  let text = "";
  try {
    for (let read = 0; read < HEAD_BYTES; ) {
      const chunk = await Promise.race([reader.read(), deadline]);
      if (!chunk || chunk.done) break;
      read += chunk.value.byteLength;
      text += decoder.decode(chunk.value, { stream: true });
    }
  } catch {
    // the provider dropped it: whatever arrived is all there is
  } finally {
    if (timer !== null) clearTimeout(timer);
    reader.cancel().catch(() => {});
  }
  return text;
}
