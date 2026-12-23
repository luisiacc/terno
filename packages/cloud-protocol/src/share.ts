import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { z } from "zod";
import { fromBase64Url } from "./base64url";

/**
 * Plan 320 §2–5: what devices and the account's share object say to each other (`/v1/share/*`), and the auth routes the
 * substrate adds. Requests are strict (the Worker refuses a field it doesn't know); responses strip what they don't
 * know, so the server can add a field without breaking an older app. Binary fields travel base64url without padding.
 */

// ---- constants (plan 320 §2.1, §3.3, §4.3, §5.2) ----

/** a claim holds its key this long: the task's 100 s deadline and 10 s more, never renewed */
export const LEASE_MS = 110_000;
/** a held `calls/wait` or `pair/wait` answers within this (inside CloudClient's 15 s timeout) */
export const WAIT_MS = 10_000;
/** a background task waits on another device's lease at most this long, in total */
export const SHARE_CAP_MS = 120_000;
/** a sealed record or a sealed answer, at most (bytes of ciphertext, before base64url) */
export const RECORD_MAX_BYTES = 128 * 1024;
export const ANSWER_MAX_BYTES = 128 * 1024;
/** a request body: an ordinary push, and a `seedFamily` push carrying a family's whole set */
export const PUSH_MAX_BYTES = 2 * 1024 * 1024;
export const SEED_PUSH_MAX_BYTES = 8 * 1024 * 1024;
/** any other share request's body */
export const SHARE_BODY_MAX_BYTES = 256 * 1024;
export const PUSH_MAX_RECORDS = 500;
export const SEED_PUSH_MAX_RECORDS = 10_000;
/** the object refuses a record whose clock is further than this past its own time (`409 clock`) */
export const CLOCK_SKEW_MAX_MS = 5 * 60_000;
/** an open pairing lives this long, one try per code */
export const PAIR_TTL_MS = 5 * 60_000;
/** a sign-in code verified for this session counts as step-up this long */
export const STEP_UP_MS = 10 * 60_000;
/** §4.7: a join lives a day; at most this many live per account; one member at a time holds it this long (the soft claim) */
export const JOIN_TTL_MS = 24 * 60 * 60_000;
export const JOINS_MAX = 3;
export const JOIN_CLAIM_MS = 15_000;
/** §4.7 item 8: the recovery lock after a lost-or-stolen removal or a Start over */
export const RECOVERY_LOCK_MS = 7 * 24 * 60 * 60_000;
/** §4.7 item 1: a knock's `join/pending` holds while a code went out or was used this recently */
export const KNOCK_WINDOW_MS = 2 * 60_000;
/** a pull answers at most this many records, and stops adding them past this many bytes of ciphertext */
export const PULL_PAGE_RECORDS = 1_000;
export const PULL_PAGE_BYTES = 4 * 1024 * 1024;
/** what one pull may name: the device's `holds` tokens (and "" for records of no account), address tokens, kinds */
export const PULL_MAX_HOLDS = 64;
export const PULL_MAX_ADDRS = 64;
export const PULL_MAX_KINDS = 64;
/** devices listed at most (there's no cap on members; this only bounds a response) */
export const DEVICES_MAX = 1_000;

/** §3.3: the account's bounds, enforced by the object */
export const SHARE_BOUNDS = {
  records: 250_000,
  recordBytes: 100 * 1024 * 1024,
  answerBytes: 64 * 1024 * 1024,
  putsPerDay: 20_000,
  callsPerHour: 5_000,
  waiters: 200,
  failedPairingsPerDay: 10,
  /**
   * §4.7 (the code review, A8): a joiner's own cancellations a day, per install; past them its `join/ask` is refused.
   * They never spend the account's failed pairings: only a member's verified evidence does.
   */
  joinCancelsPerInstallPerDay: 6,
  /** the device's own guard: lookups, claims and puts a day, past which it runs unshared until midnight */
  deviceCallsPerDay: 50_000,
  /** expired rows are swept in pages of this many */
  sweepPage: 1_000,
  /**
   * Plan 475 stage 5: the Terno calendar's records have room of their own, apart from the totals above, so its events
   * never push mail's thread records out: past it a push is refused (`calendar_full`) and nothing of it is written.
   */
  calendarRecords: 50_000,
  calendarBytes: 16 * 1024 * 1024,
} as const;

/** Plan 475 stage 5: the Terno calendar's record kinds (its calendars' and events' revisions, each device's acknowledgement) */
export const CALENDAR_RECORD_KINDS = ["cal", "calEvent", "calAck"] as const;
export const isCalendarKind = (kind: string): boolean => (CALENDAR_RECORD_KINDS as readonly string[]).includes(kind);

const DAY = 24 * 60 * 60_000;
/** §3.3: expiry */
export const ANSWER_TTL_MS = 35 * DAY;
export const DONE_TTL_MS = 35 * DAY;
export const ACT_TTL_MS = 120 * DAY;
/** records are kept this long after the account last used them under Pro */
export const PRO_RETENTION_MS = 180 * DAY;
/** plan 321 §5: a home that hasn't confirmed for this long may be taken over; a replaced home's sends end an hour after its last confirmation */
export const HOME_STALE_MS = DAY;
export const HOME_HOLD_MS = 60 * 60_000;
/** plan 371 §2: a claimed send with no report this long after its claim reads as `unknown` (never granted again) */
export const SEND_CLAIM_LAPSE_MS = 10 * 60_000;
/** plan 371: a send's row is kept this long after its time, its claim or its outcome, then swept */
export const SENDS_KEEP_MS = 30 * DAY;
/** plan 371: the sends one `sends/status` names at most */
export const SENDS_STATUS_MAX = 64;
/** plan 371 revision 7: the sealed outcome a report carries (its reason or Message-ID, padded), at most */
export const SEND_OUTCOME_MAX_BYTES = 512;

