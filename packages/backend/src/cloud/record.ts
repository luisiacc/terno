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
  /** the purchase this install made; `redeemed` once it moved to the Terno account */
  claim: { id: string; state: "pending" | "paid" | "redeemed"; checkoutUrl: string; createdAt: number } | null;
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

export const RECORD_KEY = "cloud";

/** The secret store's names for the credentials (plan 293 records every access to them). */
export const SECRET = { install: "cloud:install", claim: "cloud:claim", session: "cloud:session" } as const;

export const emptyRecord = (origin: string): CloudRecord => ({ origin, installId: null, claim: null, accountId: null, email: null, signedIn: false, entitlement: null, refreshedAt: 0, stale: false, aiConsent: false });

const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 && v.length <= 4096 ? v : null);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const CLAIM_STATES = new Set(["pending", "paid", "redeemed"]);

/** What's stored, read field by field: an unknown or broken value reads as nothing (plan 267: values in the app). */
export function readRecord(raw: unknown, origin: string): CloudRecord {
  if (!raw || typeof raw !== "object") return emptyRecord(origin);
  const r = raw as Record<string, unknown>;
  if (r.origin !== origin) return emptyRecord(origin);
  const c = r.claim && typeof r.claim === "object" ? (r.claim as Record<string, unknown>) : null;
  const claimId = str(c?.id), checkoutUrl = str(c?.checkoutUrl);
  const claim = c && claimId && checkoutUrl && CLAIM_STATES.has(c.state as string) ? { id: claimId, state: c.state as "pending" | "paid" | "redeemed", checkoutUrl, createdAt: num(c.createdAt) } : null;
  return {
    origin,
    installId: str(r.installId),
    claim,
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
