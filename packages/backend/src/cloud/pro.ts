import { aiCredentialResponse, APPLE_PRO_PRODUCTS, appleClaimResponse, appleIntervalOf, CLOCK_SKEW_MS, fromBase64Url, appleTransactionResponse, changeResponse, toBase64Url, providerNonceResponse, providerSignInResponse, checkoutResponse, claimStartResponse, claimStatusResponse, CODE_TTL_MS, codeSentResponse, entitlementResponse, installResponse, plansResponse, portalResponse, sessionResponse, verifyEntitlement, type AiCredential, type CatalogTier, type ClaimStartResponse, type EntitlementPayload, type PlansResponse, type ProInterval, type TrustedKey } from "@terno/cloud-protocol";
import { BUILT_IN_PRO, checkoutUrlAllowed, dateStyle, fullDateFormat, NO_PRO_OFFER, PRO_TIER_ID, type ApplePurchase, type AppleSubmitResult, type AppleSubmitState, type OfferTier, type Plan, type PlanState, type PlanStore, type Price, type ProOffer, type Purchase } from "@terno/core";
import { RpcError } from "@terno/core/rpc";
import { getLocale, L, localeTag } from "@terno/i18n";
import type { MailStore } from "@terno/store";
import { ProAccessError, type ProAccess } from "../pro/types";
import type { SecretAccess } from "../secret-access";
import { CloudClient, CloudRequestError, cloudOrigin, type CloudAuth } from "./client";
import { CLAIM_KEPT_MS, SIGNED_OUT_MAX, CLAIMS_MAX, claimSecret, emptyRecord, loadRecord, RECORD_KEY, saveRecord, SECRET, STAND_IN_RECORD_KEY, STAND_IN_SECRET, standInClaimSecret, type Claim, type CloudRecord, type SecretNames } from "./record";

/** Plan 298 rev. 3: a pending checkout this young is opened again rather than a second one made. */
export const CLAIM_REUSE_MS = 24 * 60 * 60_000;
/** §4: the entitlement is asked for again on a wake-up once Pro's period ends within this. */
export const REFRESH_WITHIN_MS = 7 * 24 * 60 * 60_000;
/** …but not more often than this at wake-ups (a window brought to the front again and again) */
export const REFRESH_EVERY_MS = 60 * 60_000;
/**
 * Plan 307 (Codex #4): and once it's this old, whatever the period: a yearly entitlement would otherwise be checked once
 * a year, and a refund or a suspension would go unseen in the app until then (the relay refuses at once either way).
 */
export const REFRESH_AGE_MS = 30 * 24 * 60 * 60_000;
/** a pending purchase is asked about at most this often at wake-ups */
export const CLAIM_EVERY_MS = 10_000;
/** the relay's credential is fetched again this long before it expires */
const CREDENTIAL_MARGIN_MS = 60_000;
/** Plan 308: Terno's plans are read again at most this often (a Pro screen opened, a hint, a pause)… */
export const CATALOG_EVERY_MS = 60 * 60_000;
/** …and after a read that failed, not again before this unless the user asked (a checkout refused as stale) */
const CATALOG_RETRY_MS = 5 * 60_000;
/** plan 308: the relay's upgrade hint, kept at most this often; one not heard again for this long has lapsed (a new month) */
const HINT_SAVE_EVERY_MS = 60 * 60_000;
export const HINT_LAPSES_MS = 7 * 24 * 60 * 60_000;
/** plan 308: a dismissed upgrade prompt stays away this long (until next month) */
export const HINT_QUIET_MS = 30 * 24 * 60 * 60_000;
/** the languages Terno's plans are worded in (the server's CATALOG_LANGS) */
const catalogLang = (): "en" | "es" => (getLocale().startsWith("es") ? "es" : "en");

/** Plan 308: a tier as the windows show it. Pro's words in another language than the user's are the app's own. */
function offerTier(t: CatalogTier, lang: string): OfferTier {
  const own = t.lang === lang || (t.id !== PRO_TIER_ID && t.lang !== "");
  const price = (p: CatalogTier["month"]) => (p ? { amount: p.cents / 100, currency: p.currency } : null);
  return { id: t.id, rank: t.rank, name: own ? t.name : null, tagline: own && t.tagline ? t.tagline : null, benefits: own && t.benefits.length ? t.benefits : null, monthly: price(t.month), yearly: price(t.year) };
}

/** Plan 320: what the share routes are called with (`shareAccess`) */
export type ShareAccess = { client: CloudClient; accountId: string; email: string; installId: string; session: string; pro: boolean };

/** Plan 320 §4.7 items 1–2: what a sign-in or the entitlement said of the account's other installs and the codes' sender */
const joinHintsOf = (said: { others?: number; codeFrom?: string }, record: CloudRecord): Pick<CloudRecord, "others" | "codeFrom"> => ({
  others: said.others ?? record.others,
  codeFrom: said.codeFrom ?? record.codeFrom,
});

/** an answer whose body says nothing more than that it worked */
const anyBody = { safeParse: (data: unknown) => ({ success: true as const, data }) };
const normal = (email: string) => email.trim().toLowerCase();
const randomB64 = (n: number) => toBase64Url(crypto.getRandomValues(new Uint8Array(n)));
/** plan 372: a purchase asked about on a wake-up: a paid one, or a checkout (an App Store one made ready waits for its transaction) */
const asked = (c: Claim): boolean => c.state === "paid" || !!c.checkoutUrl;
/** plan 372 revision 8: where the entitlement's subscription was bought; a token from before says only how it's billed */
/**
 * Plan 461: the product a StoreKit transaction names, read from its payload unverified: only to choose which purchase
 * Restore makes for it (the server verifies the transaction, and pays the claim with what it bought)
 */
function jwsProduct(jws: string): string | null {
  try {
    const bytes = fromBase64Url(jws.split(".")[1] ?? "");
    const payload: unknown = bytes ? JSON.parse(new TextDecoder().decode(bytes)) : null;
    return payload && typeof payload === "object" && typeof (payload as { productId?: unknown }).productId === "string" ? (payload as { productId: string }).productId : null;
  } catch {
    return null;
  }
}

/** Plan 567 (Codex review round 3 #2): earliest `now` when a signature-verified `fromTheFuture` token leaves the skew window. */
function entitlementValidFrom(token: string): number | null {
  try {
    const bytes = fromBase64Url(token.split(".")[0] ?? "");
    const payload: unknown = bytes ? JSON.parse(new TextDecoder().decode(bytes)) : null;
    const issuedAt = payload && typeof payload === "object" ? (payload as { issuedAt?: unknown }).issuedAt : undefined;
    return typeof issuedAt === "number" && Number.isFinite(issuedAt) ? issuedAt - CLOCK_SKEW_MS : null;
  } catch {
    return null;
  }
}

const storeOf = (p: EntitlementPayload): PlanStore => (p.store === "apple" ? "apple" : p.store === "web" || p.interval ? "web" : null);
/**
 * Plan 320, the one-code design (A): a device's code join, asked with a code, can be used this long after the code went
 * out (the code's 10 minutes, then the grant's 10 a member's commit leaves for the session)
 */
const DEVICE_JOIN_MS = CODE_TTL_MS + 10 * 60_000;

/** what a device without the Pro mailbox pairs with: its install credential, and the code join it asked with its code */
export interface DeviceIntent {
  client: CloudClient;
  install: { id: string; secret: string };
  email: string;
  joinId: string;
  nN: string;
}

export interface ProHost {
  store: Pick<MailStore, "settings" | "secrets" | "owner">;
  /** plan 347: the server is a dev run's stand-in: its record and credentials are kept apart from the real ones */
  standIn?: boolean;
  /**
   * Plan 347: a dev demo's stand-in purchase is started for this address (the demo's first account), since a demo mailbox
   * never has an owner. Only with `standIn`.
   */
  standInOwner?: () => Promise<string | null>;
  secrets: SecretAccess;
  /** the network policy's fetch for purpose "cloud" */
  fetch: typeof fetch;
  now(): number;
  /** the configured server (`TERNO_CLOUD_URL`) and the keys its entitlements are signed with; none: everything here is off */
  cloudUrl?: string;
  entitlementKeys?: readonly TrustedKey[];
  /** how the browser opens here, read at each use (none: a host that can't, the web for now) */
  opener(): ((url: string) => Promise<void>) | undefined;
  /** to every window of the user's (never an agent) */
  emit(state: PlanState): void;
  /** plan 304: the pending code is done with (confirmed, replaced, its mailbox gone, or a sign-out): its watch ends */
  codeEnded?(): void;
  /** plan 320: the connected mailbox holding this address, whose code is watched for (none: the code is typed) */
  mailboxOf?(email: string): Promise<number | null>;
  /**
   * Plan 320 §3.5: this Mac signed in to a Terno account (a code, or a purchase starting one), and left one (a sign-out
   * the person chose, its owner changed, another account signed in). For the sync engine: its keys and outbox are per
   * Terno account. Heard in order, after the change is kept; a failure is logged, never Pro's.
   */
  onSignedIn?(accountId: string): void | Promise<void>;
  onSignedOut?(accountId: string): void | Promise<void>;
  /**
   * Plan 320's substrate review (A5): heard, and waited for, before this Mac forgets the account it's leaving, so the
   * sync engine can note it and still clear the account's key and rows on the next start if a quit cuts the sign-out short.
   */
  onSigningOut?(accountId: string): Promise<void>;
  /**
   * Plan 371 (Astra's review 5): heard, and waited for, before the server's session ends and this Mac is unpaired, while
   * the account's object can still be asked: a scheduled send shared under it is made this Mac's alone there first.
   */
  beforeSigningOut?(accountId: string): Promise<void>;
  log(level: "info" | "warn", message: string, extra?: unknown): void;
}

/** when a limit ends, in this Mac's words: the time on the same day, else the date and time */
function retryTime(until: number): string {
  const style = dateStyle(getLocale());
  const sameDay = new Date(until).toDateString() === new Date().toDateString();
  return sameDay ? new Intl.DateTimeFormat(style.tag, style.time).format(until) : fullDateFormat(getLocale()).format(until);
}

/** A refusal from Terno's server as the user reads it: what happened and what to do, never the server's words. */
export function cloudRpcError(error: unknown, op: "code" | "other" = "other"): RpcError {
  if (error instanceof RpcError) return error;
  if (!(error instanceof CloudRequestError)) return new RpcError("UNAVAILABLE", L("errors.cloud.unreachable"), undefined, { cause: error });
  const details = { cloud: error.code, ...(error.until ? { until: error.until } : {}) };
  switch (error.code) {
    case "network":
    case "unavailable":
    case "upstream":
      return new RpcError("UNAVAILABLE", L("errors.cloud.unreachable"), details);
    case "claim_used":
      return new RpcError("BAD_REQUEST", L("errors.cloud.claimUsed"), details);
    case "claim_not_paid":
      return new RpcError("BAD_REQUEST", L("errors.cloud.notPaid"), details);
    case "code_invalid":
      return new RpcError("BAD_REQUEST", L("errors.cloud.codeInvalid"), details);
    case "code_expired":
      return new RpcError("BAD_REQUEST", L("errors.cloud.codeExpired"), details);
    case "too_many_tries":
      // a limit with an end says when (plan 320's staging run): sending a code, in a code's words; a code's own tries don't
      if (!error.until || error.until <= Date.now()) return new RpcError("BAD_REQUEST", L("errors.cloud.tooManyTries"), details);
      return new RpcError("BAD_REQUEST", L(op === "code" ? "errors.cloud.tooManyCodes" : "errors.cloud.tryAgainAt", { time: retryTime(error.until) }), details);
    case "portal_shared":
      return new RpcError("BAD_REQUEST", L("errors.cloud.portalShared"), details);
    // plan 372 (Astra's review, 5): one subscription per person, whichever store
    case "already_subscribed":
      return new RpcError("BAD_REQUEST", L("errors.cloud.alreadySubscribed"), details);
    case "already_processed":
      return new RpcError("BAD_REQUEST", L("errors.cloud.alreadyProcessed"), details);
    case "change_refused":
      return new RpcError("BAD_REQUEST", L("errors.cloud.changeRefused"), details);
    default:
      return new RpcError("UNAVAILABLE", L("errors.cloud.refused"), details);
  }
}