// ---- framing and signatures (plan 320 §1.2, §4.2) ----

const utf8 = new TextEncoder();

/**
 * Length-prefixed concatenation: each part is a 4-byte big-endian length, then its bytes. Strings are UTF-8 as given (no
 * Unicode normalization); numbers are non-negative safe integers, framed as their decimal string ("12"), so a number and
 * its decimal string frame alike: a field is always one or the other.
 */
export function frame(...parts: (string | Uint8Array | number)[]): Uint8Array {
  const encoded = parts.map((p) => {
    if (p instanceof Uint8Array) return p;
    if (typeof p === "number") {
      if (!Number.isSafeInteger(p) || p < 0) throw new RangeError("frame: a number must be a non-negative safe integer");
      return utf8.encode(String(p));
    }
    return utf8.encode(p);
  });
  const out = new Uint8Array(encoded.reduce((n, b) => n + 4 + b.length, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const b of encoded) {
    view.setUint32(at, b.length);
    out.set(b, at + 4);
    at += 4 + b.length;
  }
  return out;
}

/** the share routes, by their path under `/v1/share/` (also the `<route>` a signature names) */
export const SHARE_ROUTES = [
  "calls/lookup", "calls/claim", "calls/wait", "calls/put", "calls/release", "clear",
  "records/pull", "records/push", "homes/set", "devices/list", "devices/remove", "start-over",
  "pair/open", "pair/join", "pair/msg", "pair/wait", "pair/commit", "pair/cancel", "pair/code",
  "join/ask", "join/pending", "join/wait", "join/answer", "join/decline", "join/done", "join/cancel", "bootstrap",
  "sends/set", "sends/claim", "sends/report", "sends/status",
  "alert",
] as const;
export type ShareRoute = (typeof SHARE_ROUTES)[number];
export const sharePath = (route: ShareRoute) => `/v1/share/${route}` as const;

/**
 * Plan 320, the one-code design (A): what a new device without a session reaches with its install credential, for the
 * code join it asked with its sign-in code (`/v1/auth/code { device }`) and only that join's pairing, as
 * `{ email, joinId, body }`. The object enforces the binding.
 */
export const DEVICE_ROUTES = ["pair/join", "pair/msg", "pair/wait", "pair/cancel", "join/cancel"] as const satisfies readonly ShareRoute[];
export type DeviceRoute = (typeof DEVICE_ROUTES)[number];
export const devicePath = (route: DeviceRoute) => `/v1/auth/device/${route}` as const;
export const deviceCallRequest = z.strictObject({ email: z.string().trim().toLowerCase().email().max(320), joinId: z.string().regex(/^[A-Za-z0-9_-]{22}$/), body: z.unknown() });

/** §4.2: every write that could destroy something carries a signature under the epoch's key */
export const SHARE_SIGNED_ROUTES = [
  "calls/put", "clear", "records/push", "homes/set", "pair/open", "pair/commit", "join/answer", "join/decline", "join/done", "join/cancel",
  // plan 371 revision 1: every route of a shared send, its status too (who may read when a message of the person's went)
  "sends/set", "sends/claim", "sends/report", "sends/status",
  // plan 540 stage 3: what a phone shows on its lock screen
  "alert",
] as const satisfies readonly ShareRoute[];
export type ShareSignedRoute = (typeof SHARE_SIGNED_ROUTES)[number];
/**
 * §4.4 (the post-quantum review, A4): a request that starts an epoch (Start over, a lost-or-stolen removal) is signed
 * under the verify key it registers, over the same message with the new epoch: proof that the caller holds that key, as
 * the bootstrap's is. Step-up is still what allows it; a plain removal starts nothing and isn't signed.
 */
export const SHARE_NEW_KEY_ROUTES = ["start-over", "devices/remove", "bootstrap"] as const satisfies readonly ShareRoute[];
export type ShareNewKeyRoute = (typeof SHARE_NEW_KEY_ROUTES)[number];
/** every route a signature can name */
export type ShareSigRoute = ShareSignedRoute | ShareNewKeyRoute;
/** the header carrying it: base64url of the hybrid signature (`SHARE_SIG_BYTES`) over `signedMessage` of the exact request body bytes */
export const SHARE_SIG_HEADER = "x-terno-sig";

/**
 * §4.2, post-quantum (2026-12-08): the epoch's verify key is Ed25519's public key then ML-DSA-65's (FIPS 204), and a
 * request's signature is Ed25519's then ML-DSA-65's over the same message, each at its fixed size. The object needs
 * both to verify, so a forger has to break Ed25519 and ML-DSA alike.
 */
export const ED25519_PUBLIC_BYTES = 32;
export const ED25519_SIG_BYTES = 64;
export const ML_DSA65_PUBLIC_BYTES = 1952;
export const ML_DSA65_SIG_BYTES = 3309;
export const SHARE_VERIFY_KEY_BYTES = ED25519_PUBLIC_BYTES + ML_DSA65_PUBLIC_BYTES;
export const SHARE_SIG_BYTES = ED25519_SIG_BYTES + ML_DSA65_SIG_BYTES;
/** the header's exact length (base64url, no padding): any other is refused before it's decoded (the post-quantum review, G9) */
export const SHARE_SIG_TEXT_LENGTH = Math.floor(SHARE_SIG_BYTES / 3) * 4 + (SHARE_SIG_BYTES % 3 ? (SHARE_SIG_BYTES % 3) + 1 : 0);

/** WebCrypto wants bytes on an ArrayBuffer of their own (copied only when they aren't) */
const own = (u: Uint8Array): Uint8Array<ArrayBuffer> => (u.buffer instanceof ArrayBuffer ? (u as Uint8Array<ArrayBuffer>) : new Uint8Array(u));

/**
 * What a signature covers: the route, epoch and install bound in, so it can't be replayed on another (§4.2), and the
 * body's SHA-512. The digest is WebCrypto's, off the event loop on both sides: Ed25519 over an 8 MiB seed push itself
 * held a Mac's backend for 200 ms (plan 320's substrate review, A14). v2: the hybrid signature (a v1 one never verifies).
 * SHA-512, not SHA-256 (the post-quantum review, G5): FIPS 204's guidance wants a pre-hash at least as collision
 * resistant as the parameter set (192 bits for ML-DSA-65); v2 never shipped, so it changed in place.
 */
export async function signedMessage(route: ShareSigRoute, epoch: number, installId: string, body: Uint8Array): Promise<Uint8Array> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-512", own(body)));
  return frame(`terno/sig/${route}/v2`, epoch, installId, digest);
}

