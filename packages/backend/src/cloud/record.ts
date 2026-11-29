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
  /** the Terno account signed in on this install, and its address (the owner's, when it was linked) */
  accountId: string | null;
  email: string | null;
  /** a session is stored for it (dropped when the server refuses it or the owner changes) */
  signedIn: boolean;
  /** the signed entitlement, verified on every use (plan 85 revision 6) */
  entitlement: string | null;
  /** when the entitlement was last asked for, and whether it should be asked again at the next wake-up (a checkout or the portal) */
  refreshedAt: number;
  stale: boolean;
  /** rev. 7: the user's yes to Terno AI */
  aiConsent: boolean;
}

export interface Claim {
  id: string;
  state: "pending" | "paid";
  checkoutUrl: string;
  createdAt: number;
  /** plan 307: what its checkout sells (one kept before plan 307 sold monthly) */
  interval: "month" | "year";
}

/** at most this many purchases are kept (the oldest goes first); and none past 30 days, when the server lets them go too */
export const CLAIMS_MAX = 5;
export const CLAIM_KEPT_MS = 30 * 24 * 60 * 60_000;

export const RECORD_KEY = "cloud";

/** The secret store's names for the credentials (plan 293 records every access to them). */
export const SECRET = { install: "cloud:install", session: "cloud:session" } as const;
/** a purchase's proof, by its id */
export const claimSecret = (id: string) => `cloud:claim:${id}`;

export const emptyRecord = (origin: string): CloudRecord => ({ origin, installId: null, claims: [], accountId: null, email: null, signedIn: false, entitlement: null, refreshedAt: 0, stale: false, aiConsent: false });

const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 && v.length <= 4096 ? v : null);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const CLAIM_STATES = new Set(["pending", "paid"]);

function readClaim(raw: unknown): Claim | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  const id = str(c.id), checkoutUrl = str(c.checkoutUrl);
  return id && checkoutUrl && CLAIM_STATES.has(c.state as string) ? { id, state: c.state as Claim["state"], checkoutUrl, createdAt: num(c.createdAt), interval: c.interval === "year" ? "year" : "month" } : null;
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
    signedIn: r.signedIn === true,
    entitlement: str(r.entitlement),
    refreshedAt: num(r.refreshedAt),
    stale: r.stale === true,
    aiConsent: r.aiConsent === true,
  };
}

export async function loadRecord(store: Pick<MailStore, "settings">, origin: string): Promise<CloudRecord> {
  return readRecord(await store.settings.get<unknown>(RECORD_KEY, null), origin);
}

export function saveRecord(store: Pick<MailStore, "settings">, record: CloudRecord): Promise<void> {
  return store.settings.set(RECORD_KEY, record);
}