/**
 * Plan 298 §4: Pro on this install. The purchase (a claim made at Get Pro, paid in the browser), the sign-in that
 * confirms it's the owner (a code to their address), the signed entitlement that makes it Pro, verified offline on every
 * use, and Terno AI's credential. Nothing reaches Terno's server until the user acts (Get Pro, Send code), and after
 * that only for their purchase and their account's refresh (plan 97, revision 6). Without a configured server it's all
 * off: Free, no offer, no request.
 */
export class ProService implements ProAccess {
  private readonly origin: string | null;
  private readonly keys: readonly TrustedKey[];
  private readonly client: CloudClient | null;
  private record: CloudRecord | null = null;
  /** the entitlement as last verified (its signature checked), for the synchronous isPro */
  private verified: EntitlementPayload | null = null;
  /** plan 567: the entitlement token `verified` was checked for (null when unchecked or refused for clock skew/expiry) */
  private verifiedToken: string | null = null;
  /** plan 567 (Codex review #1): token refused as expired and the clock timestamp then (forward time skips; clock rollback re-verifies) */
  private verifiedExpired: { token: string; at: number } | null = null;
  /** plan 567 (Codex review round 3 #2): token refused as `fromTheFuture` and the earliest `now` when it enters validity */
  private verifiedFuture: { token: string; validFrom: number } | null = null;
  /** plan 567: bumped on every `save()`, so an older concurrent `load()` never overwrites a newer record in memory */
  private recordRev = 0;
  /** plan 567 (Codex review round 2 #4): monotonic verification sequence guarding cached `ownerEmail` and verification results */
  private verifySeq = 0;
  private ownerAppliedSeq = 0;
  private verifiedAppliedSeq = 0;
  private ownerEmail: string | null = null;
  /** every change to the record, one at a time (two clicks never make two purchases) */
  private chain: Promise<unknown> = Promise.resolve();
  private credential: AiCredential | null = null;
  private credentialFetch: Promise<AiCredential> | null = null;
  /**
   * Plan 304: the code sent and not yet confirmed (in memory: a restart sends a new one). Plan 320: `accountId` is the
   * connected mailbox holding the code's address, whoever the owner is.
   */
  private challenge: { id: number; accountId: number; email: string; fromEmail: string; sentAt: number; until: number } | null = null;
  /** plan 320: the sign-in hooks, one after another */
  private hooks: Promise<void> = Promise.resolve();
  private challengeSeq = 0;
  private paused: number | null = null;
  private readonly listeners = new Set<() => void>();
  /** what onChange listeners last saw */
  private seen = "";
  private claimAskedAt = -Infinity;
  /** plan 308: the plans' read in flight (every caller shares it), and when one last failed */
  private catalogFetch: Promise<boolean> | null = null;
  private catalogFailedAt = -Infinity;
  /** plan 462: the last read of the plans was told there are none (one from before plan 308, a rollback) */
  private plansMissing = false;
  /** plan 308: when the relay's hint was last kept */
  private hintKeptAt = -Infinity;
  /**
   * Review #9, #16: bumped whenever the session is set or dropped. A credential request applies its answer only while
   * its session is still the current one, and the AI service hears the change (a sign-in wakes what waited for it).
   */
  private session = 0;

  /** plan 345: where the record and credentials are kept (a dev run's stand-in has its own) */
  private readonly recordKey: string;
  private readonly names: SecretNames;
  private readonly claimName: (id: string) => string;

  constructor(private readonly host: ProHost) {
    this.recordKey = host.standIn ? STAND_IN_RECORD_KEY : RECORD_KEY;
    this.names = host.standIn ? STAND_IN_SECRET : SECRET;
    this.claimName = host.standIn ? standInClaimSecret : claimSecret;
    this.origin = cloudOrigin(host.cloudUrl);
    this.keys = host.entitlementKeys ?? [];
    // no keys to verify with: nothing bought could ever become Pro, so nothing is sold
    this.client = this.origin && this.keys.length ? new CloudClient(this.origin, host.fetch) : null;
  }

  /** this build sells Pro: a server and the keys its entitlements are signed with */
  get available(): boolean {
    return this.client !== null;
  }

  // ───────────────────────────── state ─────────────────────────────

  /** read from storage every time (one key's row): what's verified is what's kept, never a copy that drifted */
  private async load(): Promise<CloudRecord> {
    if (!this.origin) return emptyRecord("");
    for (let attempt = 0; attempt < 8; attempt++) {
      const rev = this.recordRev;
      const record = await loadRecord(this.host.store, this.origin, this.recordKey);
      if (this.recordRev === rev) {
        this.record = record;
        return record;
      }
    }
    return this.record ?? (await loadRecord(this.host.store, this.origin, this.recordKey));
  }

  private async save(record: CloudRecord, verified?: EntitlementPayload | null): Promise<void> {
    await saveRecord(this.host.store, record, this.recordKey);
    const prev = this.record;
    const wasPro = this.isPro();
    this.recordRev++;
    this.record = record;
    const tierBefore = this.verified ? (this.verified.tierId ?? PRO_TIER_ID) : null;
    if (verified !== undefined) {
      this.verifiedAppliedSeq = ++this.verifySeq;
      if (verified && record.entitlement && verified.accountId === record.accountId) {
        this.verified = verified;
        this.verifiedToken = record.entitlement;
        this.verifiedExpired = null;
        this.verifiedFuture = null;
        if (tierBefore !== null && (verified.tierId ?? PRO_TIER_ID) !== tierBefore) this.paused = null;
      } else {
        this.verified = null;
        this.verifiedToken = null;
        this.verifiedExpired = null;
        this.verifiedFuture = null;
      }
    } else if (!record.entitlement || record.entitlement !== prev?.entitlement || record.accountId !== prev?.accountId) {
      this.verifiedAppliedSeq = ++this.verifySeq;
      this.verified = null;
      this.verifiedToken = null;
      this.verifiedExpired = null;
      this.verifiedFuture = null;
    }
    if (wasPro && !this.isPro()) this.changed();
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.chain.then(work, work);
    this.chain = run.catch(() => {});
    return run;
  }

  /** Verifies the stored entitlement now (signature, key, clock, grace) and reads the owner: on start and every use. */
  private async verify(): Promise<CloudRecord> {
    return (await this.verifyWithRev()).record;
  }

  /**
   * Plan 567 (Codex review round 3 #1): retries against the latest `recordRev` if a concurrent `save()` superseded this
   * read so callers (`state()`, `publish()`, `shareAccess()`, etc.) never receive or emit a stale pre-upgrade record.
   */
  private async verifyWithRev(): Promise<{ record: CloudRecord; rev: number }> {
    let record: CloudRecord = emptyRecord(this.origin ?? "");
    for (let attempt = 0; attempt < 8; attempt++) {
      const rev = this.recordRev;
      const seq = ++this.verifySeq;
      record = await this.load();
      if (this.recordRev !== rev) continue;
      const ownerEmail = this.origin ? ((await this.ownerNow())?.email ?? null) : null;
      if (this.recordRev !== rev) continue;
      const now = this.host.now();
      const check = record.entitlement ? await verifyEntitlement(record.entitlement, this.keys, now) : null;
      if (this.recordRev !== rev) continue;
      let updated = false;
      // plan 567 (Codex review round 2 #4): guard ownerEmail against stale revisions/lookups independently of entitlement matching
      if (seq > this.ownerAppliedSeq) {
        this.ownerEmail = ownerEmail;
        this.ownerAppliedSeq = seq;
        updated = true;
      }
      if (seq > this.verifiedAppliedSeq) {
        const tierBefore = this.verified ? (this.verified.tierId ?? PRO_TIER_ID) : null;
        this.verified = check?.ok ? check.payload : null;
        // plan 567 (Codex review #1, round 3 #2): cache permanent refusals in verifiedToken; track time-dependent
        // refusals (expired, fromTheFuture) with their thresholds so steady-state idle passes stay 0-cost while clock
        // recovery immediately re-verifies before session or mailbox-email filters
        this.verifiedToken = check && (check.ok || (check.reason !== "fromTheFuture" && check.reason !== "expired")) ? record.entitlement : null;
        this.verifiedExpired = check && !check.ok && check.reason === "expired" && record.entitlement ? { token: record.entitlement, at: now } : null;
        const validFrom = check && !check.ok && check.reason === "fromTheFuture" && record.entitlement ? entitlementValidFrom(record.entitlement) : null;
        this.verifiedFuture = validFrom !== null && record.entitlement ? { token: record.entitlement, validFrom } : null;
        this.verifiedAppliedSeq = seq;
        // plan 308 (Codex code review #7): the pause was the old plan's limit; another plan (an upgrade here, or one made on
        // another Mac and read in a refresh) starts unpaused, and the relay says again if this one's limit is reached too
        if (tierBefore !== null && this.verified && (this.verified.tierId ?? PRO_TIER_ID) !== tierBefore) this.paused = null;
        updated = true;
      }
      if (updated) this.changed();
      return { record, rev };
    }
    return { record: this.record ?? record, rev: this.recordRev };
  }

  /**
   * Plan 320 §3.4: a Terno account is held here, under the owner it was signed in under. Its address may be another
   * mailbox's (one this Mac doesn't hold); an owner changed since isn't linked, even before `ownerChanged` follows.
   */
  private linked(record: CloudRecord): boolean {
    return !!record.accountId && !!record.email && this.sameOwner(record);
  }

  /** the owner (as last read) is still the one the account was signed in under */
  private sameOwner(record: CloudRecord): boolean {
    return !!record.owner && !!this.ownerEmail && normal(record.owner) === normal(this.ownerEmail);
  }

  private pro(record: CloudRecord): EntitlementPayload | null {
    const v = this.verified;
    if (!v || !record.entitlement || this.verifiedToken !== record.entitlement || !this.linked(record) || v.accountId !== record.accountId) return null;
    return this.host.now() < v.graceUntil ? v : null;
  }

  private snapshot(record: CloudRecord): PlanState {
    if (!this.client) return { plan: { tier: "free" }, offer: NO_PRO_OFFER };
    const pro = this.pro(record);
    // the first paid one is the one confirmed; else a checkout still being paid (plan 372: an App Store purchase made
    // ready and not bought is no checkout waiting: StoreKit's sheet said what happened)
    const claim = record.claims.some((c) => c.state === "paid") ? "paid" : record.claims.some((c) => c.checkoutUrl) ? "pending" : "none";
    const purchase: Purchase = {
      claim,
      account: record.email,
      signInAgain: !!record.email && (!record.signedIn || !this.linked(record)),
      aiConsent: record.aiConsent,
      // plan 344: Pro started from a purchase here, and its welcome not yet seen
      ...(pro && record.welcomeAt ? { welcome: record.welcomeAt } : {}),
    };
    const offer = this.offer(record);
    if (!pro) return { plan: { tier: "free" }, offer, purchase };
    const plan: Plan = { tier: "pro", renews: pro.renews, periodEnd: pro.periodEnd, tierId: pro.tierId ?? PRO_TIER_ID, name: this.tierName(record, pro.tierId ?? PRO_TIER_ID), interval: pro.interval ?? null, store: storeOf(pro) };
    const upgrade = this.upgradeFor(record, plan);
    const now = this.host.now();
    const suggestUpgrade = !!upgrade && record.hintAt > 0 && now - record.hintAt < HINT_LAPSES_MS && now >= record.hintQuietUntil;
    const aiRenews = this.aiRenews(record, plan);
    return { plan, offer, purchase, ...(upgrade ? { upgrade } : {}), ...(suggestUpgrade ? { suggestUpgrade } : {}), ...(aiRenews ? { aiRenews } : {}) };
  }