/**
 * The object's check: `sig` is the header's value, `verifyKey` the epoch's hybrid key. Ed25519 through WebCrypto first
 * (native, and it refuses most forgeries cheaply), then ML-DSA-65 through noble (workerd has no ML-DSA in WebCrypto; about
 * 2 ms over the few dozen bytes of `signedMessage`, once per signed request). False on anything malformed.
 */
export async function verifySharedSignature(verifyKey: Uint8Array, sig: string | null, route: ShareSigRoute, epoch: number, installId: string, body: Uint8Array): Promise<boolean> {
  if (sig === null || sig.length !== SHARE_SIG_TEXT_LENGTH || verifyKey.length !== SHARE_VERIFY_KEY_BYTES) return false;
  const sigBytes = fromBase64Url(sig);
  if (!sigBytes || sigBytes.length !== SHARE_SIG_BYTES) return false;
  try {
    const message = own(await signedMessage(route, epoch, installId, body));
    const edKey = await crypto.subtle.importKey("raw", own(verifyKey.slice(0, ED25519_PUBLIC_BYTES)), { name: "Ed25519" }, false, ["verify"]);
    if (!(await crypto.subtle.verify({ name: "Ed25519" }, edKey, own(sigBytes.slice(0, ED25519_SIG_BYTES)), message))) return false;
    return ml_dsa65.verify(sigBytes.subarray(ED25519_SIG_BYTES), message, verifyKey.subarray(ED25519_PUBLIC_BYTES));
  } catch {
    return false;
  }
}

// ---- the hybrid clock's wire form (§5.2) ----

/**
 * A hybrid logical clock as one string that sorts as the clock does: wall time (ms, 15 digits), a counter (6 digits),
 * the install id that wrote it. Compared as plain strings by the object and by devices.
 */
export const HLC_RE = /^(\d{15}):(\d{6}):([A-Za-z0-9_-]{8,64})$/;
export const HLC_COUNTER_MAX = 999_999;
export type HlcParts = { wall: number; counter: number; installId: string };

export function formatHlc({ wall, counter, installId }: HlcParts): string {
  return `${String(wall).padStart(15, "0")}:${String(counter).padStart(6, "0")}:${installId}`;
}

export function parseHlc(hlc: string): HlcParts | null {
  const m = HLC_RE.exec(hlc);
  return m ? { wall: Number(m[1]), counter: Number(m[2]), installId: m[3]! } : null;
}

export const compareHlc = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** the object's rule: a clock more than CLOCK_SKEW_MAX_MS past its time is refused, and the device restamps it */
export const hlcTooFar = (hlc: string, serverTime: number): boolean => (parseHlc(hlc)?.wall ?? Infinity) > serverTime + CLOCK_SKEW_MAX_MS;

// ---- field shapes ----

const b64 = (maxBytes: number) => z.string().max(Math.ceil(maxBytes / 3) * 4).regex(/^[A-Za-z0-9_-]*$/);
/** 32 bytes (an HMAC, a key, a token), base64url */
const b32 = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
/** Plan 487: a decimal sequence on a change, an empty frame when the server ends the subscription. */
export const liveRecord = (kind: string) => kind === "act" || kind === "needsYou" || kind === "reminder";
export const PHONE_PATH = "/v1/share/phone";
export const phoneTarget = z.object({ token: z.string().regex(/^(?:[a-f0-9]{2}){16,256}$/), sandbox: z.boolean() }).strict();
export type PhoneTarget = z.infer<typeof phoneTarget>;
/** plan 540 stage 3: notices one report names at most, and the mailboxes a phone may want alerts for */
export const NOTICES_MAX = 64;
export const phoneRequest = z.union([
  // plan 540: epoch 0 is a phone alone, before the account has set up any device. `alerts`: the mailboxes another
  // device may alert it about (absent or empty: none), as this phone's own switches have it
  z.object({ target: phoneTarget.nullable(), epoch: z.number().int().nonnegative(), alerts: z.array(b32).max(64).optional() }).strict(),
  z.object({ status: z.literal(true) }).strict(),
  // plan 540 stage 3: notices this phone said by itself, so no other device's alert repeats them
  z.object({ said: z.array(b32).min(1).max(NOTICES_MAX) }).strict(),
]);
export const phoneResponse = z.object({ registered: z.boolean(), delivered: z.boolean() });
export const LIVE_PATH = "/v1/share/live";
export const LIVE_PROTOCOL = "terno-live-v1";
export const liveTicket = b32;
export const liveTicketResponse = z.object({ ticket: liveTicket });
/** an epoch's hybrid verify key (`SHARE_VERIFY_KEY_BYTES`), base64url */
const verifyKeyB64 = z.string().length(Math.ceil((SHARE_VERIFY_KEY_BYTES * 4) / 3)).regex(/^[A-Za-z0-9_-]*$/);
const id = z.string().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/);
const ms = z.number().int().nonnegative();
const epoch = z.number().int().min(1);
/** a record kind: a descriptive value the object reads as unknown when it doesn't know it (plan 267); never contains "/" */
export const recordKindSchema = z.string().regex(/^[a-z][A-Za-z0-9._-]{0,31}$/);
/** a seeded family (plan 320 §5.4) */
export const seedFamilySchema = z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/);
/** a `holds` token, or "" for records of no account */
export const holdsSchema = z.union([b32, z.literal("")]);
export const hlcSchema = z.string().max(87).regex(HLC_RE);

