import { LONG_CONTEXT_TOKENS, RELAY_MAX_OUTPUT_TOKENS, RELAY_MODELS, priceOf, type ModelPrice, type RelayUpstream } from "@terno/cloud-protocol";
import { z } from "zod";
import { Refusal } from "../http";

/**
 * Revision 9: one wire contract per adapter. A body is forwarded only if it is exactly what `@terno/ai`'s adapters
 * send (anthropic.ts, openai-chat.ts, jev.ts): Pro's models, capped output, text content, no tools and no other
 * options. It is re-serialized from what was validated, so nothing unchecked reaches the upstream.
 */

const MAX_MESSAGES = 200;
const MAX_BLOCKS = 64;

// Anthropic Messages, as the SDK's beta `messages.create`/`stream` serialize anthropic.ts's params
// 5-minute caching only, as anthropic.ts asks (plan 291): a 1-hour write costs more than the price table's cacheWrite
const cacheControl = z.object({ type: z.literal("ephemeral"), ttl: z.literal("5m").optional() }).strict();
const anthropicText = z.object({ type: z.literal("text"), text: z.string(), cache_control: cacheControl.optional() }).strict();
const anthropicContent = z.union([z.string(), z.array(anthropicText).min(1).max(MAX_BLOCKS)]);
export const anthropicBody = z
  .object({
    model: z.string(),
    max_tokens: z.number().int().positive(),
    system: anthropicContent.optional(),
    messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: anthropicContent }).strict()).min(1).max(MAX_MESSAGES),
    output_config: z
      .object({
        effort: z.enum(["low", "medium", "high", "xhigh", "max"]).optional(),
        format: z.object({ type: z.literal("json_schema"), schema: z.record(z.string(), z.unknown()) }).strict().optional(),
      })
      .strict()
      .optional(),
    fallbacks: z.literal("default").optional(),
    stream: z.boolean().optional(),
  })
  .strict();

/** the beta features anthropic.ts asks for (the SDK sends them as `anthropic-beta`); any other is refused */
export const ANTHROPIC_BETAS: readonly string[] = ["server-side-fallback-2026-07-01", "structured-outputs-2025-12-15"];
/** plan 340: accepted from the app, never forwarded (see parseRelay) */
const FALLBACK_BETA = "server-side-fallback-2026-07-01";
/** an absent `anthropic-version` is taken as the API's first */
export const ANTHROPIC_VERSION = "2023-06-01";
/**
 * The API versions the relay forwards, the one the app sent: what the app's Anthropic SDK sends (1.x sends
 * 2026-10-21), so the body means upstream what it meant to the adapter that built it. A newer SDK's version is added
 * here, with the relay test that drives the real adapter through it, before an app that sends it ships.
 */
export const ANTHROPIC_VERSIONS: readonly string[] = [ANTHROPIC_VERSION, "2026-10-21"];

// OpenAI Chat Completions, as openai-chat.ts builds them for OpenAI's own models
const breakpoint = z.object({ mode: z.literal("explicit") }).strict();
const openaiPart = z.object({ type: z.literal("text"), text: z.string(), prompt_cache_breakpoint: breakpoint.optional() }).strict();
const responseFormat = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text") }).strict(),
  z.object({ type: z.literal("json_object") }).strict(),
  z
    .object({
      type: z.literal("json_schema"),
      json_schema: z
        .object({ name: z.string().max(64), description: z.string().max(1024).optional(), strict: z.boolean().nullish(), schema: z.record(z.string(), z.unknown()) })
        .strict(),
    })
    .strict(),
]);
export const openaiBody = z
  .object({
    model: z.string(),
    messages: z
      .array(z.object({ role: z.enum(["system", "developer", "user", "assistant"]), content: z.union([z.string(), z.array(openaiPart).min(1).max(MAX_BLOCKS)]) }).strict())
      .min(1)
      .max(MAX_MESSAGES),
    max_completion_tokens: z.number().int().positive().optional(),
    max_tokens: z.number().int().positive().optional(),
    prompt_cache_options: z.object({ mode: z.literal("explicit") }).strict().optional(),
    reasoning_effort: z.enum(["none", "minimal", "low", "medium", "high", "xhigh"]).optional(),
    verbosity: z.enum(["low", "medium", "high"]).optional(),
    response_format: responseFormat.optional(),
    stream: z.boolean().optional(),
    stream_options: z.object({ include_usage: z.boolean() }).strict().optional(),
  })
  .strict();

// JEV's System One, as jev.ts's classify sends it
export const jevBody = z
  .object({
    model: z.string(),
    state: z.object({ message: z.string() }).strict(),
    questions: z
      .record(
        z.string().max(64),
        z.object({ type: z.literal("choice"), instructions: z.string().max(16_000), criteria: z.record(z.string().max(512), z.string().max(16_000).nullable()) }).strict(),
      )
      .refine((q) => Object.keys(q).length >= 1 && Object.keys(q).length <= 8),
  })
  .strict();

