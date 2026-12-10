import { z } from "zod";
import type { LadderRequest } from "./ladder";
import { wellFormedPrompt, type PromptText } from "./types";

/**
 * Plan 320 (§1.2): a request's identity, the same bytes on every device and runtime that would ask the model the same
 * question. Block text and boundaries count; the cache marks don't (they change what's billed, never the answer). No
 * Unicode normalization: a request is what it is, as it's sent (plan 365: half an emoji as the U+FFFD the transports
 * send, so two requests that go out alike share one key). Fields in a fixed order, absent ones as null.
 */
export function canonicalRequest(r: LadderRequest): string {
  const text = (prompt: PromptText) => {
    const t = wellFormedPrompt(prompt);
    return typeof t === "string" ? t : t.map((b) => b.text);
  };
  return JSON.stringify([
    "terno/request/v1",
    text(r.system),
    r.messages.map((m) => [m.role, text(m.content)]),
    r.output,
    r.schema ? [r.schema.name, z.toJSONSchema(r.schema.zod)] : null,
    r.maxTokens,
    r.effort ?? null,
    r.reasoningEffort ?? null,
    r.verbosity ?? null,
  ]);
}

/** SHA-256 of `canonicalRequest`, hex: Stage 0's request identity (the call key is an HMAC over the same bytes). */
export async function requestDigest(r: LadderRequest): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalRequest(r)));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