/** §2.1: every share response carries the object's time (the clock's offset), the cache generation, the records `seq` and the epoch */
export const shareMeta = z.object({
  time: ms,
  gen: z.number().int().nonnegative(),
  seq: z.number().int().nonnegative(),
  epoch: z.number().int().nonnegative(),
  /** §4.7 item 7: raised whenever a device is added; a member that sees it rise reads the list (absent: an older server) */
  devicesRev: z.number().int().nonnegative().optional(),
  /** §4.7 item 1: live joins no member has answered */
  joins: z.number().int().nonnegative().optional(),
});
export type ShareMeta = z.infer<typeof shareMeta>;

// ---- the call cache (§2.1) ----

export const callsLookupRequest = z.strictObject({ key: b32 });
const hit = z.object({ state: z.literal("hit"), ct: b64(ANSWER_MAX_BYTES) });
const held = z.object({ state: z.literal("held"), until: ms });
export const callsLookupResponse = shareMeta.and(z.discriminatedUnion("state", [hit, z.object({ state: z.literal("miss") }), held]));
export type CallsLookupResponse = z.infer<typeof callsLookupResponse>;

/** `attempt`: random per local task attempt, so a resend whose answer was lost gets its own grant back */
export const callsClaimRequest = z.strictObject({ key: b32, attempt: id });
/** a grant's generation is the response's `gen`, which `calls/put` names */
export const callsClaimResponse = shareMeta.and(z.discriminatedUnion("state", [hit, z.object({ state: z.literal("granted"), lease: id }), held]));
export type CallsClaimResponse = z.infer<typeof callsClaimResponse>;

export const callsWaitRequest = z.strictObject({ key: b32 });
export const callsWaitResponse = shareMeta.and(z.discriminatedUnion("state", [hit, held, z.object({ state: z.literal("free") })]));
export type CallsWaitResponse = z.infer<typeof callsWaitResponse>;

/** signed; write-once, stored only for the current unexpired lease and the current generation (else `409 stale`) */
export const callsPutRequest = z.strictObject({ epoch, key: b32, lease: id, gen: z.number().int().nonnegative(), ct: b64(ANSWER_MAX_BYTES) });
export const callsReleaseRequest = z.strictObject({ key: b32, lease: id });
/** signed: Clear AI data, against the generation the device saw; answered with the new one */
export const shareClearRequest = z.strictObject({ epoch, gen: z.number().int().nonnegative() });
// put, release and clear answer with `shareMeta` alone

// ---- records (§5) ----

/** `thread`: 0 not a thread record, 1 a machine's decision, 2 the person's (eviction order) */
const recordShape = {
  id: b32,
  kind: recordKindSchema,
  holds: holdsSchema,
  hlc: hlcSchema,
  ct: b64(RECORD_MAX_BYTES),
  expires: ms.optional(),
  thread: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
};
export const wireRecord = z.strictObject(recordShape);
export type WireRecord = z.infer<typeof wireRecord>;

const cursorShape = { holds: holdsSchema, after: z.number().int().nonnegative() };
export const pullCursor = z.strictObject(cursorShape);
export type PullCursor = z.infer<typeof pullCursor>;

/**
 * Pulls the records of the kinds named, after each `holds` cursor, and the homes of the address tokens named. Teaching a
 * build a kind is an ordinary pull naming only that kind with cursors from 0, kept apart by the device (§5.1).
 */
export const recordsPullRequest = z.strictObject({
  kinds: z.array(recordKindSchema).min(1).max(PULL_MAX_KINDS),
  cursors: z.array(pullCursor).min(1).max(PULL_MAX_HOLDS),
  addrs: z.array(b32).max(PULL_MAX_ADDRS).optional(),
});

/**
 * plan 321 §5: a mail account's forward home, by its address token; `activeAfter`, when it may send (its take's answer).
 * `rev` (the final review's G1): the row's revision, from one counter of the object's that every change to any home
 * bumps, so a device never takes an older view (a pull begun before a move, a release or a confirmation) over a newer
 * one. Absent from an older server.
 */
export const homeView = z.object({
  token: b32,
  installId: id.nullable(),
  released: z.boolean(),
  homeSeenAt: ms.nullable(),
  sentThrough: ms.nullable(),
  activeAfter: ms,
  rev: z.number().int().nonnegative().optional(),
});
export type HomeView = z.infer<typeof homeView>;

/**
 * A page: the records, every named cursor moved (one with nothing left goes to the object's `seq`), whether any
 * `holds` has more, and the homes asked for.
 */
export const recordsPullResponse = shareMeta.and(
  z.object({
    records: z.array(z.object(recordShape)).max(PULL_PAGE_RECORDS),
    cursors: z.array(z.object(cursorShape)).max(PULL_MAX_HOLDS),
    pushEligible: z.boolean().optional(),
    listening: z.array(b32).max(PULL_MAX_HOLDS).optional(),
    /** plan 540 stage 3: the account's other phones that want alerts, each with which of the mailboxes asked for */
    alerting: z.array(z.object({ install: id, holds: z.array(b32).max(PULL_MAX_HOLDS) })).max(DEVICES_MAX).optional(),
    renewMail: z.number().int().positive().optional(),
    more: z.boolean(),
    homes: z.array(homeView).max(PULL_MAX_ADDRS),
  }),
);
export type RecordsPullResponse = z.infer<typeof recordsPullResponse>;