export interface RelayRequest {
  upstream: RelayUpstream;
  model: string;
  price: ModelPrice;
  stream: boolean;
  /** what goes to the upstream: the validated body, re-serialized */
  body: string;
  /** the most this request can cost, in micro-dollars (revision 10) */
  maxMicros: number;
  /** the most output it may ask for (a stopped stream is charged this much output: review 2026-11-28, Fable #8) */
  maxOutput: number;
  /** Anthropic's beta features, validated */
  betas: string[];
  /** Anthropic's API version, validated (ANTHROPIC_VERSIONS); null for the other upstreams */
  version: string | null;
}

/**
 * Room for what a provider adds around the body: its own framing per message and role, and the instructions it builds
 * from a JSON schema (structured output). Generous: a schema's JSON is already counted byte for byte in the body.
 */
export const INPUT_OVERHEAD_TOKENS = 4096;

/**
 * The most a request can cost, as a bound rather than an estimate (revision 10): these byte-level BPE tokenizers never
 * make a token of less than one byte, so the body's UTF-8 bytes (which also hold every text's JSON framing) plus the
 * provider's own overhead bound its input tokens; all of it at the priciest way to read it, plus every output token.
 */
export function maxMicros(price: ModelPrice, bodyBytes: number, maxOutput: number): number {
  const input = bodyBytes + INPUT_OVERHEAD_TOKENS;
  return Math.ceil(Math.round((input * Math.max(price.input, price.cacheWrite ?? 0) + maxOutput * price.output) * 1e6) / 1e6);
}

function checked<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Refusal("bad_request", 400);
  return parsed.data;
}

function modelPrice(upstream: RelayUpstream, model: string): ModelPrice {
  const price = priceOf(model);
  if (!RELAY_MODELS[upstream].includes(model) || !price) throw new Refusal("model_not_allowed", 400);
  return price;
}

function outputCap(tokens: number): number {
  if (tokens > RELAY_MAX_OUTPUT_TOKENS) throw new Refusal("too_large", 400);
  return tokens;
}

/** A relay request's body and headers, validated for its upstream, or a refusal. */
export function parseRelay(upstream: RelayUpstream, raw: Uint8Array, headers: Headers): RelayRequest {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    throw new Refusal("bad_request", 400);
  }
  const size = raw.byteLength;
  if (upstream === "anthropic") {
    const version = headers.get("anthropic-version") ?? ANTHROPIC_VERSION;
    if (!ANTHROPIC_VERSIONS.includes(version)) throw new Refusal("bad_request", 400);
    const betas = (headers.get("anthropic-beta") ?? "").split(",").map((b) => b.trim()).filter(Boolean);
    if (betas.some((b) => !ANTHROPIC_BETAS.includes(b))) throw new Refusal("bad_request", 400);
    const body = checked(anthropicBody, value);
    const price = modelPrice(upstream, body.model);
    // a token is at least a byte: a body no larger than the threshold can't reach a model's long-context price
    const longContext = LONG_CONTEXT_TOKENS[body.model];
    if (longContext !== undefined && size > longContext) throw new Refusal("too_large", 413);
    const out = outputCap(body.max_tokens);
    // plan 340 (plan 298's checklist): Anthropic's server-side fallbacks are billed at the fallback model's own rate,
    // which the reservation above didn't price, so they're never asked for: the field and its beta are dropped (an app
    // that still sends them is served the model it named)
    const { fallbacks: _fallbacks, ...forwarded } = body;
    const kept = [...new Set(betas)].filter((b) => b !== FALLBACK_BETA);
    return { upstream, model: body.model, price, stream: body.stream === true, body: JSON.stringify(forwarded), maxMicros: maxMicros(price, size, out), maxOutput: out, betas: kept, version };
  }
  if (upstream === "openai") {
    const body = checked(openaiBody, value);
    const price = modelPrice(upstream, body.model);
    const limit = body.max_completion_tokens ?? body.max_tokens;
    if (limit === undefined || (body.max_completion_tokens !== undefined && body.max_tokens !== undefined)) throw new Refusal("bad_request", 400);
    const out = outputCap(limit);
    const stream = body.stream === true;
    if (!stream && body.stream_options) throw new Refusal("bad_request", 400);
    // usage arrives in the stream's last chunk only when asked for: the relay always asks, so it can settle
    const forwarded = stream ? { ...body, stream_options: { include_usage: true } } : body;
    return { upstream, model: body.model, price, stream, body: JSON.stringify(forwarded), maxMicros: maxMicros(price, size, out), maxOutput: out, betas: [], version: null };
  }
  const body = checked(jevBody, value);
  const price = modelPrice(upstream, body.model);
  // System One writes no text: its output is a choice per question
  return { upstream, model: body.model, price, stream: false, body: JSON.stringify(body), maxMicros: maxMicros(price, size, 16), maxOutput: 16, betas: [], version: null };
}
