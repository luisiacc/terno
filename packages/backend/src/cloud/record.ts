import { plansResponse, type PlansResponse } from "@terno/cloud-protocol";
import type { MailStore } from "@terno/store";

/**
 * Plan 298 revision 5: what this install keeps of Terno's server, in the backend's own storage (the store's key-value
 * table, which no RPC, export or settings read hands out). Ids and states only: the install's secret, the purchase's
 * secret and the session are in the secret store.
 */
export interface CloudRecord {
  /** the server these belong to: another server's ids mean nothing there (a developer pointing a build elsewhere) */
  origin: string;
  /** registered on the first thing the user did that needed it (Get Pro, a code) */
  installId: string | null;
  /**
   * The purchases made on this install and not yet moved to a Terno account, oldest first (review #4: a checkout isn't
   * known to expire, so an older one may still be paid). Each one's proof is in the secret store (`claimSecret(id)`);
   * one goes only when the server says it's redeemed or void, or it's past `CLAIM_KEPT_MS`.
   */
  claims: Claim[];
  /** the Terno account signed in on this install, and its address (plan 320 §3.4: not necessarily the owner's) */
  accountId: string | null;
  email: string | null;
  /**
   * Plan 320 §3.4: this Mac's owner address when that account was signed in. The Mac leaves the account when its owner
   * changes from it (a Mac handed to someone else keeps neither the first person's Pro nor their key).
   */
  owner: string | null;
  /** a session is stored for it (dropped when the server refuses it or the owner changes) */
  signedIn: boolean;
  /** the signed entitlement, verified on every use (plan 85 revision 6) */
  entitlement: string | null;
  /** when the entitlement was last asked for, and whether it should be asked again at the next wake-up (a checkout or the portal) */
  refreshedAt: number;
  stale: boolean;
  /** rev. 7: the user's yes to Terno AI; plan 344: given by a purchase as Pro starts, unless they turned it off (`aiOff`) */
  aiConsent: boolean;
  /** plan 344: the user turned Terno AI off themselves: a later purchase or restore doesn't turn it back on */
  aiOff: boolean;
  /** plan 344: when Pro started from a purchase on this Mac, until its welcome is seen (0: none to show) */
  welcomeAt: number;
  /** plan 308: Terno's plans as last read, in the language asked, and when (none: the built-in Pro) */
  catalog: { lang: string; at: number; data: PlansResponse } | null;
  /**
   * plan 308: when the relay last suggested a bigger plan, and until when a dismissal keeps the suggestion away (the
   * period's end, at most 30 days). Both the signed-in account's: another account starts with neither.
   */
  hintAt: number;
  hintQuietUntil: number;
  /** when the month's AI allowance renews, as the relay last said with its hint (0: not said) */
  hintUntil: number;
  /**
   * Plan 320 §4.7 items 1–2: how many other installs of the account were signed in when the server last said (sign-in,
   * the entitlement; null: never said, a Mac signed in before this release), and the address sign-in codes come from
   * (the knock's sender; null: not said, a dev server's outbox)
   */
  others: number | null;
  codeFrom: string | null;
  /**
   * Plan 320, the owner's decision on the real-mailbox run: the connected mailboxes whose Terno mail this install has
   * already acted on (it signed in with each by itself once, whatever came of it): never again, so a sign-out sticks
   */
  autoTried: string[];
  /**
   * Plan 320 (Codex's critique #10): addresses the person signed out of here. The connected account's own proof never
   * signs this install back in to one; a sign-in by hand (a code) takes it off.
   */
  signedOutOf: string[];
}

export interface Claim {
  id: string;
  state: "pending" | "paid";
  checkoutUrl: string;
  createdAt: number;
  /** plan 307: what its checkout sells (one kept before plan 307 sold monthly) */
  interval: "month" | "year";
  /** plan 308: the plan it buys (one kept before plan 308 bought Pro) */
  tier: string;
}

/** at most this many purchases are kept (the oldest goes first); and none past 30 days, when the server lets them go too */
export const CLAIMS_MAX = 5;
export const CLAIM_KEPT_MS = 30 * 24 * 60 * 60_000;

export const RECORD_KEY = "cloud";
/** mailboxes kept as already signed in with by themselves (the oldest goes first) */
export const AUTO_TRIED_MAX = 20;

/** The secret store's names for the credentials (plan 293 records every access to them). */
export const SECRET = { install: "cloud:install", session: "cloud:session" } as const;