/**
 * Signed. Newest clock wins per id; one older than the stored record is dropped quietly (it arrives in a pull). A clock
 * past the object's time + CLOCK_SKEW_MAX_MS refuses the whole push (`409 clock` with `time`). With `seedFamily`, the
 * records and the family's seeded mark are written in one transaction, or nothing (`409 already_seeded`).
 */
export const recordsPushRequest = z
  .strictObject({ epoch, records: z.array(wireRecord).min(1).max(SEED_PUSH_MAX_RECORDS), seedFamily: seedFamilySchema.optional() })
  .refine((p) => p.seedFamily !== undefined || p.records.length <= PUSH_MAX_RECORDS, { message: "records_max", path: ["records"] });
/** `written`: how many of the records moved `seq` on (an older clock's is dropped); absent from an older server */
export const recordsPushResponse = shareMeta.and(z.object({ written: z.number().int().nonnegative().optional() }));
export type RecordsPushResponse = z.infer<typeof recordsPushResponse>;

// ---- homes (plan 321 §5) ----

/**
 * Signed. `confirm`: the home reports, after a settled sync pass, the receive time up to which it has sent or cancelled
 * everything. `move`: the home hands itself to another member (its own release: the new home sends at once). `take`:
 * the caller becomes the home, replacing `replaces` (null: there's none), accepted only if that home hasn't confirmed
 * for HOME_STALE_MS, released it or was removed (else `409 home_active` with `until`; also when `replaces` isn't the
 * home there now). `release`: the home lets go. `confirm` and `release` need no Pro (a lapse changes nothing for
 * forwards: the home keeps its hour; nobody can take it meanwhile). A `confirm`, `move` or `release` from a device that isn't
 * the home changes nothing and is answered with the home as it is, so the device sees it isn't the home.
 */
export const homesSetRequest = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("confirm"), epoch, token: b32, sentThrough: ms }),
  z.strictObject({ op: z.literal("move"), epoch, token: b32, to: id }),
  z.strictObject({ op: z.literal("take"), epoch, token: b32, replaces: id.nullable() }),
  z.strictObject({ op: z.literal("release"), epoch, token: b32 }),
]);
export type HomesSetRequest = z.infer<typeof homesSetRequest>;
/**
 * The home now; the one it replaced (its last confirmation and sent-through time, to split the mail by); and when the
 * new home may send: at once after the old home's own release, else its last confirmation plus HOME_HOLD_MS. Both are
 * kept with the assignment: a take resent by the home it made (its answer lost) gets them again, never "at once".
 */
export const homesSetResponse = shareMeta.and(
  z.object({
    home: homeView,
    // `released` (the final review's G8): whether the home replaced had let go (the split starts at its release then)
    previous: z.object({ installId: id, homeSeenAt: ms.nullable(), sentThrough: ms.nullable(), released: z.boolean().optional() }).nullable(),
    activeAfter: ms,
  }),
);
export type HomesSetResponse = z.infer<typeof homesSetResponse>;

// ---- shared scheduled sends (plan 371 §2) ----

/** a shared send's id: 16 random bytes, base64url (the scheduling device's sync id for the draft's send) */
export const sendIdSchema = z.string().regex(/^[A-Za-z0-9_-]{22}$/);
/**
 * Where a shared send stands. Only forward: `scheduled` ─claim→ `claimed` ─report→ `sent` | `givenBack`; `cancelled`
 * from `scheduled` alone, and so is `local` (its scheduling device took it back to send alone, Astra's review 4). A claim
 * with no report for SEND_CLAIM_LAPSE_MS reads as `unknown`: never granted again, and the holder's late report still
 * settles it (revision 4). `expired` is never kept: a first put the object can't tell from one whose row it swept
 * already (Astra's review 1) is answered so, and nothing is made of it.
 */
export const SEND_STATES = ["scheduled", "claimed", "sent", "givenBack", "unknown", "cancelled", "local", "expired"] as const;
export type SendState = (typeof SEND_STATES)[number];
/**
 * A send as the object keeps it: its revision and time, its state, who claimed it, and the outcome sealed under the
 * epoch's key (revision 7: the reason or the Message-ID, never in clear).
 */
export const sendView = z.object({
  sendId: sendIdSchema,
  revision: z.number().int().nonnegative(),
  sendAt: ms,
  state: z.enum(SEND_STATES),
  holder: id.nullable().optional(),
  /** while `claimed`: when, on the object's clock (it reads `unknown` SEND_CLAIM_LAPSE_MS later, Astra's review 15) */
  claimedAt: ms.optional(),
  sealed: b64(SEND_OUTCOME_MAX_BYTES).optional(),
});
export type SendView = z.infer<typeof sendView>;

/**
 * Signed. `put`: the scheduling device's revision and time (rescheduling raises the revision); taken only while the send
 * is `scheduled` and the revision isn't older than the object's. `mintedAt` (Astra's review 1): when the send's id was
 * minted, on the object's clock; a first put (or `local`) SENDS_KEEP_MS after it is answered `expired`, since its row
 * may have been swept already. `cancel` (no Pro needed): from `scheduled`, final, and kept even before any put arrived, so a late put
 * never brings it back. `local` (no Pro needed, Astra's review 4): the scheduling device takes it back to send alone,
 * from `scheduled`, final, the same device's repeat taken again; a cancel before it wins. `applied` false: the send as it
 * is answers (the device never assumes its own edit won: revision 2).
 */
