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

/** Plan 307: Pro is billed monthly or yearly; a checkout asks for one (none: monthly, as before plan 307). */
export const PRO_INTERVALS = ["month", "year"] as const;
export type ProInterval = (typeof PRO_INTERVALS)[number];
/** Plan 308: a tier of the server's catalog; its id's shape is all the app checks (any tier it has never heard of works) */
export const tierId = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/);
/** Pro: the tier every app from before plan 308 buys, and the one a token without `tierId` holds */
export const PRO_TIER = "pro";
/**
 * Plan 308: `tier` (none: Pro) and `revision`, the catalog the app showed: a checkout on a catalog that changed since is
 * refused `offer_changed`, so a price or a plan the app shows is the one bought.
 */
/**
 * Plan 372 (Astra's review, 2 and 5): the session this install holds, when it's signed in, so the server knows which
 * Terno account asks. Counted only when it's live and this install's; never inferred from the install's past sessions.
 */
const heldSession = z.string().min(32).max(128);
export const checkoutRequest = z.object({ interval: z.enum(PRO_INTERVALS).optional(), tier: tierId.optional(), revision: z.number().int().nonnegative().optional(), session: heldSession.optional() });

/**
 * Revision 3: the claim's secret is the install's proof it bought it; kept in the backend's secret store, hashed by the
 * Worker. Plan 307: `interval`, what the checkout sells (a server from before plan 307 says nothing: monthly).
 */
export const checkoutResponse = z.object({ claimId: id, claimSecret: z.string().min(32).max(128), checkoutUrl: z.string().url().max(2048), interval: z.enum(PRO_INTERVALS).optional(), tier: tierId.optional() });

/** Plan 308: a price as the catalog says it: cents, and the ISO currency. */
const price = z.object({ cents: z.number().int().nonnegative(), currency: z.string().regex(/^[A-Z]{3}$/) });

/**
 * Plan 308: one tier of Terno's plans, as `GET /v1/plans` serves it. `lang` is the language its words are in (the one
 * asked, else English: the app keeps its own words for Pro when they aren't in the user's language); `month` and `year`
 * are its prices where it's sold so.
 */
export const catalogTier = z.object({
  id: tierId,
  rank: z.number().int(),
  lang: z.string().max(8),
  name: z.string().min(1).max(40),
  tagline: z.string().max(200),
  benefits: z.array(z.string().min(1).max(200)).max(12),
  month: price.nullable(),
  year: price.nullable(),
});
export type CatalogTier = z.infer<typeof catalogTier>;

/**
 * Plan 308: `GET /v1/plans?lang=`: the tiers offered now, by rank, and `known`: the names of every tier there is (offered
 * or not), so a subscriber to one no longer sold still sees its name. `revision` changes with any edit of the catalog.
 */
export const plansResponse = z.object({
  revision: z.number().int().nonnegative(),
  tiers: z.array(catalogTier).max(8),
  known: z.array(z.object({ id: tierId, rank: z.number().int(), name: z.string().min(1).max(40) })).max(32),
});
export type PlansResponse = z.infer<typeof plansResponse>;

/** Plan 308: moving the account's subscription to a higher tier (same interval), on the catalog the app showed. */
export const changeRequest = z.object({
  tier: tierId,
  revision: z.number().int().nonnegative(),
  /** the interval whose price the app showed (Codex code review #1): another is refused before anything is charged */
  interval: z.enum(PRO_INTERVALS).optional(),
});
/** …answered with the new entitlement (the token now names the tier) */
export const changeResponse = z.object({ token: z.string().max(4096) });
export type CheckoutResponse = z.infer<typeof checkoutResponse>;