/**
 * Plan 345: a dev run's stand-in keeps its own record and credentials under names of their own. A plain `pnpm dev`
 * runs on the real profile, and its simulated Pro must never replace the real purchase, install or session there.
 */
export const STAND_IN_RECORD_KEY = "cloud:stand-in";
export const STAND_IN_SECRET = { install: "cloud:stand-in:install", session: "cloud:stand-in:session" } as const;
export type SecretNames = typeof SECRET | typeof STAND_IN_SECRET;
/** plan 345 (Codex code review #8): a stand-in purchase's proof, apart from the real ones */
export const standInClaimSecret = (id: string) => `cloud:stand-in:claim:${id}`;
/** a purchase's proof, by its id */
export const claimSecret = (id: string) => `cloud:claim:${id}`;

export const emptyRecord = (origin: string): CloudRecord => ({ origin, installId: null, claims: [], accountId: null, email: null, owner: null, signedIn: false, entitlement: null, refreshedAt: 0, stale: false, aiConsent: false, aiOff: false, welcomeAt: 0, catalog: null, hintAt: 0, hintQuietUntil: 0, hintUntil: 0, others: null, codeFrom: null, autoTried: [], signedOutOf: [] });

const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 && v.length <= 4096 ? v : null);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const CLAIM_STATES = new Set(["pending", "paid"]);
const TIER_ID = /^[a-z][a-z0-9_]{0,31}$/;

/** plan 308: the plans as kept, only when they still read as the protocol says (else read again when next asked) */
function readCatalog(raw: unknown): CloudRecord["catalog"] {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  const data = plansResponse.safeParse(c.data);
  const lang = str(c.lang);
  return data.success && lang ? { lang, at: num(c.at), data: data.data } : null;
}

function readClaim(raw: unknown): Claim | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  const id = str(c.id), checkoutUrl = str(c.checkoutUrl);
  return id && checkoutUrl && CLAIM_STATES.has(c.state as string) ? { id, state: c.state as Claim["state"], checkoutUrl, createdAt: num(c.createdAt), interval: c.interval === "year" ? "year" : "month", tier: TIER_ID.test(str(c.tier) ?? "") ? (c.tier as string) : "pro" } : null;
}

/** What's stored, read field by field: an unknown or broken value reads as nothing (plan 267: values in the app). */
export function readRecord(raw: unknown, origin: string): CloudRecord {
  if (!raw || typeof raw !== "object") return emptyRecord(origin);
  const r = raw as Record<string, unknown>;
  if (r.origin !== origin) return emptyRecord(origin);
  const claims = Array.isArray(r.claims) ? r.claims.flatMap((c) => readClaim(c) ?? []).slice(-CLAIMS_MAX) : [];
  return {
    origin,
    installId: str(r.installId),
    claims,
    accountId: str(r.accountId),
    email: str(r.email),
    // one kept before plan 320 was signed in as the owner (a linked account's address was the owner's)
    owner: str(r.owner) ?? str(r.email),
    signedIn: r.signedIn === true,
    entitlement: str(r.entitlement),
    refreshedAt: num(r.refreshedAt),
    stale: r.stale === true,
    aiConsent: r.aiConsent === true,
    aiOff: r.aiOff === true,
    welcomeAt: num(r.welcomeAt),
    catalog: readCatalog(r.catalog),
    hintAt: num(r.hintAt),
    hintQuietUntil: num(r.hintQuietUntil),
    hintUntil: num(r.hintUntil),
    others: typeof r.others === "number" && Number.isInteger(r.others) && r.others >= 0 ? r.others : null,
    codeFrom: str(r.codeFrom),
    autoTried: Array.isArray(r.autoTried) ? r.autoTried.flatMap((e) => str(e) ?? []).slice(-AUTO_TRIED_MAX) : [],
    signedOutOf: Array.isArray(r.signedOutOf) ? r.signedOutOf.flatMap((e) => str(e) ?? []).slice(-AUTO_TRIED_MAX) : [],
  };
}

export async function loadRecord(store: Pick<MailStore, "settings">, origin: string, key: string = RECORD_KEY): Promise<CloudRecord> {
  return readRecord(await store.settings.get<unknown>(key, null), origin);
}

export function saveRecord(store: Pick<MailStore, "settings">, record: CloudRecord, key: string = RECORD_KEY): Promise<void> {
  return store.settings.set(key, record);
}