export const sendsSetRequest = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("put"), epoch, sendId: sendIdSchema, revision: z.number().int().positive(), sendAt: ms, mintedAt: ms }),
  z.strictObject({ op: z.literal("cancel"), epoch, sendId: sendIdSchema }),
  z.strictObject({ op: z.literal("local"), epoch, sendId: sendIdSchema, mintedAt: ms }),
]);
export type SendsSetRequest = z.infer<typeof sendsSetRequest>;
export const sendsSetResponse = shareMeta.and(z.object({ send: sendView, applied: z.boolean() }));
export type SendsSetResponse = z.infer<typeof sendsSetResponse>;

/**
 * Signed. Granted only at or after `sendAt` on the object's clock, for its revision, to a member, once: the same install
 * and `attempt` while it's claimed is granted again (a lost answer is never read as taken). `early`: try at `sendAt`;
 * `refused`: the send as it is (another holder, cancelled, finished, or another revision); `gone`: the object has no
 * such send (its put never arrived).
 */
export const sendsClaimRequest = z.strictObject({ epoch, sendId: sendIdSchema, revision: z.number().int().positive(), attempt: id });
export const sendsClaimResponse = shareMeta.and(
  z.discriminatedUnion("result", [
    z.object({ result: z.literal("granted") }),
    z.object({ result: z.literal("early"), sendAt: ms }),
    z.object({ result: z.literal("refused"), send: sendView }),
    z.object({ result: z.literal("gone") }),
  ]),
);
export type SendsClaimResponse = z.infer<typeof sendsClaimResponse>;

/**
 * Signed, no Pro needed (revision 1: a lapse between the claim and the report never strands a send that went). Only the
 * claim's holder and attempt, from `claimed` or `unknown`; repeating the same outcome is the same success. Another
 * holder or outcome: `409 stale`.
 */
export const sendsReportRequest = z.strictObject({ epoch, sendId: sendIdSchema, attempt: id, outcome: z.enum(["sent", "givenBack"]), sealed: b64(SEND_OUTCOME_MAX_BYTES) });
export const sendsReportResponse = shareMeta.and(z.object({ send: sendView }));
export type SendsReportResponse = z.infer<typeof sendsReportResponse>;

/** Signed, no Pro needed: the sends named as the object keeps them (one it doesn't have is left out). */
export const sendsStatusRequest = z.strictObject({ epoch, sendIds: z.array(sendIdSchema).min(1).max(SENDS_STATUS_MAX) });
export const sendsStatusResponse = shareMeta.and(z.object({ sends: z.array(sendView).max(SENDS_STATUS_MAX) }));
export type SendsStatusResponse = z.infer<typeof sendsStatusResponse>;

// ---- devices and epochs (§4.4) ----

/** `since`: a member's last acknowledged `devicesRev`; the added events after it come back (§4.7 item 7, A1) */
export const devicesListRequest = z.strictObject({ since: z.number().int().nonnegative().optional() });
/** §4.7 item 7 (the code review, A1): the newest added events the object keeps (kept across unpairing) */
export const ADDED_EVENTS_MAX = 64;
/**
 * A non-member with step-up sees only when each was added and last seen (no install ids). An account with no share
 * object (none set up yet, or deleted after Pro ended) answers `initialized: false` and epoch 0; every other route but
 * the bootstrap is then `410 share_gone`.
 */
export const devicesListResponse = shareMeta.and(
  z.object({
    member: z.boolean(),
    initialized: z.boolean(),
    devices: z.array(z.object({ installId: id.optional(), addedAt: ms, seenAt: ms.nullable() })).max(DEVICES_MAX),
    /**
     * a member's: each install that the epoch's root was handed to (an answer posted, a commit, an admission) after
     * `since`, by its `devicesRev`; kept when that install leaves again, so a device that took the root and stopped, or
     * joined and unpaired, is still announced (the code review, A1)
     */
    added: z.array(z.object({ rev: z.number().int().positive(), installId: id, at: ms })).max(ADDED_EVENTS_MAX).optional(),
  }),
);
export type DevicesListResponse = z.infer<typeof devicesListResponse>;

/** an epoch change re-keys `homes`: each old address token the starter can map, to its new one; the rest are deleted */
const homesRekey = z.array(z.strictObject({ from: b32, to: b32 })).max(PULL_MAX_ADDRS * 4);
/**
 * Starting an epoch: the epoch it starts (the current + 1, so the device stores its key under that name before the
 * call) and its verify key; idempotent on the verify key. Records and seeded marks go with the old epoch; the starter
 * seeds again with `records/push`.
 */
const newEpoch = z.strictObject({ epoch, verifyKey: verifyKeyB64, homes: homesRekey.optional() });
/** member with step-up; `lostOrStolen` also starts a new epoch with the remover alone */
export const devicesRemoveRequest = z.strictObject({ installId: id, lostOrStolen: newEpoch.optional() });
/** the response's `epoch` is the account's after it (the new one, for a lost-or-stolen removal) */
export const devicesRemoveResponse = shareMeta;
/** member or non-member with step-up: a new epoch with this device alone */
export const startOverRequest = newEpoch;
export const startOverResponse = shareMeta;

// ---- pairing (§4.3) ----

export const PAIR_NONCE_BYTES = 16;
const nonce = z.string().regex(/^[A-Za-z0-9_-]{22}$/);
/**
 * The pairing's messages in order, and who sends each: N (the joiner) is CPace's initiator. Hybrid (post-quantum,
 * 2026-12-08): `ya` is N's CPace share then its ML-KEM-768 encapsulation key, `yb` O's share then its ciphertext to that
 * key; the confirmations are 32-byte MACs, N's first: O sends its own only once N's checked out (the post-quantum
 * review, A1/G1), so a joiner that doesn't know the code never gets one.
 */
export const PAIR_STEPS = ["ya", "yb", "confirmN", "confirmO"] as const;
/** the largest message: a 32-byte share and ML-KEM-768's 1,184-byte encapsulation key */
export const PAIR_MSG_MAX_BYTES = 32 + 1184;
export type PairStep = (typeof PAIR_STEPS)[number];
export const PAIR_STEP_SENDER: Readonly<Record<PairStep, "opener" | "joiner">> = { ya: "joiner", yb: "opener", confirmO: "opener", confirmN: "joiner" };