  /**
   * The owner (2026-11-29): when this month's AI allowance renews, for the windows to say until when AI would stop: the
   * relay's word with its last hint, else a monthly subscription's period end.
   */
  private aiRenews(record: CloudRecord, plan: Extract<Plan, { tier: "pro" }>): number | null {
    const now = this.host.now();
    if (record.hintUntil > now) return record.hintUntil;
    return plan.interval === "month" && plan.periodEnd !== null && plan.periodEnd > now ? plan.periodEnd : null;
  }

  /** Plan 308: what's sold, from Terno's plans as last read (the built-in Pro before any read) */
  private offer(record: CloudRecord): ProOffer {
    const c = record.catalog;
    // plan 347: what a dev run's stand-in sells says so (a dev demo may simulate buying it)
    const standIn = this.host.standIn ? { standIn: true } : {};
    if (!c) return { available: true, tiers: [BUILT_IN_PRO], revision: null, ...standIn };
    const lang = catalogLang();
    return { available: true, tiers: c.data.tiers.map((t) => offerTier(t, lang)), revision: c.data.revision, ...standIn };
  }

  /** a tier's name as the catalog words it in the user's language (null: the app's own, "Pro") */
  private tierName(record: CloudRecord, id: string): string | null {
    const data = record.catalog?.data;
    const offered = data?.tiers.find((t) => t.id === id);
    if (offered) return offerTier(offered, catalogLang()).name;
    return id === PRO_TIER_ID ? null : (data?.known.find((t) => t.id === id)?.name ?? null);
  }

  /**
   * Plan 308: the next tier up the catalog sells in the subscriber's interval. Only for a Creem subscription (the token
   * says how it's billed), on a catalog read from the server (its revision goes with the change), with no purchase on
   * this install waiting to be confirmed (that one comes first).
   */
  private upgradeFor(record: CloudRecord, plan: Extract<Plan, { tier: "pro" }>): OfferTier | undefined {
    const data = record.catalog?.data;
    // plan 372: one bought through Apple changes there, never through Creem
    if (!data || !plan.interval || plan.store === "apple" || record.claims.some((c) => c.state === "paid")) return undefined;
    const own = data.tiers.find((t) => t.id === plan.tierId)?.rank ?? data.known.find((t) => t.id === plan.tierId)?.rank;
    if (own === undefined) return undefined;
    const lang = catalogLang();
    return data.tiers
      .filter((t) => t.rank > own && (plan.interval === "year" ? t.year : t.month))
      .sort((a, b) => a.rank - b.rank)
      .map((t) => offerTier(t, lang))[0];
  }

  /** The plan as of now, its entitlement verified again (plan 85 revision 6: on each use). */
  async state(): Promise<PlanState> {
    if (!this.client) return this.snapshot(emptyRecord(""));
    for (let attempt = 0; attempt < 8; attempt++) {
      const { record, rev } = await this.verifyWithRev();
      if (this.recordRev === rev) return this.snapshot(record);
    }
    return this.snapshot(this.record ?? emptyRecord(this.origin ?? ""));
  }

  private async publish(): Promise<PlanState> {
    if (!this.client) {
      const state = this.snapshot(emptyRecord(""));
      this.host.emit(state);
      return state;
    }
    // plan 567 (Codex review round 3 #1): compute snapshot and emit synchronously against the current recordRev
    // so a superseded verify() never emits an older Free state after a newer Pro upgrade
    for (let attempt = 0; attempt < 8; attempt++) {
      const { record, rev } = await this.verifyWithRev();
      if (this.recordRev !== rev) continue;
      const state = this.snapshot(record);
      this.host.emit(state);
      return state;
    }
    const state = this.snapshot(this.record ?? emptyRecord(this.origin ?? ""));
    this.host.emit(state);
    return state;
  }

