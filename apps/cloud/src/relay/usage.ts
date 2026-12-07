import type { ModelPrice, RelayUpstream } from "@terno/cloud-protocol";

/** Tokens as the upstream reported them, each kind counted once (cache reads and writes out of input). */
export interface TokenUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** tokens × US dollars per million tokens = micro-dollars */
export function usageMicros(price: ModelPrice, u: TokenUsage): number {
  const exact = u.input * price.input + u.output * price.output + u.cacheRead * (price.cacheRead ?? price.input) + u.cacheWrite * (price.cacheWrite ?? price.input);
  // rounded to a millionth of a micro first, so float noise (500 × 0.042) doesn't round a whole micro up
  return Math.ceil(Math.round(exact * 1e6) / 1e6);
}

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);

function anthropicUsage(u: Obj): TokenUsage {
  return { input: n(u.input_tokens), output: n(u.output_tokens), cacheRead: n(u.cache_read_input_tokens), cacheWrite: n(u.cache_creation_input_tokens) };
}

/** As openai-chat.ts's usageOf: prompt_tokens hold the cached and written ones, taken out of input. */
function openaiUsage(u: Obj): TokenUsage {
  const prompt = n(u.prompt_tokens);
  const details = obj(u.prompt_tokens_details) ?? {};
  const read = Math.min(n(details.cached_tokens), prompt);
  const written = Math.min(n(details.cache_write_tokens), prompt - read);
  return { input: prompt - read - written, output: n(u.completion_tokens), cacheRead: read, cacheWrite: written };
}

/** The usage in a whole JSON answer, or null when it has none. */
export function jsonUsage(upstream: RelayUpstream, body: unknown): TokenUsage | null {
  const usage = obj(obj(body)?.usage);
  if (!usage) return null;
  if (upstream === "openai") return typeof usage.prompt_tokens === "number" ? openaiUsage(usage) : null;
  // Anthropic's and JEV's answers both say input_tokens and output_tokens
  return typeof usage.input_tokens === "number" ? anthropicUsage(usage) : null;
}

/** Reads usage from an SSE stream as it passes, without holding more than one line. */
export interface UsageMeter {
  push(chunk: Uint8Array): void;
  /** the verified usage once the stream said it all, else null */
  final(): TokenUsage | null;
  /**
   * A stream stopped before its end (review 2026-11-28, Fable #8): the input and cache tokens the provider reported at
   * the start, with `maxOutput` for the output it may have written; null when the start said nothing (OpenAI reports
   * only at the end), and the request settles at its maximum.
   */
  partial(maxOutput: number): TokenUsage | null;
}

/** a line longer than this isn't read for usage (the request then settles at its maximum) */
const MAX_LINE = 1 << 20;

export function sseMeter(upstream: "anthropic" | "openai"): UsageMeter {
  const decoder = new TextDecoder();
  let pending = "";
  let broken = false;
  let start: TokenUsage | null = null;
  let done: TokenUsage | null = null;

  const line = (text: string) => {
    if (!text.startsWith("data:")) return;
    const data = text.slice(5).trim();
    // usage lives only in a few events: the rest pass unparsed
    if (!data.includes('"usage"') || data.includes('"usage":null')) return;
    let event: Obj | null;
    try {
      event = obj(JSON.parse(data));
    } catch {
      return;
    }
    if (!event) return;
    if (upstream === "openai") {
      const usage = obj(event.usage);
      if (usage && typeof usage.prompt_tokens === "number") done = openaiUsage(usage);
      return;
    }
    if (event.type === "message_start") {
      const usage = obj(obj(event.message)?.usage);
      if (usage) start = anthropicUsage(usage);
    } else if (event.type === "message_delta") {
      // cumulative: a counted field replaces the last one seen (an earlier delta's, else message_start's); a null or
      // missing one keeps it, never reads as zero
      const usage = obj(event.usage);
      const last = done ?? start;
      if (usage && typeof usage.output_tokens === "number" && last) {
        const delta = anthropicUsage(usage);
        const counted = (key: string) => typeof usage[key] === "number";
        done = {
          input: counted("input_tokens") ? delta.input : last.input,
          output: delta.output,
          cacheRead: counted("cache_read_input_tokens") ? delta.cacheRead : last.cacheRead,
          cacheWrite: counted("cache_creation_input_tokens") ? delta.cacheWrite : last.cacheWrite,
        };
      }
    }
  };

  return {
    push(chunk) {
      if (broken) return;
      pending += decoder.decode(chunk, { stream: true });
      let at: number;
      while ((at = pending.indexOf("\n")) >= 0) {
        line(pending.slice(0, at).replace(/\r$/, ""));
        pending = pending.slice(at + 1);
      }
      if (pending.length > MAX_LINE) {
        broken = true;
        pending = "";
      }
    },
    final() {
      if (broken) return null;
      if (pending) {
        line(pending.replace(/\r$/, ""));
        pending = "";
      }
      return done;
    },
    partial(maxOutput) {
      if (broken || !start) return null;
      return { input: start.input, output: Math.max(start.output, maxOutput), cacheRead: start.cacheRead, cacheWrite: start.cacheWrite };
    },
  };
}