/**
 * Signed. A member opens a pairing; the first time (`bootstrap`, with step-up) the same call sets the account up at
 * epoch 1 with `verifyKey` and this device its only member, signed by that key (a repeat with the same key succeeds;
 * another is `409 already_initialized`). Never the code.
 */
export const pairOpenRequest = z.union([
  // §4.7 item 5: for a code-mode join (`joinId`); `takeOver`: "Show code here" ends another member's pairing for it
  z.strictObject({ epoch, pairingId: id, nO: nonce, joinId: nonce.optional(), takeOver: z.literal(true).optional() }),
  // §4.7 item 4: the account's first device, for a code-mode join; set up only at the commit
  z.strictObject({ bootstrap: z.literal(true), verifyKey: verifyKeyB64, pairingId: id, nO: nonce, joinId: nonce }),
]);
export const pairOpenResponse = shareMeta.and(z.object({ until: ms }));

/** the install bound to a code-mode join joins that join's pairing (`joinId`), which binds it to that install */
export const pairJoinRequest = z.strictObject({ nN: nonce, joinId: nonce.optional() });
/** `accountId`: to a device joining before it has a session (the one-code design), for CPace's binding */
export const pairJoinResponse = shareMeta.and(z.object({ pairingId: id, nO: nonce, installO: id, until: ms, accountId: id.optional() }));
export type PairJoinResponse = z.infer<typeof pairJoinResponse>;

/** a pairing message, accepted only as the next step from its sender (anything else ends the pairing) */
const msgShape = { step: z.enum(PAIR_STEPS), data: b64(PAIR_MSG_MAX_BYTES) };
export const pairMsgRequest = z.strictObject({ pairingId: id, ...msgShape });
export const pairMsgResponse = shareMeta;
export type PairMsg = { step: PairStep; data: string };

/** holds up to WAIT_MS for anything past the first `after` messages */
export const pairWaitRequest = z.strictObject({ pairingId: id, after: z.number().int().min(0).max(PAIR_STEPS.length) });
export const pairWaitResponse = shareMeta.and(
  z.object({
    state: z.enum(["open", "joined", "committed", "ended"]),
    /** once joined, for the opener */
    installN: id.optional(),
    nN: nonce.optional(),
    msgs: z.array(z.object(msgShape)).max(PAIR_STEPS.length),
    /** once committed, for the joiner, with the epoch's registered verify key (checked against `R` before it's kept, A13) */
    commit: z.object({ epoch, sealed: b64(128), verifyKey: verifyKeyB64 }).optional(),
    until: ms,
  }),
);
export type PairWaitResponse = z.infer<typeof pairWaitResponse>;

/** signed, by the opener, only after N's confirmation checked out: adds N to the epoch's devices (an upsert) */
export const pairCommitRequest = z.strictObject({ epoch, pairingId: id, installN: id, sealed: b64(128) });
export const pairCommitResponse = shareMeta;

/**
 * Cancel, on either side: the opener or the bound joiner ends the pairing at once (the other side's wait hears
 * `ended`). It counts as a failed try only once a joiner was bound. No Pro needed; a pairing that already ended or was
 * committed answers the same, so a resend is harmless; anyone else, or one swept away, is `404 pairing_gone`.
 */
export const pairCancelRequest = z.strictObject({ pairingId: id });
/**
 * Plan 320 (owner, 2026-12-08: the code on every device): the opener leaves its code sealed under the epoch's key
 * (`pairingId`, `sealed`), and every other member reads it for a join (`joinId`) and shows the same code. The object
 * keeps it with the pairing, can't read it, and hands it to members only, while the pairing lives.
 */
export const pairCodeRequest = z.union([z.strictObject({ pairingId: id, sealed: b64(1024) }), z.strictObject({ joinId: nonce })]);
export const pairCodeResponse = shareMeta.and(z.object({ sealed: b64(1024).optional(), pairingId: id.optional(), opener: id.optional(), until: ms.optional() }));
export const pairCancelResponse = shareMeta;

// ---- joining by signing in (§4.7) ----

/** §4.7 item 3: a hidden message's place, as the writer's connection names it (kind, then the provider's own id) */
export const joinPointer = z.strictObject({ kind: z.enum(["gmail", "imap", "graph"]), id: z.string().min(1).max(1024) });
export type JoinPointerWire = z.infer<typeof joinPointer>;
const ekB64 = z.string().length(Math.ceil((1216 * 4) / 3)).regex(/^[A-Za-z0-9_-]*$/);
const ctB64 = z.string().length(Math.ceil((1120 * 4) / 3)).regex(/^[A-Za-z0-9_-]*$/);
/** `iv ‖ frame(epoch, R) sealed ‖ tag`: well under this */
const sealedB64 = b64(128);

/**
 * Step-up (any install, a member without its key included), or a member of the previous epoch not removed after a
 * lost-or-stolen removal. `mailbox`: N's X-Wing key, its nonce, where its request is, and `proof` (kept by the object,
 * never sent back); `code`: none of those. Idempotent on `joinId`. While the recovery lock holds, `mailbox` is
 * `403 code_only` (with `until`) but for those previous members.
 */
export const joinAskRequest = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("mailbox"), joinId: nonce, nN: nonce, ek: ekB64, ptr: joinPointer, proof: b32 }),
  z.strictObject({ mode: z.literal("code"), joinId: nonce, nN: nonce }),
]);
export const joinAskResponse = shareMeta.and(z.object({ until: ms }));