/** A purchase made on this install: none yet, waiting to be paid, paid and waiting for a Terno account, or moved to one. */
export const CLAIM_STATES = ["none", "pending", "paid", "redeemed"] as const;
export const claimRequest = z.object({ claimId: id, claimSecret: z.string().min(32).max(128) });
export const claimStatusResponse = z.object({ state: z.enum(CLAIM_STATES), claimId: id.nullable() });
/**
 * Plan 344: Pro starts on the install that paid, with no code: the claim's proof, and the owner's address as a hint the
 * server keeps but never trusts (a code to it later restores Pro on another Mac). Answered with a session for the
 * account the purchase made, and its entitlement.
 */
export const claimStartRequest = claimRequest.extend({ email: z.string().max(320).optional() });
/**
 * Plan 320 §4.7 items 1–2 (the design review, A12, G3): `others`, how many other installs of the account hold a live
 * session (none: this device is alone and joins nothing); `codeFrom`, the address sign-in codes come from, so a device
 * that never asked for one (the Mac that bought Pro) still knows the knock. Absent from an older server.
 */
export const joinHints = { others: z.number().int().nonnegative().optional(), codeFrom: z.string().max(320).optional() };
export const claimStartResponse = z.object({ session: z.string().min(32).max(128), accountId: id, token: z.string().max(4096).nullable(), codeFrom: joinHints.codeFrom });
export type ClaimStartResponse = z.infer<typeof claimStartResponse>;
/** Plan 344: the address an unproven account holds until a code proves one (RFC 2606's .invalid: never deliverable) */
export const UNPROVEN_DOMAIN = "unproven.invalid";
export type ClaimStatus = z.infer<typeof claimStatusResponse>;

/**
 * Plan 320, the one-code design (A): a new device signing in by another address asks, with the code, for a code join to
 * that account's devices before it has any session (its `joinId` and pairing nonce). Answered the same either way.
 */
const preNonce = z.string().regex(/^[A-Za-z0-9_-]{22}$/);
export const codeRequest = z.object({ email, device: z.strictObject({ joinId: preNonce, nN: preNonce }).optional() });
/**
 * …and once a member committed that join's pairing, a session for it: `token` is the session itself, 32 random bytes the
 * device made and kept before asking, so a lost answer is the same success on a retry and nothing plain is kept at rest.
 */