  /** tells the AI service when what it reads changed */
  private changed(): void {
    const record = this.record;
    const key = record ? `${this.isPro()}|${record.aiConsent}|${this.pausedUntil()}|${record.signedIn}|${record.accountId}|${this.session}` : "";
    if (key === this.seen) return;
    this.seen = key;
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (error) {
        this.host.log("warn", "a Pro listener failed", error instanceof Error ? error.name : error);
      }
    }
  }

  // ───────────────────────────── wake-ups ─────────────────────────────

  /** Start: the stored entitlement verified, and refreshed only if a linked account's is due (no request otherwise). */
  async start(o: { wake?: boolean } = {}): Promise<void> {
    if (!this.client) return;
    const record = await this.verify();
    // plan 320: an owner changed while Terno wasn't running is followed now
    if (record.accountId && !this.sameOwner(record)) await this.ownerChanged();
    // plan 381: a phone launched in the background asks Terno's server nothing until the front (`front()`)
    if (o.wake !== false) await this.front();
  }

  /** Plan 381: what a start asks Terno's server, at the start or, for a background launch, once at the front. */
  async front(): Promise<void> {
    if (!this.client) return;
    const record = await this.load();
    // plan 320, the one-code design (A): a device's code joined before a quit, its session not yet had: asked for now
    if (record.deviceJoin?.accountId) void this.resumeDevice(record).catch((error: unknown) => this.host.log("warn", "a device sign-in didn't finish", error instanceof RpcError ? error.message : error instanceof Error ? error.name : error));
    this.focused();
  }

  /**
   * Plan 540 (2c): a wake finds the proof run out, though Terno's server woke the phone because Pro goes on: asked for once
   * more. Nothing is asked while it holds (its grace included), signed out, or when the account has no Pro to give.
   */
  async renewBehind(): Promise<void> {
    if (!this.client) return;
    const record = await this.verify();
    if (!record.entitlement || this.pro(record) || !this.refreshable(record)) return;
    await this.refreshEntitlement();
    await this.publish();
  }

  /** A window came to the front (plan 176's focus): a pending purchase asked about, a due entitlement refreshed. */
  focused(): void {
    if (!this.client) return;
    void this.wake().catch((error: unknown) => this.host.log("warn", "Pro's wake-up failed", error instanceof CloudRequestError ? error.code : error instanceof Error ? error.name : error));
  }

  private async wake(): Promise<void> {
    const record = await this.load();
    const now = this.host.now();
    // plan 372: an App Store purchase made ready and never bought isn't asked about on every wake (its transaction is)
    if (record.claims.some(asked) && now - this.claimAskedAt >= CLAIM_EVERY_MS) await this.claimStatus();
    await this.redeemOnWake();
    const current = await this.verify();
    if (!this.refreshable(current)) return;
    // review #3: a token that's missing, expired or doesn't verify is due too (a subscriber back after the grace)
    const end = this.verified?.periodEnd;
    const due = current.stale || !this.verified || (end !== undefined && end - now < REFRESH_WITHIN_MS) || now - this.verified.issuedAt >= REFRESH_AGE_MS;
    if (due && (current.stale || now - current.refreshedAt >= REFRESH_EVERY_MS)) {
      await this.refreshEntitlement();
      await this.publish();
    }
  }

  /**
   * Review 2026-11-28 (Fable #4): a purchase paid while already signed in, or one a lost connection left unredeemed,
   * moves to the account on the next wake-up, with no new code: only for the linked, signed-in account (plan 320: the
   * one signed in under this owner, whatever its address).
   */
  private async redeemOnWake(): Promise<void> {
    if (!(await this.load()).claims.some((c) => c.state === "paid")) return;
    await this.serial(async () => {
      try {
        await this.activatePaid();
      } catch (error) {
        // unreachable or refused: the purchase stays for the next wake-up
        this.host.log("warn", "Pro's purchase wasn't redeemed on wake-up", error instanceof CloudRequestError ? error.code : error instanceof Error ? error.name : error);
      }
    });
    await this.publish();
  }

  /**
   * Plan 344: a paid purchase becomes Pro on this Mac, in the purchase's turn (Codex critique #8: every way in, the
   * status, a wake-up, an owner connected, goes through here): moved to the account signed in here (no code, as
   * before; plan 320: whichever address it has, since the person at this Mac signed in to it under this owner), else
   * started with no code on an account the purchase makes. With no owner yet, it waits for one.
   */
  private async activatePaid(): Promise<CloudRequestError | null> {
    let record = await this.verify();
    if (!record.claims.some((c) => c.state === "paid")) return null;
    // plan 320: an owner change `ownerChanged` hasn't followed yet: the purchase never goes to the account held under the
    // owner before; this Mac leaves it first, as it would, and the purchase starts for the owner now
    if (record.accountId && !this.sameOwner(record)) record = await this.leave(record);
    const session = this.refreshable(record) ? await this.secret(this.names.session) : null;
    if (session) {
      try {
        await this.redeemClaims(record, session, false);
        return null;
      } catch (error) {
        // the session was ended elsewhere (a code proved its address on another Mac): this purchase starts on its own
        if (!(error instanceof CloudRequestError && error.code === "unauthorized")) throw error;
        await this.signedOut(record);
        record = await this.load();
      }
    }
    return this.startClaims(record);
  }

  /**
   * Plan 344: `/v1/claims/start` for the first paid purchase the server will start: a session for the account it makes,
   * kept as a sign-in's is, under the owner's address as it was when asked (an owner changed meanwhile isn't linked, as
   * with any account). Terno AI is on with it (unless the user turned it off), and its welcome is due. Refusals are
   * handled as a redemption's: still being paid or no Pro just now stays (and is answered, so the window can say why:
   * Codex code review #7); one the server no longer has goes.
   */
  private async startClaims(record: CloudRecord): Promise<CloudRequestError | null> {
    const owner = await this.ownerNow();
    const install = record.installId ? await this.secret(this.names.install) : null;
    if (!owner || !record.installId || !install) return null;
    let refused: CloudRequestError | null = null;
    const auth: CloudAuth = { install: { id: record.installId, secret: install } };
    for (const claim of record.claims.filter((c) => c.state === "paid")) {
      const proof = await this.secret(this.claimName(claim.id));
      if (!proof) continue;
      let started: ClaimStartResponse;
      try {
        started = await this.need().post("/v1/claims/start", { claimId: claim.id, claimSecret: proof, email: owner.email }, claimStartResponse, auth);
      } catch (error) {
        if (!(error instanceof CloudRequestError)) throw error;
        if (error.code === "claim_not_paid" || error.code === "not_pro") {
          refused = error;
          continue;
        }
        if (error.code === "not_found" || error.code === "claim_used") {
          record = { ...record, claims: record.claims.filter((c) => c.id !== claim.id) };
          await this.save(record);
          await this.host.secrets.delete(this.claimName(claim.id), "other");
          continue;
        }
        throw error;
      }
      const now = this.host.now();
      const check = started.token ? await verifyEntitlement(started.token, this.keys, now) : null;
      const payload = check?.ok && check.payload.accountId === started.accountId ? check.payload : null;
      const entitlement = payload ? started.token : null;
      // plan 320: an account held here before (its session ended elsewhere) is left for the one the purchase made
      if (record.accountId && record.accountId !== started.accountId) record = await this.leave(record);
      // the session before the record that uses it: a crash between leaves the purchase, whose start is retried
      await this.host.secrets.put(this.names.session, started.session, "other");
      this.sessionEnded();
      const same = record.accountId === started.accountId;
      record = {
        ...record,
        accountId: started.accountId,
        email: owner.email,
        owner: owner.email,
        signedIn: true,
        entitlement,
        refreshedAt: now,
        stale: false,
        claims: record.claims.filter((c) => c.id !== claim.id),
        aiConsent: record.aiConsent || !record.aiOff,
        ...(entitlement ? { welcomeAt: now } : {}),
        ...(same ? {} : { hintAt: 0, hintQuietUntil: 0, hintUntil: 0 }),
        // plan 320 §4.7 (the code review, G5): the codes' sender, so the Mac that bought Pro hears a join's knock; it's
        // the account's first install (none other signed in), so no entitlement is asked to learn that
        ...joinHintsOf({ others: 0, ...started }, record),
      };
      await this.save(record, payload);
      await this.host.secrets.delete(this.claimName(claim.id), "other");
      this.changed();
      this.tellSignedIn(started.accountId);
      return null;
    }
    return refused;
  }

  /** a linked, signed-in account: the only one whose Pro is ever asked for */
  private refreshable(record: CloudRecord): boolean {
    return record.signedIn && this.linked(record);
  }

  /**
   * Plan 372 (Astra's review, 4 and 5): the session this install holds now, sent beside the install's credential where
   * the server must know which account asks (a purchase, a restore); none once signed out here, whatever the server
   * still holds
   */
  private async heldSession(record: CloudRecord): Promise<{ session?: string }> {
    const session = this.refreshable(record) ? await this.secret(this.names.session) : null;
    return session ? { session } : {};
  }

  /**
   * Rev. 5, plan 320 §3.4: an owner event (run on every one). When the owner's address is no longer the one the Terno
   * account was signed in under, this Mac leaves that account and unpairs (a Mac handed to someone else keeps neither
   * the first person's Pro nor their key); the same owner keeps it, whether or not the account's mailbox is here.
   */
  async ownerChanged(): Promise<void> {
    // plan 304: a code whose mailbox went (removed with the owner, replaced) isn't watched for any more
    const c = this.challenge;
    if (c && (await this.host.mailboxOf?.(c.email)) !== c.accountId) this.endChallenge();
    if (!this.client) return;
    this.ownerAppliedSeq = ++this.verifySeq;
    await this.serial(async () => {
      const record = await this.verify();
      // a device join asked under another owner goes (the critique of A, 12)
      if (record.deviceJoin && !(await this.liveDeviceJoin(record))) await this.dropDeviceJoin();
      if (!record.accountId || this.sameOwner(record)) return;
      await this.leave(record);
    });
    // the account's key is gone before this says it left (G11)
    await this.hooks;
    await this.publish();
    // plan 344: a purchase paid before there was an owner (or for the one before) starts for this one
    await this.redeemOnWake();
    // a checkout last heard of as not paid yet is asked about again: it may be by now, and a window that isn't left has no
    // wake-up to ask. The account being connected (or removed) doesn't wait for the answer
    if ((await this.ownerNow()) && (await this.load()).claims.some((c) => c.state === "pending" && asked(c)))
      void this.claimStatus().catch((error: unknown) => this.host.log("warn", "the purchase couldn't be asked about", error instanceof RpcError ? error.message : error instanceof Error ? error.name : error));
  }

  /** Plan 320 §3.5: Sign out, chosen in My Account. This Mac leaves the Terno account and unpairs; its purchases stay. */
  async signOut(): Promise<PlanState> {
    this.need();
    this.endChallenge();
    await this.serial(async () => {
      const record = await this.load();
      // the person's own sign-out sticks: the connected account's proof doesn't sign this address in again (plan 320)
      const out = record.email ? normal(record.email) : null;
      const kept = out ? { ...record, signedOutOf: [...record.signedOutOf.filter((e) => e !== out), out].slice(-SIGNED_OUT_MAX) } : record;
      if (kept !== record) await this.save(kept);
      if (record.deviceJoin) await this.dropDeviceJoin();
      if (record.accountId || record.email) await this.leave({ ...kept, deviceJoin: null });
    });
    // signed out once the account's key is gone here (G11; its rows follow in the background, resumed if a quit cuts them short)
    await this.hooks;
    return this.publish();
  }

  /**
   * Plan 320 §3.4, §3.5: this Mac leaves the Terno account held here. The server's session ends and the device is
   * unpaired (best effort: forgotten here either way); the session, the AI credential, Pro and the account's own state
   * go; the install, its purchases and the user's own Terno AI switch stay.
   */
  private async leave(record: CloudRecord): Promise<CloudRecord> {
    const left = record.accountId;
    if (left) await this.host.beforeSigningOut?.(left).catch((error: unknown) => this.host.log("warn", "a Pro sign-out hook failed", error instanceof Error ? error.name : error));
    this.sessionEnded();
    // review 2026-11-28 (Fable #12): the server's session ends too
    const session = await this.secret(this.names.session);
    if (session) await this.need().post("/v1/auth/signout", { unpair: true }, anyBody, { session }).catch(() => {});
    await this.host.secrets.delete(this.names.session, "other");
    const next: CloudRecord = { ...record, accountId: null, email: null, owner: null, signedIn: false, entitlement: null, refreshedAt: 0, stale: false, aiConsent: false, welcomeAt: 0, hintAt: 0, hintQuietUntil: 0, hintUntil: 0 };
    // the sync engine notes it's leaving the account before the account is forgotten here (A5)
    if (left) await this.host.onSigningOut?.(left).catch((error: unknown) => this.host.log("warn", "a Pro sign-out hook failed", error instanceof Error ? error.name : error));
    await this.save(next);
    this.changed();
    if (left) this.tellSignedOut(left);
    return next;
  }

  private tellSignedIn(accountId: string): void {
    this.hook("in", () => this.host.onSignedIn?.(accountId));
  }

  private tellSignedOut(accountId: string): void {
    this.hook("out", () => this.host.onSignedOut?.(accountId));
  }

  /** the sign-in hooks run in the order they happened, off Pro's own turn */
  private hook(kind: "in" | "out", run: () => void | Promise<void>): void {
    this.hooks = this.hooks.then(run).then(
      () => {},
      (error: unknown) => this.host.log("warn", `a Pro sign-${kind} hook failed`, error instanceof Error ? error.name : error),
    );
  }


  // ───────────────────────────── the purchase ─────────────────────────────

  private need(): CloudClient {
    if (!this.client) throw new RpcError("BAD_REQUEST", L("errors.pro.unavailable"));
    return this.client;
  }

  private async secret(name: string): Promise<string | null> {
    const blob = await this.host.store.secrets.get(name);
    if (!blob) return null;
    return this.host.secrets.open(name, blob, "other");
  }

  /** The install's credential, registering it now if it has none (only ever from something the user did). */
  private async install(record: CloudRecord): Promise<{ record: CloudRecord; auth: CloudAuth }> {
    const secret = record.installId ? await this.secret(this.names.install) : null;
    if (record.installId && secret) return { record, auth: { install: { id: record.installId, secret } } };
    const made = await this.need().post("/v1/installs", {}, installResponse, null);
    // the secret before the id that names it: a crash between leaves an id-less secret, replaced next time
    await this.host.secrets.put(this.names.install, made.installSecret, "other");
    // a new install has no purchase or account the server knows of; the plans read are the server's, kept (plan 308)
    const next: CloudRecord = { ...emptyRecord(record.origin), aiConsent: false, installId: made.installId, catalog: record.catalog, signedOutOf: record.signedOutOf };
    await this.save(next);
    return { record: next, auth: { install: { id: made.installId, secret: made.installSecret } } };
  }

  /**
   * Get Pro (the handler checked the offer applies): a purchase made on Terno's server, kept before the browser opens
   * (a restart after paying finds it), then its checkout opened. A pending one under a day old opens again (rev. 3).
   */
  /**
   * Plan 307: monthly or yearly; a pending checkout is opened again only for the same interval. None said (Open checkout
   * again, an app from before plan 307): the pending one, whichever it sells, else monthly.
   */
  async checkout(chosen?: "month" | "year", askedTier?: string, shown?: number, price?: Price): Promise<void> {
    // plan 462 (Codex review #2): a price shown is a choice, monthly unless said (the contract), never Open checkout again
    const asked = chosen ?? (price ? "month" : undefined);
    this.need();
    const open = this.host.opener();
    if (!open) throw new RpcError("UNAVAILABLE", L("errors.pro.needsDesktop"));
    let url: string;
    try {
      // plan 462: a window that showed a price but not which plans is held to that price
      const revision = asked !== undefined && shown === undefined && price ? await this.revisionAt(askedTier ?? PRO_TIER_ID, asked, price) : shown;
      url = await this.openCheckout(asked, askedTier, revision);
    } catch (error) {
      if (!(error instanceof OfferChanged)) throw error;
      // the owner (2026-11-29): the plans changed since they were shown; at the price shown it goes on, on the plans just
      // read, with nothing said; at another price the window already shows it, and says so
      url = await this.openCheckout(asked, askedTier, await this.offerStill(error.tier, error.interval, price)).catch(settled);
    }
    await this.publish();
    try {
      await open(url);
    } catch {
      throw new RpcError("UNAVAILABLE", L("errors.pro.openFailed"));
    }
  }

  /** the purchases kept, the newest one made; review 2026-11-28 (Astra #1): over the cap, the oldest unpaid go first, a paid one never */
  private async keepClaims(record: CloudRecord, claims: Claim[], made: string): Promise<void> {
    const over = Math.max(0, claims.length - CLAIMS_MAX);
    const dropped = claims.filter((c) => c.state === "pending" && c.id !== made).slice(0, over);
    await this.save({ ...record, claims: claims.filter((c) => !dropped.includes(c)), stale: true });
    for (const c of dropped) await this.host.secrets.delete(this.claimName(c.id), "other");
  }

  // ───────────────────────────── plan 372: Pro through Apple ─────────────────────────────

  /**
   * Get Pro on the iPhone (the handler checked the offer applies): a purchase made on Terno's server and kept here, as a
   * checkout's is, before StoreKit's sheet opens. Its token goes with the purchase (StoreKit's appAccountToken), so the
   * transaction finds it; a pending one is made ready again by the server (the same token, a new proof). Plan 461: for
   * the length chosen (monthly unless said), each its own App Store product.
   */
  async applePrepare(interval: ProInterval = "month"): Promise<ApplePurchase> {
    this.need();
    return this.serial(async () => {
      try {
        return (await this.appleClaim(await this.load(), interval)).made;
      } catch (error) {
        throw cloudRpcError(error);
      }
    });
  }

  /** `/v1/apple/claim`, its proof kept, in the record's turn */
  private async appleClaim(from: CloudRecord, interval: ProInterval): Promise<{ made: ApplePurchase; record: CloudRecord }> {
    const { record, auth } = await this.install(from);
    // an account that already pays for Pro is refused here (`already_subscribed`), never billed twice
    const made = await this.need().post("/v1/apple/claim", { ...(await this.heldSession(record)), interval }, appleClaimResponse, auth);
    // a server that sells another product isn't bought from: StoreKit would sell what the window didn't show
    if (made.productId !== APPLE_PRO_PRODUCTS[interval]) throw new RpcError("UNAVAILABLE", L("errors.pro.planUnavailable"));
    await this.host.secrets.put(this.claimName(made.claimId), made.claimSecret, "other");
    const claims = [...record.claims.filter((c) => c.id !== made.claimId), { id: made.claimId, state: "pending" as const, createdAt: this.host.now(), interval, tier: PRO_TIER_ID }];
    await this.keepClaims(record, claims, made.claimId);
    return { made: { appAccountToken: made.appAccountToken, productId: made.productId }, record: await this.load() };
  }

  /**
   * An App Store transaction (StoreKit's signed JWS: a purchase, a renewal, one approved later, Restore's) sent to Terno's
   * server, which verifies it. Revision 10: the answer says whether StoreKit may finish it: a final one (taken, Pro or
   * not; another account's; refused for good) does, anything else (unreachable, a 5xx, no purchase for it yet) keeps it for
   * the next start. Restore makes a purchase for one the server never heard of (plan 461: after it says so), so it has a home. It
   * goes with the session held here (Astra's review, 4), never one signed out of. Pro then follows as a checkout's does:
   * a paid purchase starts, the account's entitlement is read again.
   *
   * Astra's review, 3: what the server took is written down before StoreKit may finish it: a purchase it paid (its proof,
   * given again) is kept as paid, and the record is marked stale. Starting Pro or reading the entitlement can then fail
   * here (a 5xx) and the next wake still does it. If that can't be written, the transaction isn't finished.
   */
  async appleSubmit(jws: string, restore = false): Promise<AppleSubmitResult> {
    this.need();
    const state = await this.serial(async (): Promise<AppleSubmitState> => {
      try {
        const submit = async (from: CloudRecord) => {
          const installed = await this.install(from);
          return this.need().post("/v1/apple/transactions", { jws, ...(await this.heldSession(installed.record)) }, appleTransactionResponse, installed.auth);
        };
        let answer;
        try {
          answer = await submit(await this.load());
        } catch (error) {
          // plan 461 (Codex critique #5): Restore makes a purchase only for one the server has no home for (`not_found`),
          // never first: an account that already pays (the subscription being restored) is refused a new one
          if (!restore || !(error instanceof CloudRequestError && error.code === "not_found")) throw error;
          answer = await submit((await this.appleClaim(await this.load(), appleIntervalOf(jwsProduct(jws)) ?? "month")).record);
        }
        await this.keepAppleAnswer(answer.claim);
        return answer.state;
      } catch (error) {
        if (error instanceof CloudRequestError && error.code === "already_linked") return "linked";
        if (error instanceof CloudRequestError && error.code === "bad_request" && error.status === 400) return "refused";
        this.host.log("warn", "an App Store transaction wasn't taken yet", error instanceof CloudRequestError ? error.code : error instanceof Error ? error.name : error);
        return "later";
      }
    });
    if (state === "active" || state === "ended") {
      // the purchase it paid starts Pro here; a renewal or a refund reaches the account's entitlement now
      await this.refresh().catch((error: unknown) => this.host.log("warn", "Pro wasn't read after an App Store transaction", error instanceof RpcError ? error.message : error instanceof Error ? error.name : error));
      // plan 344, as a code's restore: Pro that arrives here has Terno AI on with it, unless the user turned it off (plan
      // 461, Codex review #3: a restore the server links to the held account straight away starts no claim, which would)
      if (state === "active")
        await this.serial(async () => {
          const after = await this.load();
          if (after.entitlement && !after.aiConsent && !after.aiOff) await this.save({ ...after, aiConsent: true });
        });
    }
    return { finish: state !== "later", state };
  }

  /** Astra's review, 3 and 11: the server took a transaction; its paid purchase (when given) is kept, and Pro is due a look */
  private async keepAppleAnswer(claim: { claimId: string; claimSecret: string } | undefined): Promise<void> {
    const record = await this.load();
    if (!claim) return this.save({ ...record, stale: true });
    // the proof before the record that names it, as a checkout's: a crash between leaves a proof the record doesn't name
    await this.host.secrets.put(this.claimName(claim.claimId), claim.claimSecret, "other");
    const known = record.claims.find((c) => c.id === claim.claimId);
    const kept: Claim = { ...(known ?? { id: claim.claimId, createdAt: this.host.now(), interval: "month", tier: PRO_TIER_ID }), state: "paid" };
    await this.keepClaims(record, [...record.claims.filter((c) => c.id !== claim.claimId), kept], claim.claimId);
  }

  /** one try at a checkout, on the plans' revision the window showed (or the last read); the checkout's URL */
  private openCheckout(asked: "month" | "year" | undefined, askedTier: string | undefined, shown: number | undefined): Promise<string> {
    return this.serial(async () => {
      let record = await this.load();
      const latest = record.claims.at(-1);
      const pending = latest?.state === "pending" ? latest : undefined;
      const interval = asked ?? pending?.interval ?? "month";
      // plan 308: the plan chosen; none said (Open checkout again, an app from before plan 308): the pending one's, else Pro
      const tier = askedTier ?? (asked === undefined ? pending?.tier : undefined) ?? PRO_TIER_ID;
      // plan 308: on the plans the user was shown (a change since is refused, `offer_changed`, and they're read again)
      // (Codex code review #1: the window's, where it says which it showed)
      const revision = shown ?? record.catalog?.data.revision;
      // plan 459 (Codex review #1): a new choice reopens the pending checkout only on the plans it was opened on, as its
      // price may have changed since; Open checkout again (nothing chosen) reopens it as it is
      if (pending?.checkoutUrl && pending.interval === interval && pending.tier === tier && (asked === undefined || pending.revision === revision) && this.host.now() - pending.createdAt < CLAIM_REUSE_MS && (await this.host.store.secrets.has(this.claimName(pending.id)))) return pending.checkoutUrl;
      try {
        // review #4: the purchases already made are asked about first (unreachable: nothing changes); a paid one is
        // confirmed, never bought again, and a new one is added beside the rest, never in place of one
        if (record.claims.length) {
          record = await this.reconcile(record);
          if (record.claims.some((c) => c.state === "paid")) throw new RpcError("BAD_REQUEST", L("errors.cloud.alreadyPaid"), { state: await this.state() });
        }
        const installed = await this.install(record);
        record = installed.record;
        // plan 372 (Astra's review, 5): with the session held here, so an App Store subscriber isn't sold a second one
        const made = await this.need().post("/v1/checkout", { interval, tier, ...(revision !== undefined ? { revision } : {}), ...(await this.heldSession(record)) }, checkoutResponse, installed.auth);
        if (!checkoutUrlAllowed(made.checkoutUrl)) throw new RpcError("UNAVAILABLE", L("errors.pro.openFailed"));
        // plan 307 (Codex #8): a server that doesn't say it sold what was asked (one from before plan 307 sells monthly
        // whatever it's asked) isn't opened as yearly
        if ((made.interval ?? "month") !== interval) throw new RpcError("UNAVAILABLE", L("errors.pro.yearlyUnavailable"));
        // plan 308: nor as another plan than the one chosen (a server from before plan 308 sells Pro whatever it's asked)
        if ((made.tier ?? PRO_TIER_ID) !== tier) throw new RpcError("UNAVAILABLE", L("errors.pro.planUnavailable"));
        await this.host.secrets.put(this.claimName(made.claimId), made.claimSecret, "other");
        // a checkout the server offered again replaces its own entry (Codex #6), never a second of the same purchase
        const claims = [...record.claims.filter((c) => c.id !== made.claimId), { id: made.claimId, state: "pending" as const, checkoutUrl: made.checkoutUrl, createdAt: this.host.now(), interval, tier, ...(revision !== undefined ? { revision } : {}) }];
        await this.keepClaims(record, claims, made.claimId);
        return made.checkoutUrl;
      } catch (error) {
        if (error instanceof CloudRequestError && error.code === "offer_changed") throw new OfferChanged(tier, interval);
        throw cloudRpcError(error);
      }
    });
  }

  /**
   * The owner (2026-11-29): the plans changed since the window showed them. They're read again (the window updates in
   * place); if the plan is still sold at the price the window showed, the new revision to go on with, said nothing of;
   * otherwise the one fact that stops it: the new price, or that it's no longer sold. Never charged at a price unseen.
   */
  private async offerStill(tier: string, interval: "month" | "year", price: Price | undefined): Promise<number> {
    // a window that didn't say what it showed showed the plans as last read
    const before = (await this.load()).catalog?.data.tiers.find((t) => t.id === tier);
    const was = before && (interval === "year" ? before.year : before.month);
    const shownCents = price ? Math.round(price.amount * 100) : was?.cents;
    const shownCurrency = price?.currency ?? was?.currency;
    if (!(await this.readCatalog(true))) throw new RpcError("UNAVAILABLE", L("errors.cloud.unreachable"));
    return this.soldAt(tier, interval, shownCents, shownCurrency);
  }

  /**
   * Plan 462: a window that showed a price but not which plans (the built-in Pro, or plans read after it drew) buys only
   * at that price: the plans kept, read first where none are (sharing a read under way), must sell it so; then their
   * revision goes with the checkout. A server with no plans (one from before plan 308, a rollback) can't say what it
   * charges, so nothing is bought from it: the price shown is unproven.
   */
  private async revisionAt(tier: string, interval: "month" | "year", price: Price): Promise<number> {
    if (!(await this.load()).catalog && !(await (this.catalogFetch ?? this.readCatalog(true)))) {
      throw new RpcError("UNAVAILABLE", L(this.plansMissing ? "errors.pro.planUnavailable" : "errors.cloud.unreachable"));
    }
    return this.soldAt(tier, interval, Math.round(price.amount * 100), price.currency);
  }

  /** the plans' revision when they sell the plan at the price shown; otherwise the one fact that stops it, said */
  private async soldAt(tier: string, interval: "month" | "year", shownCents: number | undefined, shownCurrency: string | undefined): Promise<number> {
    const record = await this.load();
    const data = record.catalog?.data;
    const sold = data?.tiers.find((t) => t.id === tier);
    const name = (sold ? offerTier(sold, catalogLang()).name : this.tierName(record, tier)) ?? "Pro";
    const now = sold && (interval === "year" ? sold.year : sold.month);
    if (!data || !now) throw new RpcError("BAD_REQUEST", L("errors.cloud.planGone", { name }));
    if (shownCents !== now.cents || shownCurrency !== now.currency) {
      // plan 462: as the windows write it (`es-MX`'s "USD 11.99", not `es`'s "11,99 US$" beside it)
      const amount = new Intl.NumberFormat(localeTag(), { style: "currency", currency: now.currency, maximumFractionDigits: now.cents % 100 ? 2 : 0 }).format(now.cents / 100);
      throw new RpcError("BAD_REQUEST", L(interval === "year" ? "errors.cloud.priceNowYear" : "errors.cloud.priceNowMonth", { name, price: amount }));
    }
    return data.revision;
  }

  // ───────────────────────────── plan 308: the plans ─────────────────────────────

  /**
   * Terno's plans, read when a Pro screen opens (setup's Pro step, My Account): at most hourly, in the user's language,
   * every caller at once sharing one read. Never at launch, never without a configured server; a read that fails keeps
   * what was read before (or the built-in Pro). The windows hear the change.
   */
  async catalog(): Promise<PlanState> {
    if (!this.client) return this.state();
    await this.readCatalog(false);
    return this.state();
  }

  /** true once the plans are as the server has them now (read, or read recently enough); false when a read failed */
  private readCatalog(force: boolean): Promise<boolean> {
    if (!this.client) return Promise.resolve(false);
    // a read the user's refusal asked for never shares one that may decide nothing is due
    if (force && this.catalogFetch) return this.catalogFetch.then(() => this.readCatalog(true));
    this.catalogFetch ??= (async () => {
      const lang = catalogLang();
      const now = this.host.now();
      const kept = (await this.load()).catalog;
      if (!force && kept && kept.lang === lang && now - kept.at < CATALOG_EVERY_MS) return true;
      if (!force && now - this.catalogFailedAt < CATALOG_RETRY_MS) return false;
      let data: PlansResponse;
      try {
        data = await this.need().get(`/v1/plans?lang=${lang}`, plansResponse);
      } catch (error) {
        this.catalogFailedAt = now;
        this.host.log("warn", "Terno's plans weren't read", error instanceof CloudRequestError ? error.code : error instanceof Error ? error.name : error);
        // Codex code review #10: the server says it has no plans (one from before plan 308, a rollback): what it sells is
        // the built-in Pro, not plans kept from a newer one. Unreachable: the last read stands
        // plan 462: set by every read, so an outage after a rollback doesn't keep saying there are no plans
        this.plansMissing = error instanceof CloudRequestError && error.code === "not_found";
        if (kept && error instanceof CloudRequestError && error.code === "not_found") {
          await this.serial(async () => {
            const record = await this.load();
            await this.save({ ...record, catalog: null });
          });
          await this.publish();
        }
        return false;
      }
      this.plansMissing = false;
      await this.serial(async () => {
        const record = await this.load();
        await this.save({ ...record, catalog: { lang, at: now, data } });
      });
      if (!kept || kept.lang !== lang || JSON.stringify(kept.data) !== JSON.stringify(data)) await this.publish();
      return true;
    })().finally(() => {
      this.catalogFetch = null;
    });
    return this.catalogFetch;
  }

  /**
   * Plan 308: Upgrade. The account's subscription moved to a higher tier through Creem's change API on Terno's server
   * (the difference charged now, as My Account says before the click), on the plans the user was shown; the new
   * entitlement, which names the tier, is verified and kept, and the AI pause (the old tier's limit) lifts.
   */
  async change(tier: string, shown: number, interval: "month" | "year", price?: Price): Promise<PlanState> {
    this.need();
    try {
      await this.changeAt(tier, shown, interval);
    } catch (error) {
      if (!(error instanceof OfferChanged)) throw error;
      // the owner (2026-11-29): at the price shown it goes on, on the plans just read; else the new price, said
      await this.changeAt(tier, await this.offerStill(tier, interval, price), interval).catch(settled);
    }
    return this.publish();
  }

  private changeAt(tier: string, shown: number, interval: "month" | "year"): Promise<void> {
    return this.serial(async () => {
      const record = await this.verify();
      if (!this.pro(record)) throw new RpcError("BAD_REQUEST", L("errors.cloud.notPro"));
      const session = this.refreshable(record) ? await this.secret(this.names.session) : null;
      if (!session) throw new RpcError("BAD_REQUEST", L("errors.cloud.notSignedIn"));
      try {
        // Codex code review #1: on the plans and the price the window showed, never ones read since
        const { token } = await this.need().post("/v1/subscription/change", { tier, revision: shown, interval }, changeResponse, { session });
        const check = await verifyEntitlement(token, this.keys, this.host.now());
        // what doesn't verify isn't kept: the change is the server's, and the next refresh reads it
        if (!check.ok || check.payload.accountId !== record.accountId) throw new RpcError("UNAVAILABLE", L("errors.cloud.refused"));
        await this.save({ ...record, entitlement: token, refreshedAt: this.host.now(), stale: false }, check.payload);
        this.paused = null;
        this.changed();
      } catch (error) {
        if (error instanceof CloudRequestError && error.code === "unauthorized") await this.signedOut(record);
        if (error instanceof CloudRequestError && error.code === "offer_changed") throw new OfferChanged(tier, interval);
        throw cloudRpcError(error);
      }
    });
  }

  /** Plan 308: the relay's hint, kept (at most hourly) and shown as the upgrade prompt where a higher tier is sold. */
  noteHint(until: number | null = null): void {
    if (!this.client || !this.isPro()) return;
    const now = this.host.now();
    // a new renewal date (a new month) is kept at once; the same hint again, at most hourly
    if (now - this.hintKeptAt < HINT_SAVE_EVERY_MS && (until === null || until === this.record?.hintUntil)) return;
    this.hintKeptAt = now;
    // the account it was heard for (Codex code review #12): kept only while that one is still signed in
    const account = this.record?.accountId ?? null;
    void this.serial(async () => {
      const record = await this.load();
      if (record.accountId !== account) return;
      await this.save({ ...record, hintAt: now, ...(until !== null ? { hintUntil: until } : {}) });
    })
      // the prompt names the plan up: the plans read if they're due
      .then(() => this.readCatalog(false))
      .then(() => this.publish())
      .catch((error: unknown) => this.host.log("warn", "Pro's upgrade hint wasn't kept", error instanceof Error ? error.name : error));
  }

  /**
   * Plan 308: the upgrade prompt's ×: it stays away until next month (Codex code review #12: the period's end where it's
   * monthly and sooner, else 30 days), when a new month's use may bring it back.
   */
  async dismissHint(): Promise<PlanState> {
    if (!this.client) return this.state();
    await this.serial(async () => {
      const record = await this.verify();
      const now = this.host.now();
      const end = record.hintUntil > now ? record.hintUntil : this.verified?.interval === "month" && this.verified.periodEnd > now ? this.verified.periodEnd : Infinity;
      await this.save({ ...record, hintQuietUntil: Math.min(now + HINT_QUIET_MS, end) });
    });
    return this.publish();
  }

  /** How the purchases stand on Terno's server (paid yet?); nothing is asked when there's none. */
  async claimStatus(): Promise<PlanState> {
    if (!this.client) return this.state();
    let failure: unknown = null;
    let refused: CloudRequestError | null = null;
    await this.serial(async () => {
      const record = await this.load();
      if (!record.claims.length) return;
      try {
        await this.reconcile(record);
        refused = await this.activatePaid();
      } catch (error) {
        failure = error;
      }
    });
    // Codex code review #7: what was learned is shown even when starting Pro then failed (paid, not still in the browser)
    const state = await this.publish();
    if (failure) throw cloudRpcError(failure);
    const why = refused as CloudRequestError | null;
    if (why && state.plan.tier !== "pro") throw why.code === "not_pro" ? new RpcError("UNAVAILABLE", L("errors.cloud.startNotPro"), { cloud: why.code, state }) : cloudRpcError(why);
    return state;
  }

  /**
   * The server's word on each purchase, kept (in the purchase's turn). One goes only when the server says it's redeemed
   * or gone (void, or past its 30 days from the payment, which only the server knows), or when an unpaid checkout has
   * been abandoned for `CLAIM_KEPT_MS`; one whose proof is gone can't be asked about or redeemed. Review 2026-11-28
   * (Astra #1, Fable #9): never on this device's clock alone for one that's paid. A failure changes nothing.
   */
  private async reconcile(record: CloudRecord): Promise<CloudRecord> {
    this.claimAskedAt = this.host.now();
    const install = record.installId ? await this.secret(this.names.install) : null;
    if (!install || !record.installId) return record;
    const auth: CloudAuth = { install: { id: record.installId, secret: install } };
    const kept: Claim[] = [], gone: Claim[] = [];
    for (const claim of record.claims) {
      const proof = await this.secret(this.claimName(claim.id));
      if (!proof) {
        gone.push(claim);
        continue;
      }
      const status = await this.need().post("/v1/claims/status", { claimId: claim.id, claimSecret: proof }, claimStatusResponse, auth);
      // plan 344 (Codex critique #7, code review #4): one the server already moved to an account is a start or a
      // redemption whose answer was lost: kept as paid, so it's asked again (answered with a session, or the same
      // account's entitlement; another's is refused and goes), and Pro, Terno AI and the welcome are set as it ends
      if (status.state === "redeemed") kept.push({ ...claim, state: "paid" });
      else if (status.state === "paid" || (status.state === "pending" && this.host.now() - claim.createdAt <= CLAIM_KEPT_MS)) kept.push({ ...claim, state: status.state });
      else gone.push(claim);
    }
    const next = { ...record, claims: kept };
    await this.save(next);
    for (const c of gone) await this.host.secrets.delete(this.claimName(c.id), "other");
    return next;
  }

  /**
   * A code to the Terno account's address: Pro is confirmed, or restored, by the person it belongs to. Plan 320 §3.4: the
   * owner's address unless another is given (a Terno account whose mailbox this Mac doesn't hold); a Mac still needs an
   * owner, whose address is kept with the sign-in.
   */
  async sendCode(email?: string): Promise<{ email: string; device?: true }> {
    this.need();
    return this.serial(async () => {
      // plan 304 (Codex critique #8): the owner read in the send's own turn
      const owner = await this.host.store.owner.get();
      if (!owner) throw new RpcError("BAD_REQUEST", L("errors.cloud.needsOwner"));
      const to = email?.trim() || owner.email;
      try {
        const { record, auth } = await this.install(await this.load());
        const mailbox = await this.host.mailboxOf?.(to);
        // plan 320, the one-code design (A): another address whose mailbox isn't here asks a code join with its code, so
        // the code another device of that account shows signs this one in too; any other send ends an earlier one's
        // staged, and kept only once the send went (the Codex review, 10: a refused resend keeps the join a member shows)
        const device = !!email?.trim() && typeof mailbox !== "number" && !this.host.standIn ? { joinId: randomB64(16), nN: randomB64(16) } : null;
        const sent = await this.need().post("/v1/auth/code", { email: to, ...(device ? { device } : {}) }, codeSentResponse, auth);
        if (device) await this.keepDeviceJoin(to, owner.email, device);
        else if (record.deviceJoin) await this.dropDeviceJoin();
        // plan 304 (Codex review #2): the code before this one is retired by the server, so is its watch
        this.endChallenge();
        // where the code will land and who it comes from, for its watch (none when it wasn't mailed, or when the address
        // isn't a mailbox on this Mac: plan 320, typed from wherever it's read). Review #1: when it was sent by the
        // server's own clock (its expiry less the code's life), not this device's
        if (sent.from && typeof mailbox === "number") {
          this.challenge = { id: ++this.challengeSeq, accountId: mailbox, email: to, fromEmail: sent.from, sentAt: sent.expiresAt - CODE_TTL_MS, until: sent.expiresAt };
        }
        // the field takes the 8 digits another device shows only when this send asked a join (the Codex review, 1)
        return { email: to, ...(device ? { device: true as const } : {}) };
      } catch (error) {
        throw cloudRpcError(error, "code");
      }
    });
  }

  /** Plan 304: the code waiting to be confirmed, while it's good: the mailbox it lands in, its address and its sender. */
  codeChallenge(): { id: number; accountId: number; email: string; fromEmail: string; sentAt: number; until: number } | null {
    const c = this.challenge;
    return c && c.until > this.host.now() ? c : null;
  }

  private endChallenge(): void {
    if (!this.challenge) return;
    this.challenge = null;
    this.host.codeEnded?.();
  }

  /**
   * The code: signed in to the Terno account (plan 320: the owner's address unless another is given), a paid purchase
   * moved to it (single use, idempotent on the server), then the account's entitlement fetched and verified. Pro starts
   * here. The owner's address is kept with the sign-in; another account held here is left first.
   */
  async verifyCode(code: string, address?: string): Promise<PlanState> {
    const client = this.need();
    let unpaid = false;
    let email = "";
    await this.serial(async () => {
      try {
        // the owner read here, in the purchase's turn: an owner change waits for it (review #10, `exclusive`)
        const owner = await this.host.store.owner.get();
        if (!owner) throw new RpcError("BAD_REQUEST", L("errors.cloud.needsOwner"));
        email = address?.trim() || owner.email;
        let record = await this.load();
        const install = record.installId ? await this.secret(this.names.install) : null;
        if (!record.installId || !install) throw new RpcError("BAD_REQUEST", L("errors.cloud.sendFirst"));
        const installAuth: CloudAuth = { install: { id: record.installId, secret: install } };
        const signed = await client.post("/v1/auth/code/verify", { email, code }, sessionResponse, installAuth);
        // plan 304 (Codex review #4): the server took the code: nothing watches for it any more, whatever follows
        this.endChallenge();
        if (normal(signed.email) !== normal(email)) throw new RpcError("BAD_REQUEST", L("errors.cloud.wrongAccount"));
        record = await this.keepSignIn(record, signed, owner.email);
        // plan 320: a purchase made on this Mac goes to the account the person here just proved, whatever its address,
        // while the owner is still the one it was signed in under (an owner change meanwhile leaves it, so nothing moves)
        const now = await this.host.store.owner.get();
        let entitled = false;
        if (now && normal(now.email) === normal(owner.email)) ({ record, unpaid, entitled } = await this.redeemClaims(record, signed.session, true));
        if (!entitled) await this.fetchEntitlement(record, signed.session);
        // plan 344: Pro restored here has Terno AI on with it, unless the user turned it off
        const after = await this.load();
        if (after.entitlement && !after.aiConsent && !after.aiOff) await this.save({ ...after, aiConsent: true });
      } catch (error) {
        throw cloudRpcError(error);
      }
    });
    const state = await this.publish();
    // signed in, but nothing to show for it yet: say which (the purchase still being paid, or no Pro on that account)
    // (an owner change since: the plan as it is, which asks the new owner to confirm)
    if (state.plan.tier === "free" && !state.purchase?.signInAgain) throw unpaid ? new RpcError("BAD_REQUEST", L("errors.cloud.notPaid"), { state }) : new RpcError("NOT_FOUND", L("errors.cloud.noPro", { email }), { state });
    return state;
  }

  /**
   * Moves a purchase to the signed-in account: the first paid one, else (`pending` too) any still being paid, which the
   * server may have seen paid meanwhile. Review 2026-11-28: the redemption's own entitlement is verified and kept with
   * the claim's removal (Astra #7: a lost connection after it no longer leaves a paid customer Free); a refusal for one
   * purchase skips it rather than failing the sign-in, and one the server no longer has goes (Fable #4). A network
   * failure keeps every purchase for the next try.
   */
  private async redeemClaims(record: CloudRecord, session: string, pending: boolean): Promise<{ record: CloudRecord; unpaid: boolean; entitled: boolean }> {
    const client = this.need();
    const order = [...record.claims.filter((c) => c.state === "paid"), ...(pending ? record.claims.filter((c) => c.state === "pending") : [])];
    let unpaid = false;
    for (const claim of order) {
      const proof = await this.secret(this.claimName(claim.id));
      if (!proof) continue;
      let token: string | null;
      try {
        token = (await client.post("/v1/claims/redeem", { claimId: claim.id, claimSecret: proof }, entitlementResponse, { session })).token;
      } catch (error) {
        if (!(error instanceof CloudRequestError)) throw error;
        // still being paid: it stays, and the next code or wake-up redeems it
        if (error.code === "claim_not_paid") {
          unpaid = true;
          continue;
        }
        // the server no longer has it to give (void, expired, someone else's): it goes; the account may be Pro anyway
        if (error.code === "not_found" || error.code === "claim_used") {
          record = { ...record, claims: record.claims.filter((c) => c.id !== claim.id) };
          await this.save(record);
          await this.host.secrets.delete(this.claimName(claim.id), "other");
          continue;
        }
        // not Pro just now (a renewal, a refund being sorted out): kept, and asked about again later
        if (error.code === "not_pro") continue;
        throw error;
      }
      const check = token ? await verifyEntitlement(token, this.keys, this.host.now()) : null;
      const payload = check?.ok && check.payload.accountId === record.accountId ? check.payload : null;
      const entitlement = payload ? token : null;
      // plan 344: a purchase made Pro here: Terno AI on with it (unless turned off), and its welcome due
      record = { ...record, claims: record.claims.filter((c) => c.id !== claim.id), ...(entitlement ? { entitlement, refreshedAt: this.host.now(), stale: false, aiConsent: record.aiConsent || !record.aiOff, welcomeAt: this.host.now() } : {}) };
      await this.save(record, entitlement ? payload : undefined);
      await this.host.secrets.delete(this.claimName(claim.id), "other");
      return { record, unpaid: false, entitled: entitlement !== null };
    }
    return { record, unpaid, entitled: false };
  }

  private async fetchEntitlement(record: CloudRecord, session: string): Promise<void> {
    let token: string | null;
    let hints: { others?: number; codeFrom?: string } = {};
    try {
      const res = await this.need().post("/v1/entitlement", {}, entitlementResponse, { session });
      token = res.token;
      hints = res;
    } catch (error) {
      // 404: the account has no Pro to give
      if (!(error instanceof CloudRequestError && error.code === "not_found")) throw error;
      token = null;
    }
    // what doesn't verify isn't kept: Pro comes only from a token this build trusts
    const check = token ? await verifyEntitlement(token, this.keys, this.host.now()) : null;
    const payload = check?.ok && check.payload.accountId === record.accountId ? check.payload : null;
    const entitlement = payload ? token : null;
    await this.save({ ...record, entitlement, refreshedAt: this.host.now(), stale: false, ...joinHintsOf(hints, record) }, payload);
  }

  /** The linked account's Pro, asked for again (and a pending purchase's state). */
  async refresh(): Promise<PlanState> {
    if (!this.client) return this.state();
    if ((await this.load()).claims.length) await this.claimStatus();
    await this.refreshEntitlement();
    return this.publish();
  }

  private refreshEntitlement(): Promise<void> {
    return this.serial(async () => {
      const record = await this.verify();
      if (!this.refreshable(record)) return;
      const session = await this.secret(this.names.session);
      if (!session) return this.signedOut(record);
      try {
        await this.fetchEntitlement(record, session);
      } catch (error) {
        if (error instanceof CloudRequestError && error.code === "unauthorized") return this.signedOut(record);
        throw cloudRpcError(error);
      }
    });
  }

  /** the server no longer takes the session (expired, revoked): Pro holds on its token; signing in again renews it */
  private async signedOut(record: CloudRecord): Promise<void> {
    this.sessionEnded();
    await this.host.secrets.delete(this.names.session, "other");
    await this.save({ ...record, signedIn: false });
    this.changed();
  }

  /** Manage subscription: Creem's page for the account, in the browser; Pro is asked for again at the next wake-up. */
  async portal(): Promise<void> {
    const open = this.host.opener();
    if (!open) throw new RpcError("UNAVAILABLE", L("errors.pro.needsDesktop"));
    const url = await this.serial(async () => {
      const record = await this.load();
      const session = this.refreshable(record) ? await this.secret(this.names.session) : null;
      if (!session) throw new RpcError("BAD_REQUEST", L("errors.cloud.notSignedIn"));
      try {
        const { url } = await this.need().post("/v1/portal", {}, portalResponse, { session });
        if (!checkoutUrlAllowed(url)) throw new RpcError("UNAVAILABLE", L("errors.cloud.portalFailed"));
        await this.save({ ...record, stale: true });
        return url;
      } catch (error) {
        if (error instanceof CloudRequestError && error.code === "unauthorized") await this.signedOut(record);
        throw cloudRpcError(error);
      }
    });
    try {
      await open(url);
    } catch {
      throw new RpcError("UNAVAILABLE", L("errors.cloud.portalFailed"));
    }
  }

  /** Rev. 7: Use Terno AI (or not). Only under Pro: there's nothing to say yes to otherwise. */
  async consentAi(consent: boolean): Promise<PlanState> {
    this.need();
    await this.serial(async () => {
      const record = await this.verify();
      if (consent && !this.pro(record)) throw new RpcError("BAD_REQUEST", L("errors.cloud.notPro"));
      await this.save({ ...record, aiConsent: consent, aiOff: !consent });
    });
    return this.publish();
  }

  /** The owner, or (plan 347) a dev demo's stand-in address: a demo mailbox has no owner, and its simulated Pro needs one. */
  private async ownerNow(): Promise<{ email: string } | null> {
    const owner = await this.host.store.owner.get();
    if (owner || !this.host.standIn || !this.host.standInOwner) return owner;
    const email = await this.host.standInOwner();
    return email ? { email } : null;
  }

  /** Plan 345: this Mac's newest checkout still being paid (Dev Stuff's simulated payment pays that one), or null. */
  async newestPendingClaim(): Promise<string | null> {
    if (!this.client) return null;
    return (await this.load()).claims.filter((c) => c.state === "pending").at(-1)?.id ?? null;
  }

  /** Plan 344: the welcome for the purchase that started Pro at `at` was seen (a newer one's stays). */
  async welcomeSeen(at: number): Promise<PlanState> {
    if (this.client)
      await this.serial(async () => {
        const record = await this.load();
        if (record.welcomeAt && record.welcomeAt === at) await this.save({ ...record, welcomeAt: 0 });
      });
    return this.publish();
  }

  // ───────────────────────────── plan 320: sharing ─────────────────────────────

  /**
   * Plan 567: cheap in-memory pre-check for idle sync knocks. Returns the linked Pro account's email when Pro may be
   * active, `null` when this install is known not to have active Pro (0 DB reads, Keychain decrypts, or signature
   * checks), or `undefined` before the record has been loaded (caller falls through to `shareAccess()`).
   */
  cachedShareEmail(): string | null | undefined {
    if (!this.client) return null;
    const record = this.record;
    if (!record) return undefined;
    const now = this.host.now();
    // plan 567 (Codex review round 2 #2, round 3 #2): handle time-dependent entitlement state (grace expiry,
    // expired clock rollback, and fromTheFuture recovery) before session (!signedIn) and mailbox-email filtering
    // so listeners never stay stale
    if (record.entitlement) {
      if (this.verifiedToken === record.entitlement) {
        if (this.verified) {
          this.changed();
          if (now >= this.verified.graceUntil) return null;
        }
        if (!this.verified || this.verified.accountId !== record.accountId) return null;
      } else if (this.verifiedExpired?.token === record.entitlement) {
        // forward passes stay 0-cost; a backward clock correction forces one re-verification before any session/email filter
        return now >= this.verifiedExpired.at ? null : undefined;
      } else if (this.verifiedFuture?.token === record.entitlement) {
        // passes still before the token's skew window stay 0-cost; once clock enters validity, re-verify before any filter
        return now < this.verifiedFuture.validFrom ? null : undefined;
      } else {
        // entitlement not yet verified in memory: fall through to verify() once
        return undefined;
      }
    }
    if (!record.signedIn || !record.installId || !record.accountId || !record.email || !record.owner || !record.entitlement) return null;
    return record.email;
  }

  /**
   * Plan 320: who the share routes are called as: the linked Terno account, this install and its session (null: none
   * linked, signed out, or no server). Read fresh each time; no request.
   */
  async shareAccess(): Promise<ShareAccess | null> {
    if (!this.client) return null;
    const record = await this.verify();
    if (!this.linked(record) || !record.signedIn || !record.installId || !record.accountId || !record.email) return null;
    const session = await this.secret(this.names.session);
    return session ? { client: this.client, accountId: record.accountId, email: record.email, installId: record.installId, session, pro: this.pro(record) !== null } : null;
  }

  /** Plan 320: a share route refused the session (`unauthorized`): signed out, as an entitlement refresh would find */
  async shareSessionRefused(session: string): Promise<void> {
    await this.serial(async () => {
      const record = await this.load();
      if (record.signedIn && (await this.secret(this.names.session)) === session) await this.signedOut(record);
    });
    await this.publish();
  }

  /** Plan 320: a code sent for a step-up was used (or given up): its watch ends */
  codeUsed(): void {
    this.endChallenge();
  }

  /**
   * Plan 320 §4.7 item 2 (the design review, A12): how many other installs of the account are signed in. A Mac signed
   * in before this release has never been told: it asks the entitlement once (no code is mailed), and only a "more than
   * none" there leads to a join (and its step-up code).
   */
  async others(): Promise<number | null> {
    const record = await this.load();
    if (!record.signedIn) return null;
    if (record.others === null && this.client) {
      await this.serial(async () => {
        const now = await this.verify();
        const session = await this.secret(this.names.session);
        if (session && now.signedIn) {
          await this.fetchEntitlement(now, session).catch(() => {});
          this.changed();
        }
      });
    }
    return (await this.load()).others;
  }

  /**
   * A sign-in the server took (a code, or the provider's own proof): another Terno account held here is left first (its
   * session ended, unpaired), then this one's session kept, its address no longer one signed out of here, and Devices told
   */
  private async keepSignIn(before: CloudRecord, signed: { session: string; accountId: string; email: string; others?: number; codeFrom?: string }, owner: string): Promise<CloudRecord> {
    let record = before;
    if (record.accountId && record.accountId !== signed.accountId) record = await this.leave(record);
    await this.host.secrets.put(this.names.session, signed.session, "other");
    this.sessionEnded();
    const sameAccount = record.accountId === signed.accountId;
    record = { ...record, accountId: signed.accountId, email: signed.email, owner, signedIn: true, entitlement: sameAccount ? record.entitlement : null, aiConsent: sameAccount && record.aiConsent, ...(sameAccount ? {} : { hintAt: 0, hintQuietUntil: 0, hintUntil: 0, welcomeAt: 0 }), ...joinHintsOf(signed, record), signedOutOf: record.signedOutOf.filter((e) => e !== normal(signed.email)) };
    await this.save(record);
    this.tellSignedIn(signed.accountId);
    return record;
  }

  /** the device join a send just carried, kept (its session token first, in the secret store); it replaces any before */
  private async keepDeviceJoin(to: string, owner: string, device: { joinId: string; nN: string }): Promise<void> {
    await this.dropDeviceJoin();
    await this.host.secrets.put(this.names.deviceToken, randomB64(32), "other");
    await this.save({ ...(await this.load()), deviceJoin: { email: normal(to), owner: normal(owner), ...device, until: this.host.now() + DEVICE_JOIN_MS, accountId: null } });
  }

  /**
   * The device join goes (a new send, Sign out, another owner). One whose commit already admitted this Mac, its session
   * never had, leaves that account's key and standing here behind: they go as a sign-out's do (the Codex review, 5).
   */
  private async dropDeviceJoin(): Promise<void> {
    const record = await this.load();
    const d = record.deviceJoin;
    if (d) await this.save({ ...record, deviceJoin: null });
    await this.host.secrets.delete(this.names.deviceToken, "other");
    if (d?.accountId && !(record.signedIn && record.accountId === d.accountId)) this.tellSignedOut(d.accountId);
  }

  /** the device join still usable under this owner (null: none, run out, or asked under another owner) */
  private async liveDeviceJoin(record: CloudRecord): Promise<NonNullable<CloudRecord["deviceJoin"]> | null> {
    const d = record.deviceJoin;
    const owner = await this.host.store.owner.get();
    return d && d.until > this.host.now() && owner && normal(owner.email) === d.owner ? d : null;
  }

  /**
   * Plan 320, the one-code design (A): what pairing with the code another device shows needs here, before any session
   * (null: no code was sent for another address, or it ran out)
   */
  async deviceIntent(): Promise<DeviceIntent | null> {
    if (!this.client) return null;
    const record = await this.load();
    const d = await this.liveDeviceJoin(record);
    const secret = record.installId ? await this.secret(this.names.install) : null;
    return d && record.installId && secret ? { client: this.client, install: { id: record.installId, secret }, email: d.email, joinId: d.joinId, nN: d.nN } : null;
  }

  /**
   * …the join this Mac asked with its code to `email`, for the join it makes once signed in by that code's email instead:
   * the same join, so a code another device shows for it still works (the critique of A, 10)
   */
  async preJoinFor(email: string): Promise<{ joinId: string; nN: string } | null> {
    if (!this.client) return null;
    const d = await this.liveDeviceJoin(await this.load());
    return d && d.email === normal(email) ? { joinId: d.joinId, nN: d.nN } : null;
  }

  /**
   * …a member's commit admitted this Mac to `accountId`'s devices, for the join `joinId` (kept before its key, so a quit
   * between still asks for the session: the Codex review, 9): the session comes next, again after a restart. False: that
   * join was replaced or dropped meanwhile (the Codex review, 5), and nothing is kept for it.
   */
  async deviceCommitted(joinId: string, accountId: string): Promise<boolean> {
    return this.serial(async () => {
      const record = await this.load();
      const d = await this.liveDeviceJoin(record);
      if (!d || d.joinId !== joinId) return false;
      await this.save({ ...record, deviceJoin: { ...d, accountId } });
      return true;
    });
  }

  /**
   * …and the session for it: the grant that commit left, exchanged for the token kept since the code was sent (the same
   * token again after a lost answer is the same success). The answer must be for the address and account the join was
   * for; then it's kept as a sign-in is, the entitlement verified, and Terno AI on as a restore turns it on.
   */
  async deviceSession(): Promise<PlanState> {
    const client = this.need();
    await this.serial(async () => {
      try {
        let record = await this.load();
        const d = await this.liveDeviceJoin(record);
        const owner = await this.host.store.owner.get();
        const token = await this.secret(this.names.deviceToken);
        const install = record.installId ? await this.secret(this.names.install) : null;
        if (!d || !d.accountId || !owner || !token || !install || !record.installId) throw new RpcError("BAD_REQUEST", L("errors.cloud.sendFirst"));
        const signed = await client.post("/v1/auth/device", { email: d.email, joinId: d.joinId, token }, sessionResponse, { install: { id: record.installId, secret: install } });
        if (normal(signed.email) !== d.email || signed.accountId !== d.accountId) throw new RpcError("BAD_REQUEST", L("errors.cloud.wrongAccount"));
        record = await this.keepSignIn(record, signed, owner.email);
        await this.finishDevice(record, signed.session);
      } catch (error) {
        throw cloudRpcError(error);
      }
    });
    return this.publish();
  }

  /** a device sign-in's last steps, again after a quit once signed in (the Codex review, 9): Pro, Terno AI, nothing kept */
  private async finishDevice(record: CloudRecord, session: string): Promise<void> {
    await this.fetchEntitlement(record, session);
    const after = await this.load();
    await this.save({ ...after, deviceJoin: null, ...(after.entitlement && !after.aiConsent && !after.aiOff ? { aiConsent: true } : {}) });
    await this.host.secrets.delete(this.names.deviceToken, "other");
  }

  /** at start: a device sign-in a quit cut short, its session asked for, or its last steps taken */
  private async resumeDevice(record: CloudRecord): Promise<void> {
    const d = record.deviceJoin;
    if (!d?.accountId) return;
    if (!record.signedIn) return void (await this.deviceSession());
    if (record.accountId !== d.accountId) return;
    await this.serial(async () => {
      const session = await this.secret(this.names.session);
      if (session) await this.finishDevice(await this.load(), session);
    });
    await this.publish();
  }

  /**
   * Plan 320 (owner, 2026-12-08): Pro from the connected account itself. Before a Google or Microsoft sign-in opens to
   * connect a mailbox, a one-time value from Terno for it (null: not looked for: signed in already, no server, or it
   * couldn't be had, and the connect goes on without it).
   */
  async providerNonce(): Promise<string | null> {
    if (!this.client || this.host.standIn) return null;
    return this.serial(async () => {
      const record = await this.load();
      if (record.signedIn) return null;
      const { auth } = await this.install(record);
      return (await this.need().post("/v1/auth/provider/nonce", {}, providerNonceResponse, auth)).nonce;
    }).catch(() => null);
  }

  /**
   * …and that sign-in's ID token, once the mailbox is connected: where Terno's server finds Pro for the address the
   * provider proves, this Mac is signed in to it, nothing typed, and Pro starts (no purchase made here is moved by it,
   * Codex's critique #6). Nothing where it hasn't: no account, no session. Never for an address signed out of here, never
   * over a sign-in. True when Pro started.
   */
  async signInWithProvider(provider: "google" | "microsoft", idToken: string, email: string): Promise<boolean> {
    if (!this.client || this.host.standIn) return false;
    const address = normal(email);
    const started = await this.serial(async () => {
      let record = await this.load();
      if (record.signedIn || record.signedOutOf.includes(address) || !record.installId) return false;
      const owner = await this.host.store.owner.get();
      const install = await this.secret(this.names.install);
      if (!owner || !install) return false;
      const res = await this.need().post("/v1/auth/provider", { provider, idToken }, providerSignInResponse, { install: { id: record.installId, secret: install } });
      if (!res.pro || normal(res.email) !== address) return false;
      // still not signed in, and still the same owner, now that the answer is here
      if ((await this.load()).signedIn || normal((await this.host.store.owner.get())?.email ?? "") !== normal(owner.email)) return false;
      record = await this.keepSignIn(await this.load(), res, owner.email);
      await this.fetchEntitlement(record, res.session);
      const after = await this.load();
      if (after.entitlement && !after.aiConsent && !after.aiOff) await this.save({ ...after, aiConsent: true });
      return !!(await this.load()).entitlement;
    }).catch((error: unknown) => {
      this.host.log?.("warn", "pro from the connected account failed", error instanceof Error ? error.name : error);
      return false;
    });
    await this.publish();
    return started;
  }

  /** Plan 320 §4.7 item 1: the address Terno's sign-in mail comes from, as the server said (the knock's sender) */
  async codeFrom(): Promise<string | null> {
    return (await this.load()).codeFrom ?? this.challenge?.fromEmail ?? null;
  }

  // ───────────────────────────── ProAccess ─────────────────────────────

  isPro(): boolean {
    return !!this.record && this.pro(this.record) !== null;
  }

  managedConsent(): boolean {
    return this.isPro() && !!this.record?.aiConsent;
  }

  relayOrigin(): string | null {
    return this.client ? this.origin : null;
  }

  async aiCredential(signal?: AbortSignal, rejected?: string): Promise<AiCredential> {
    const record = await this.verify();
    if (!this.pro(record)) throw new ProAccessError("notPro");
    if (!record.aiConsent) throw new ProAccessError("noConsent");
    if (!record.signedIn) throw new ProAccessError("signedOut");
    const now = this.host.now();
    // the relay refused that one: never handed back
    if (rejected && this.credential?.token === rejected) this.dropCredential();
    if (this.credential && this.credential.expiresAt - CREDENTIAL_MARGIN_MS > now) return this.credential;
    // one fetch for every caller at once, bound to the session it was asked under (review #9); no caller's signal
    // cancels it for the others (review 2026-11-28, Fable #5): each caller stops waiting on its own
    if (this.credentialFetch) return untilAborted(this.credentialFetch, signal);
    const generation = this.session;
    const current = () => generation === this.session;
    const fetching = (async () => {
      const session = await this.secret(this.names.session);
      if (!session) throw new ProAccessError("signedOut");
      try {
        const credential = await this.need().post("/v1/ai/credential", {}, aiCredentialResponse, { session });
        // a sign-in or sign-out since: this answer was for a session that's gone, so it isn't kept
        if (current()) this.credential = credential;
        return credential;
      } catch (error) {
        if (error instanceof CloudRequestError && error.code === "unauthorized") {
          // only the session it was asked under is signed out, never a newer one
          if (current()) {
            await this.serial(async () => {
              if (current()) await this.signedOut(await this.load());
            });
            void this.publish();
          }
          throw new ProAccessError("signedOut");
        }
        if (error instanceof CloudRequestError && error.code === "not_pro") {
          // the server says Pro ended before the token did: asked for again, so the app follows
          void this.refresh().catch(() => {});
          throw new ProAccessError("notPro");
        }
        throw new ProAccessError("unavailable", { cause: error });
      }
    })().finally(() => {
      if (this.credentialFetch === fetching) this.credentialFetch = null;
    });
    this.credentialFetch = fetching;
    return untilAborted(fetching, signal);
  }

  pausedUntil(): number | null {
    return this.paused !== null && this.paused > this.host.now() ? this.paused : null;
  }

  notePaused(until: number): void {
    this.paused = until;
    this.changed();
    // plan 308: the pause's note offers the plan up: the plans read if they're due
    if (this.isPro()) void this.readCatalog(false).then(() => this.publish(), () => {});
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private dropCredential(): void {
    this.credential = null;
  }

  /** the session was replaced or dropped: what was fetched or asked under the old one no longer applies */
  private sessionEnded(): void {
    this.session++;
    this.credential = null;
    this.credentialFetch = null;
    // review 2026-11-28 (Astra #8): the AI pause was the old account's budget, not the new one's
    this.paused = null;
  }

  sessionGeneration(): number {
    return this.session;
  }

  /**
   * Review #10: work that must not interleave with the purchase's (an owner change): it waits for what's running, and
   * nothing of the purchase's starts until it's done.
   */
  exclusive<T>(work: () => Promise<T>): Promise<T> {
    return this.serial(work);
  }
}

/** Plan 308: the server refused a checkout or a change because the plans changed since the window showed them. */
class OfferChanged extends Error {
  constructor(
    readonly tier: string,
    readonly interval: "month" | "year",
  ) {
    super("offer_changed");
  }
}

/** a second try refused as stale too (the plans changed again at once): said as the server being busy, never a loop */
function settled(error: unknown): never {
  if (error instanceof OfferChanged) throw new RpcError("UNAVAILABLE", L("errors.cloud.unreachable"));
  throw error;
}

/** A shared promise, with this caller free to stop waiting when its own signal aborts (the promise goes on for others). */
function untilAborted<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener("abort", stop);
        resolve(v);
      },
      (e: unknown) => {
        signal.removeEventListener("abort", stop);
        reject(e);
      },
    );
  });
}