/** what a member sees of a join: never `proof` (A3) */
/**
 * `pre`: a code join asked with a sign-in code by a device without a session (the one-code design, A): its code signs that
 * device in to the account. `askedAt`: when it was asked (the prompt's time).
 */
export const joinView = z.object({ joinId: nonce, installN: id, mode: z.enum(["mailbox", "code"]), nN: nonce, ek: ekB64.optional(), ptr: joinPointer.optional(), until: ms, pre: z.literal(true).optional(), askedAt: ms.optional() });
export type JoinView = z.infer<typeof joinView>;
/**
 * A member's (or, before the account is set up, any session's) look at live joins, each handed to one caller at a time
 * for JOIN_CLAIM_MS (the soft claim). `wait`: held up to WAIT_MS while a code for the account's address went out or was
 * used in the last KNOCK_WINDOW_MS. `until`: while that holds, when it ends (ask again till then).
 */
export const joinPendingRequest = z.strictObject({ wait: z.boolean().optional() });
/** up to JOINS_MAX verified joins and the account's one pre-session join */
export const joinPendingResponse = shareMeta.and(z.object({ pending: z.array(joinView).max(JOINS_MAX + 1), until: ms.optional() }));
export type JoinPendingResponse = z.infer<typeof joinPendingResponse>;

/**
 * The join's install: held up to WAIT_MS for the answer, the end, or a change from what it already `knows` (a decline,
 * a pairing opened or gone), so it never spins on what it has heard.
 */
export const joinWaitRequest = z.strictObject({ joinId: nonce, knows: z.strictObject({ declined: z.boolean(), pairing: z.boolean() }).optional() });
export const joinWaitResponse = shareMeta.and(
  z.object({
    state: z.enum(["waiting", "answered", "ended"]),
    /** a member said it can't read the request (another kind of connection) */
    declined: z.boolean().optional(),
    /** code mode: a member shows the code now */
    pairing: z.boolean().optional(),
    /** `ended` by a member's "That's not me" or a request it couldn't confirm: the joiner starts no other join by itself */
    refused: z.boolean().optional(),
    answer: z.object({ installO: id, nO: nonce, ct: ctB64, ptr: joinPointer, sealed: sealedB64, epoch, verifyKey: verifyKeyB64 }).optional(),
    until: ms,
  }),
);
export type JoinWaitResponse = z.infer<typeof joinWaitResponse>;

/**
 * Signed under the epoch's key, by a member (or the install that bootstrapped for this join), with N's `proof`. Once per
 * join: the same `answerId` again is the same success; another once one stands is `won: false` (that member deletes only
 * its own message).
 */
export const joinAnswerRequest = z.strictObject({ epoch, joinId: nonce, answerId: nonce, nO: nonce, ct: ctB64, ptr: joinPointer, proof: b32, sealed: sealedB64 });
export const joinAnswerResponse = shareMeta.and(z.object({ won: z.boolean() }));
/**
 * signed, by a member that can't read the request at its pointer; before the account is set up, unsigned (no `epoch`)
 * by another signed-in install of it (the code review, G10: the first device can't read it either)
 */
export const joinDeclineRequest = z.strictObject({ epoch: epoch.optional(), joinId: nonce });
/** signed by the joiner under the epoch's key (it holds `R`): adds it to `devices`; idempotent */
export const joinDoneRequest = z.strictObject({ epoch, joinId: nonce });
/**
 * The joiner, unsigned (its own join); a member, signed (`epoch`): "That's not me", or a binding that failed (`suspect`,
 * counted as a failed join).
 */
export const joinCancelRequest = z.strictObject({ joinId: nonce, epoch: epoch.optional(), suspect: z.boolean().optional() });
/**
 * §4.7 item 4: the account's first device, with step-up, signed under the key it registers (epoch 1), for a live
 * mailbox-mode join from another install whose `proof` it read. Sets the account up with this device its only member
 * and binds that join's answer to it; a repeat with the same key is a success.
 */
export const bootstrapRequest = z.strictObject({ joinId: nonce, proof: b32, verifyKey: verifyKeyB64 });

// ---- auth (§3.4) ----

/** verifies a sign-in code for the calling session (step-up), without minting or rotating a session */
export const stepUpVerifyRequest = z.strictObject({ code: z.string().regex(/^\d{6}$/) });
export const stepUpVerifyResponse = z.object({ until: ms, others: z.number().int().nonnegative().optional(), codeFrom: z.string().max(320).optional() });
/** `unpair`: the object also removes this device (and releases its homes) */
export const signOutRequest = z.strictObject({ unpair: z.boolean().optional() });
/** step-up: ends every other session of the account */
export const signOutOthersResponse = z.object({ ended: z.number().int().nonnegative() });

// ---- alerts (plan 540 stage 3) ----

/** what a sealed notice weighs, always (1 KB padded, the IV and the tag), so its size says nothing; a push carries 4 KB */
export const NOTICE_SEALED_BYTES = 12 + 1024 + 16;
/** alerts one phone gets in an hour, at most */
export const ALERTS_PER_HOUR = 30;
/** Apple keeps one this long for a phone that's off; a notice's id is kept a day, so it's said once */
export const ALERT_TTL_MS = 4 * 60 * 60_000;
/** signed: one phone's notice, its words sealed for it; `id` is an HMAC only the account's devices can make */
export const alertRequest = z.strictObject({ epoch, to: id, holds: b32, id: b32, ct: z.string().length(Math.ceil((NOTICE_SEALED_BYTES * 4) / 3)).regex(/^[A-Za-z0-9_-]*$/) });
export type AlertRequest = z.infer<typeof alertRequest>;
/** a descriptive value: `sent`, `said` (already, by it or another device), `unwanted`, `limited`, `failed` */
export const alertResponse = shareMeta.and(z.object({ state: z.string() }));
export type AlertResponse = z.infer<typeof alertResponse>;