export const deviceSessionRequest = z.strictObject({ email, joinId: preNonce, token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
export const codeVerifyRequest = z.object({ email, code: z.string().regex(/^\d{6}$/) });
export const idTokenRequest = z.object({ idToken: z.string().min(20).max(8192) });
export const sessionResponse = z.object({ session: z.string().min(32).max(128), accountId: id, email, ...joinHints });
export type SessionResponse = z.infer<typeof sessionResponse>;
/**
 * Plan 320 (owner, 2026-12-08): Pro from the connected account itself. A nonce for this install, put in the Google or
 * Microsoft sign-in it's about to open; then that sign-in's ID token, which signs in only where the address has Pro.
 */
export const providerNonceResponse = z.object({ nonce: z.string().min(32).max(128) });
export const providerSignInRequest = z.object({ provider: z.enum(["google", "microsoft"]), idToken: z.string().min(20).max(16_384) });
export const providerSignInResponse = z.union([sessionResponse.extend({ pro: z.literal(true) }), z.object({ pro: z.literal(false) })]);
export type ProviderSignInResponse = z.infer<typeof providerSignInResponse>;

/** The signed entitlement (entitlement.ts), or none: the account has no Pro to give. */
export const entitlementResponse = z.object({ token: z.string().max(4096).nullable(), ...joinHints });
export type EntitlementResponse = z.infer<typeof entitlementResponse>;

export const portalResponse = z.object({ url: z.string().url().max(2048) });

/** Revision 4: the relay's own credential, short-lived and good for nothing else (never the session). */
export const aiCredentialResponse = z.object({ token: z.string().min(32).max(256), expiresAt: z.number().int() });
export type AiCredential = z.infer<typeof aiCredentialResponse>;

/**
 * Plan 372: Pro bought through Apple's in-app purchase on the phone, sold under the phone's bundle; the server verifies
 * the App Store's signed transactions offline (Apple Root CA G3, pinned). Plan 461: two auto-renewable subscriptions in
 * one group, at one level, monthly and yearly (a change between them is Apple's crossgrade).
 */
export const APPLE_PRO_PRODUCTS: Record<ProInterval, string> = { month: "app.terno.pro.monthly", year: "app.terno.pro.yearly" };
export const APPLE_BUNDLE_ID = "dev.terno.mobile";
/** plan 461: how an App Store product of Terno Pro is billed (null: not one of ours) */
export const appleIntervalOf = (productId: string | null | undefined): ProInterval | null =>
  productId === APPLE_PRO_PRODUCTS.month ? "month" : productId === APPLE_PRO_PRODUCTS.year ? "year" : null;
/**
 * `POST /v1/apple/claim` (install): a purchase made through Apple, bound to this install as a checkout's is (revision 2).
 * `appAccountToken` goes to StoreKit with the purchase, so Apple's signed transaction names the claim it pays.
 */
/** plan 461: the interval chosen (none: monthly, as a phone from before plan 461 buys) */
export const appleClaimRequest = z.object({ session: heldSession.optional(), interval: z.enum(PRO_INTERVALS).optional() });
export const appleClaimResponse = z.object({ claimId: id, claimSecret: z.string().min(32).max(128), appAccountToken: z.string().uuid(), productId: z.string().min(1).max(128) });
export type AppleClaimResponse = z.infer<typeof appleClaimResponse>;
/** an App Store signed payload (three base64url parts) */
const appleJws = z.string().min(16).max(32_768).regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
/** `POST /v1/apple/transactions` (install): a transaction StoreKit gave (`jwsRepresentation`), for the server to verify and keep */
export const appleTransactionRequest = z.object({ jws: appleJws, session: heldSession.optional() });
/** …answered with whether it gives Pro now: once answered, the phone finishes the transaction (revision 10) */
/**
 * `claim`: the purchase's proof, given again with a fresh 30-day window when the transaction gives Pro on the install that
 * bought it and the purchase isn't on an account yet (Astra's review, 11): kept, it starts Pro as a paid checkout does
 */
export const appleTransactionResponse = z.object({ state: z.enum(["active", "ended"]), claim: claimRequest.optional() });
export type AppleTransactionResponse = z.infer<typeof appleTransactionResponse>;
/** `POST /v1/apple/notifications`: App Store Server Notifications V2, as Apple posts them */
export const appleNotificationRequest = z.object({ signedPayload: z.string().min(16).max(65_536) });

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
  /** the Creem customer behind this account's subscription also pays for another Terno account: its portal isn't this account's alone */
  "portal_shared",
  /** the relay is holding other requests of this account in flight that leave no room under the guard just now; retry at `until` */
  "ai_busy",
  /** a request id the relay already answered and charged: it is never dispatched twice */
  "already_processed",
  /** plan 308: the catalog changed since the app showed it (a price, a plan): refresh and ask again */
  "offer_changed",
  /** plan 308: the plan can't be changed now: another change under way, a purchase waiting to be confirmed, or Creem said no */
  "change_refused",
  /** plan 320: an account's share limit (claims, puts, waiters, failed pairings) is reached; the device runs unshared until `until` */
  "share_busy",
  /** plan 320 §3.3: the account's share object was deleted (Pro ended long ago): nothing to pull or push */
  "share_gone",
  /** plan 320: this install isn't a device of the account's current epoch (removed, or another device started over) */
  "not_member",
  /** plan 320 §3.4: this needs a sign-in code verified for this session in the last 10 minutes */
  "step_up_required",
  /** plan 320 §4.2: a signed share request whose signature doesn't verify under the epoch's key */
  "bad_signature",
  /** plan 320 §2.1: an answer put under a lease that lapsed or was taken, or a generation from before a Clear AI data */
  "stale",
  /** plan 320 §5.2: a record's clock is more than 5 minutes past the server's `time`: restamp at it and push again */
  "clock",
  /** plan 475 stage 5: the Terno calendar's records are at their own bound: nothing of the push was written */
  "calendar_full",
  /** plan 320 §5.4: the family was already seeded by another device: nothing was written; pull and merge */
  "already_seeded",
  /** plan 320 §4.3: the account was set up with another key: pair with a device that has it */
  "already_initialized",
  /** plan 320 §4.3: the pairing ended, expired or isn't this install's */
  "pairing_gone",
  /** plan 321 §5: the forward home is still confirming: it can be taken over at `until` */
  "home_active",
  /** plan 320 §4.7: the join ended, expired or isn't this install's */
  "join_gone",
  /** plan 320 §4.7: the proof of reading the join's request didn't match */
  "bad_proof",
  /** plan 320 §4.7 item 8: the recovery lock holds until `until`: only a code adds a device */
  "code_only",
  /** plan 320 §4.7 item 8: the recovery lock holds until `until`: only a member may start over */
  "locked",
  /** plan 320 §4.7 item 5: another device shows the code for this join (`opener`), or another join's pairing is live (`until`) */
  "pairing_busy",
  /**
   * Plan 372 revision 3: this App Store subscription belongs to another Terno account (one subscription, one account):
   * sign in to the Terno account that has it
   */
  "already_linked",
  /**
   * Plan 372, Astra's review 5: this Terno account already pays for Pro in the other store (terno.app, or the App
   * Store): one subscription is enough, and it's managed where it was bought
   */
  "already_subscribed",
] as const;
export type CloudError = (typeof CLOUD_ERRORS)[number];
/**
 * `until`: for `ai_guard`, when Terno AI resumes (the billing period's end); for `too_many_tries`, `ai_busy` and
 * `share_busy`, when to try again; for `home_active`, when the home can be taken over. `time`: the server's clock, on
 * plan 320's `clock`. `epoch`: the account's current epoch, on `not_member`, so a device tells "removed" (its own epoch)
 * from "set up again elsewhere" (a newer one).
 */
export const errorResponse = z.object({
  error: z.enum(CLOUD_ERRORS),
  until: z.number().int().optional(),
  time: z.number().int().optional(),
  epoch: z.number().int().nonnegative().optional(),
  /** plan 320 §4.7 item 5: on `pairing_busy`, the install showing the code */
  opener: z.string().max(64).optional(),
});

/** Plan 298 §3: the AI relay, one path per upstream, under which the SDK's own path follows. */
export const RELAY_PATHS = { anthropic: "/v1/ai/anthropic", openai: "/v1/ai/openai/v1", jev: "/v1/ai/jev" } as const;

/** Revision 9: the one upstream path each adapter may call under its relay path. */
export const RELAY_ENDPOINTS: Readonly<Record<RelayUpstream, string>> = { anthropic: "/v1/messages", openai: "/chat/completions", jev: "/v1/systemone" };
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

/** `POST /v1/auth/code`: a code is on its way to the address, good until then (ms). */
export const codeSentResponse = z.object({
  expiresAt: z.number().int(),
  /** plan 304: the address the code was mailed from (absent when it wasn't mailed, e.g. the dev outbox) */
  from: email.optional(),
});
export type CodeSent = z.infer<typeof codeSentResponse>;

/** Revision 9: the relay's per-request caps (the app's tasks stay well under them). */
export const RELAY_MAX_OUTPUT_TOKENS = 16_000;
export const RELAY_MAX_BODY_BYTES = 1_000_000;
/** A reservation not settled by then is settled at its maximum by the next request (revision 11). */
export const RELAY_DEADLINE_MS = 10 * 60_000;

/**
 * Plan 305: which of the app's AI jobs a relay request is for, in this header, so Terno's totals say what each feature
 * costs. The app's jobs (`@terno/core`'s AI_JOBS, every one listed here: a test checks); the relay records anything else,
 * or nothing, as "other", and never refuses a request for it.
 */
export const RELAY_FEATURE_HEADER = "x-terno-feature";
export const RELAY_FEATURES = ["summary", "writing", "voice", "intent", "reply", "replyCheck", "ask", "askPlan", "askTask", "followup", "dated", "digest", "filter", "categorize", "fileAsk", "scheduling"] as const;
export type RelayFeature = (typeof RELAY_FEATURES)[number] | "other";

/** Revision 4: how long a sign-in code and the AI credential are good for, and a session's sliding life. */
export const CODE_TTL_MS = 10 * 60_000;
export const AI_CREDENTIAL_TTL_MS = 60 * 60_000;
export const SESSION_TTL_MS = 90 * 24 * 60 * 60_000;
/** Revision 3: a paid claim stays redeemable this long; a pending one is offered again (same checkout) this long. */
export const CLAIM_REDEEM_MS = 30 * 24 * 60 * 60_000;
export const CLAIM_REUSE_MS = 24 * 60 * 60_000;

/**
 * Who may call each route (plan 298 §3 as revised): `install` = `Authorization: Install <id>:<secret>`; `session` =
 * `Authorization: Session <token>` (a session is bound to the install that signed in, so redeeming proves both);
 * `relay` = the AI credential in the SDK's own key header (Anthropic `x-api-key`, OpenAI and JEV `Authorization: Bearer`).
 */
export const CLOUD_ROUTES = {
  "POST /v1/installs": "none",
  "POST /v1/checkout": "install",
  "GET /v1/return": "none",
  "POST /v1/billing/webhook": "creem-signature",
  "POST /v1/claims/status": "install",
  "POST /v1/claims/redeem": "session",
  "POST /v1/auth/code": "install",
  "POST /v1/auth/code/verify": "install",
  "POST /v1/auth/provider/nonce": "install",
  "POST /v1/auth/provider": "install",
  "POST /v1/auth/signout": "session",
  "POST /v1/entitlement": "session",
  "POST /v1/portal": "session",
  "POST /v1/ai/credential": "session",
  "GET /v1/plans": "none",
  "POST /v1/subscription/change": "session",
  // plan 372: Pro through Apple; the notifications are verified by Apple's own signature (the pinned root)
  "POST /v1/apple/claim": "install",
  "POST /v1/apple/transactions": "install",
  "POST /v1/apple/notifications": "apple-signature",
  // plan 320 §3.4: the substrate's auth routes and every share route (`share.ts`), each also checked for membership,
  // Pro, step-up and a signature as its route says
  "POST /v1/auth/step-up/verify": "session",
  "POST /v1/auth/signout-others": "session",
  "POST /v1/share/calls/lookup": "session",
  "POST /v1/share/calls/claim": "session",
  "POST /v1/share/calls/wait": "session",
  "POST /v1/share/calls/put": "session",
  "POST /v1/share/calls/release": "session",
  "POST /v1/share/clear": "session",
  "POST /v1/share/records/pull": "session",
  "POST /v1/share/records/push": "session",
  "POST /v1/share/homes/set": "session",
  "POST /v1/share/devices/list": "session",
  "POST /v1/share/devices/remove": "session",
  "POST /v1/share/start-over": "session",
  "POST /v1/share/pair/open": "session",
  "POST /v1/share/pair/join": "session",
  "POST /v1/share/pair/msg": "session",
  "POST /v1/share/pair/wait": "session",
  "POST /v1/share/pair/commit": "session",
} as const;

/**
 * Plan 308: on a relay answer, what Terno's server suggests (the SDKs ignore it): `upgrade` once the account's AI this
 * month has passed its tier's prompt amount and a higher tier is offered.
 */
export const RELAY_HINT_HEADER = "x-terno-hint";
/** …and beside it, when this month's AI allowance renews (ms), so the app can say until when AI would stop */
export const RELAY_HINT_UNTIL_HEADER = "x-terno-hint-until";
