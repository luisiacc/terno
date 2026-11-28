import { z } from "zod";

/**
 * Plan 298 §3: what the backend and Terno's server say to each other. Every route's body is parsed with these on both
 * sides. Auth travels in headers: `Authorization: Install <installId>:<installSecret>` for what an install may do before
 * any account, and `Authorization: Session <token>` (or the SDK's own key header, for the AI relay) once signed in.
 */

const id = z.string().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/);
const email = z.string().trim().toLowerCase().email().max(320);

export const installResponse = z.object({ installId: id, installSecret: z.string().min(32).max(128) });
export type InstallResponse = z.infer<typeof installResponse>;

export const checkoutResponse = z.object({ claimId: id, checkoutUrl: z.string().url().max(2048) });
export type CheckoutResponse = z.infer<typeof checkoutResponse>;

/** A purchase made on this install: none yet, waiting to be paid, paid and waiting for a Terno account, or moved to one. */
export const CLAIM_STATES = ["none", "pending", "paid", "redeemed"] as const;
export const claimStatusResponse = z.object({ state: z.enum(CLAIM_STATES), claimId: id.nullable() });
export type ClaimStatus = z.infer<typeof claimStatusResponse>;

export const codeRequest = z.object({ email });
export const codeVerifyRequest = z.object({ email, code: z.string().regex(/^\d{6}$/) });
export const idTokenRequest = z.object({ idToken: z.string().min(20).max(8192) });
export const sessionResponse = z.object({ session: z.string().min(32).max(128), accountId: id, email });
export type SessionResponse = z.infer<typeof sessionResponse>;

/** The signed entitlement (entitlement.ts), or none: the account has no Pro to give. */
export const entitlementResponse = z.object({ token: z.string().max(4096).nullable() });
export type EntitlementResponse = z.infer<typeof entitlementResponse>;

export const portalResponse = z.object({ url: z.string().url().max(2048) });

/** What went wrong, as a code the app words itself (never server text shown as is). */
export const CLOUD_ERRORS = [
  "bad_request",
  "unauthorized",
  "not_found",
  "claim_used",
  "claim_not_paid",
  "code_invalid",
  "code_expired",
  "too_many_tries",
  "not_pro",
  "model_not_allowed",
  "too_large",
  "ai_guard",
  "upstream",
  "unavailable",
] as const;
export type CloudError = (typeof CLOUD_ERRORS)[number];
export const errorResponse = z.object({ error: z.enum(CLOUD_ERRORS), until: z.number().int().optional() });

/** Plan 298 §3: the AI relay, one path per upstream, under which the SDK's own path follows. */
export const RELAY_PATHS = { anthropic: "/v1/ai/anthropic", openai: "/v1/ai/openai/v1", jev: "/v1/ai/jev" } as const;
export type RelayUpstream = keyof typeof RELAY_PATHS;

/**
 * Pro's routing's models (plan 168, `@terno/core`'s ai.ts), the only ones the relay forwards: a client can't name any
 * other model through Terno's keys.
 */
export const RELAY_MODELS: Readonly<Record<RelayUpstream, readonly string[]>> = {
  anthropic: ["claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-5-5"],
  openai: ["gpt-6-luna", "gpt-6-sol"],
  jev: ["jev-latest"],
};

/** Plan 85 decision 13: the provider-cost guard per Terno account per billing month, never a product limit. */
export const AI_GUARD_MICROS = 50_000_000;
