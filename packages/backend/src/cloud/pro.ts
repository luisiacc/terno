import { aiCredentialResponse, checkoutResponse, claimStatusResponse, entitlementResponse, installResponse, portalResponse, sessionResponse, verifyEntitlement, type AiCredential, type EntitlementPayload, type TrustedKey } from "@terno/cloud-protocol";
import { checkoutUrlAllowed, NO_PRO_OFFER, PRO_MONTHLY, type PlanState, type Purchase } from "@terno/core";
import { RpcError } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import type { MailStore } from "@terno/store";
import { ProAccessError, type ProAccess } from "../pro/types";
import type { SecretAccess } from "../secret-access";
import { CloudClient, CloudRequestError, cloudOrigin, type CloudAuth } from "./client";
import { emptyRecord, loadRecord, saveRecord, SECRET, type CloudRecord } from "./record";

/** Plan 298 rev. 3: a pending checkout this young is opened again rather than a second one made. */
export const CLAIM_REUSE_MS = 24 * 60 * 60_000;
/** §4: the entitlement is asked for again on a wake-up once Pro's period ends within this. */
export const REFRESH_WITHIN_MS = 7 * 24 * 60 * 60_000;
/** …but not more often than this at wake-ups (a window brought to the front again and again) */
export const REFRESH_EVERY_MS = 60 * 60_000;
/** a pending purchase is asked about at most this often at wake-ups */
export const CLAIM_EVERY_MS = 10_000;
/** the relay's credential is fetched again this long before it expires */
const CREDENTIAL_MARGIN_MS = 60_000;

/** an answer whose body says nothing more than that it worked */
const anyBody = { safeParse: (data: unknown) => ({ success: true as const, data }) };
const normal = (email: string) => email.trim().toLowerCase();

export interface ProHost {
  store: Pick<MailStore, "settings" | "secrets" | "owner">;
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
  log(level: "info" | "warn", message: string, extra?: unknown): void;
}

/** A refusal from Terno's server as the user reads it: what happened and what to do, never the server's words. */
export function cloudRpcError(error: unknown): RpcError {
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
      return new RpcError("BAD_REQUEST", L("errors.cloud.tooManyTries"), details);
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
  private ownerEmail: string | null = null;
  /** every change to the record, one at a time (two clicks never make two purchases) */
  private chain: Promise<unknown> = Promise.resolve();
  private credential: AiCredential | null = null;
  private credentialFetch: Promise<AiCredential> | null = null;
  private paused: number | null = null;
  private readonly listeners = new Set<() => void>();
  /** what onChange listeners last saw */
  private seen = "";
  private claimAskedAt = -Infinity;

  constructor(private readonly host: ProHost) {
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
    this.record = await loadRecord(this.host.store, this.origin);
    return this.record;
  }

  private async save(record: CloudRecord): Promise<void> {
    await saveRecord(this.host.store, record);
    this.record = record;
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.chain.then(work, work);
    this.chain = run.catch(() => {});
    return run;
  }

  /** Verifies the stored entitlement now (signature, key, clock, grace) and reads the owner: on start and every use. */
  private async verify(): Promise<CloudRecord> {
    const record = await this.load();
    this.ownerEmail = this.origin ? ((await this.host.store.owner.get())?.email ?? null) : null;
    const check = record.entitlement ? await verifyEntitlement(record.entitlement, this.keys, this.host.now()) : null;
    this.verified = check?.ok ? check.payload : null;
    this.changed();
    return record;
  }

  /** rev. 5: the signed-in Terno account is this install's owner, by address */
  private linked(record: CloudRecord): boolean {
    return !!record.accountId && !!record.email && !!this.ownerEmail && normal(record.email) === normal(this.ownerEmail);
  }

  private pro(record: CloudRecord): EntitlementPayload | null {
    const v = this.verified;
    if (!v || !this.linked(record) || v.accountId !== record.accountId) return null;
    return this.host.now() < v.graceUntil ? v : null;
  }

  private snapshot(record: CloudRecord): PlanState {
    if (!this.client) return { plan: { tier: "free" }, offer: NO_PRO_OFFER };
    const pro = this.pro(record);
    const claim = record.claim?.state === "pending" || record.claim?.state === "paid" ? record.claim.state : "none";
    const purchase: Purchase = {
      claim,
      account: record.email,
      signInAgain: !!record.email && (!record.signedIn || !this.linked(record)),
      aiConsent: record.aiConsent,
    };
    return { plan: pro ? { tier: "pro", renews: pro.renews, periodEnd: pro.periodEnd } : { tier: "free" }, offer: { available: true, monthly: { ...PRO_MONTHLY } }, purchase };
  }

  /** The plan as of now, its entitlement verified again (plan 85 revision 6: on each use). */
  async state(): Promise<PlanState> {
    if (!this.client) return this.snapshot(emptyRecord(""));
    return this.snapshot(await this.verify());
  }

  private async publish(): Promise<PlanState> {
    const state = await this.state();
    this.host.emit(state);
    return state;
  }

  /** tells the AI service when what it reads changed */
  private changed(): void {
    const record = this.record;
    const key = record ? `${this.isPro()}|${record.aiConsent}|${this.pausedUntil()}|${record.signedIn}|${record.accountId}` : "";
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
  async start(): Promise<void> {
    if (!this.client) return;
    await this.verify();
    this.focused();
  }

  /** A window came to the front (plan 176's focus): a pending purchase asked about, a due entitlement refreshed. */
  focused(): void {
    if (!this.client) return;
    void this.wake().catch((error: unknown) => this.host.log("warn", "Pro's wake-up failed", error instanceof CloudRequestError ? error.code : error instanceof Error ? error.name : error));
  }

  private async wake(): Promise<void> {
    const record = await this.load();
    const now = this.host.now();
    if ((record.claim?.state === "pending" || record.claim?.state === "paid") && now - this.claimAskedAt >= CLAIM_EVERY_MS) await this.claimStatus();
    const current = await this.verify();
    if (!this.refreshable(current)) return;
    const end = this.verified?.periodEnd;
    const due = current.stale || !current.entitlement || (end !== undefined && end - now < REFRESH_WITHIN_MS);
    if (due && (current.stale || now - current.refreshedAt >= REFRESH_EVERY_MS)) {
      await this.refreshEntitlement();
      await this.publish();
    }
  }

  /** a linked, signed-in account: the only one whose Pro is ever asked for */
  private refreshable(record: CloudRecord): boolean {
    return record.signedIn && this.linked(record);
  }

  /** Rev. 5: the owner changed. A Terno account that isn't the new owner's stops being used until the owner signs in. */
  async ownerChanged(): Promise<void> {
    if (!this.client) return;
    await this.serial(async () => {
      const record = await this.verify();
      if (!record.email || this.linked(record)) return;
      this.dropCredential();
      if (record.signedIn) await this.host.secrets.delete(SECRET.session, "other");
      await this.save({ ...record, signedIn: false });
    });
    await this.publish();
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
    const secret = record.installId ? await this.secret(SECRET.install) : null;
    if (record.installId && secret) return { record, auth: { install: { id: record.installId, secret } } };
    const made = await this.need().post("/v1/installs", {}, installResponse, null);
    // the secret before the id that names it: a crash between leaves an id-less secret, replaced next time
    await this.host.secrets.put(SECRET.install, made.installSecret, "other");
    // a new install has no purchase or account the server knows of
    const next: CloudRecord = { ...emptyRecord(record.origin), aiConsent: false, installId: made.installId };
    await this.save(next);
    return { record: next, auth: { install: { id: made.installId, secret: made.installSecret } } };
  }

  /**
   * Get Pro (the handler checked the offer applies): a purchase made on Terno's server, kept before the browser opens
   * (a restart after paying finds it), then its checkout opened. A pending one under a day old opens again (rev. 3).
   */
  async checkout(): Promise<void> {
    this.need();
    const open = this.host.opener();
    if (!open) throw new RpcError("UNAVAILABLE", L("errors.pro.needsDesktop"));
    const url = await this.serial(async () => {
      let record = await this.load();
      const claim = record.claim;
      if (claim?.state === "pending" && this.host.now() - claim.createdAt < CLAIM_REUSE_MS && (await this.host.store.secrets.has(SECRET.claim))) return claim.checkoutUrl;
      try {
        const installed = await this.install(record);
        record = installed.record;
        const made = await this.need().post("/v1/checkout", {}, checkoutResponse, installed.auth);
        if (!checkoutUrlAllowed(made.checkoutUrl)) throw new RpcError("UNAVAILABLE", L("errors.pro.openFailed"));
        await this.host.secrets.put(SECRET.claim, made.claimSecret, "other");
        await this.save({ ...record, claim: { id: made.claimId, state: "pending", checkoutUrl: made.checkoutUrl, createdAt: this.host.now() }, stale: true });
        return made.checkoutUrl;
      } catch (error) {
        throw cloudRpcError(error);
      }
    });
    await this.publish();
    try {
      await open(url);
    } catch {
      throw new RpcError("UNAVAILABLE", L("errors.pro.openFailed"));
    }
  }

  /** How the purchase stands on Terno's server (paid yet?); nothing is asked when there's no purchase. */
  async claimStatus(): Promise<PlanState> {
    if (!this.client) return this.state();
    await this.serial(async () => {
      const record = await this.load();
      const claim = record.claim;
      if (!claim || claim.state === "redeemed" || !record.installId) return;
      this.claimAskedAt = this.host.now();
      const [install, claimSecret] = [await this.secret(SECRET.install), await this.secret(SECRET.claim)];
      if (!install || !claimSecret) return;
      try {
        const status = await this.need().post("/v1/claims/status", { claimId: claim.id, claimSecret }, claimStatusResponse, { install: { id: record.installId, secret: install } });
        const state = status.state === "none" ? null : status.state;
        if (state === claim.state) return;
        // gone (voided: refunded before it was confirmed) or moved on
        await this.save({ ...record, claim: state ? { ...claim, state } : null });
      } catch (error) {
        throw cloudRpcError(error);
      }
    });
    return this.publish();
  }

  /** A code to the owner's address: Pro is confirmed, or restored, by the person this install belongs to. */
  async sendCode(): Promise<{ email: string }> {
    this.need();
    const owner = await this.host.store.owner.get();
    if (!owner) throw new RpcError("BAD_REQUEST", L("errors.cloud.needsOwner"));
    return this.serial(async () => {
      try {
        const { auth } = await this.install(await this.load());
        await this.need().post("/v1/auth/code", { email: owner.email }, anyBody, auth);
        return { email: owner.email };
      } catch (error) {
        throw cloudRpcError(error);
      }
    });
  }

  /**
   * The code: signed in as the owner, a paid purchase moved to their Terno account (single use, idempotent on the
   * server), then the account's entitlement fetched and verified. Pro starts here.
   */
  async verifyCode(code: string): Promise<PlanState> {
    const client = this.need();
    const owner = await this.host.store.owner.get();
    if (!owner) throw new RpcError("BAD_REQUEST", L("errors.cloud.needsOwner"));
    let unpaid = false;
    await this.serial(async () => {
      try {
        let record = await this.load();
        const install = record.installId ? await this.secret(SECRET.install) : null;
        if (!record.installId || !install) throw new RpcError("BAD_REQUEST", L("errors.cloud.sendFirst"));
        const installAuth: CloudAuth = { install: { id: record.installId, secret: install } };
        const signed = await client.post("/v1/auth/code/verify", { email: owner.email, code }, sessionResponse, installAuth);
        if (normal(signed.email) !== normal(owner.email)) throw new RpcError("BAD_REQUEST", L("errors.cloud.wrongAccount"));
        await this.host.secrets.put(SECRET.session, signed.session, "other");
        this.dropCredential();
        const sameAccount = record.accountId === signed.accountId;
        record = { ...record, accountId: signed.accountId, email: signed.email, signedIn: true, entitlement: sameAccount ? record.entitlement : null, aiConsent: sameAccount && record.aiConsent };
        await this.save(record);
        const claim = record.claim;
        const claimSecret = claim && claim.state !== "redeemed" ? await this.secret(SECRET.claim) : null;
        if (claim && claimSecret) {
          // a pending purchase may have been paid meanwhile: the server decides (claim_not_paid otherwise)
          try {
            await client.post("/v1/claims/redeem", { claimId: claim.id, claimSecret }, anyBody, { session: signed.session });
            record = { ...record, claim: { ...claim, state: "redeemed" } };
            await this.save(record);
            await this.host.secrets.delete(SECRET.claim, "other");
          } catch (error) {
            // signed in either way; a purchase still being paid stays pending, and is redeemed by the next code
            if (!(error instanceof CloudRequestError && error.code === "claim_not_paid" && claim.state === "pending")) throw error;
            unpaid = true;
          }
        }
        await this.fetchEntitlement(record, signed.session);
      } catch (error) {
        throw cloudRpcError(error);
      }
    });
    const state = await this.publish();
    // signed in, but nothing to show for it yet: say which (the purchase still being paid, or no Pro on that account)
    if (state.plan.tier === "free") throw unpaid ? new RpcError("BAD_REQUEST", L("errors.cloud.notPaid"), { state }) : new RpcError("NOT_FOUND", L("errors.cloud.noPro", { email: owner.email }), { state });
    return state;
  }

  private async fetchEntitlement(record: CloudRecord, session: string): Promise<void> {
    let token: string | null;
    try {
      token = (await this.need().post("/v1/entitlement", {}, entitlementResponse, { session })).token;
    } catch (error) {
      // 404: the account has no Pro to give
      if (!(error instanceof CloudRequestError && error.code === "not_found")) throw error;
      token = null;
    }
    // what doesn't verify isn't kept: Pro comes only from a token this build trusts
    const check = token ? await verifyEntitlement(token, this.keys, this.host.now()) : null;
    const entitlement = check?.ok && check.payload.accountId === record.accountId ? token : null;
    await this.save({ ...record, entitlement, refreshedAt: this.host.now(), stale: false });
  }

  /** The linked account's Pro, asked for again (and a pending purchase's state). */
  async refresh(): Promise<PlanState> {
    if (!this.client) return this.state();
    const pending = (await this.load()).claim;
    if (pending?.state === "pending" || pending?.state === "paid") await this.claimStatus();
    await this.refreshEntitlement();
    return this.publish();
  }

  private refreshEntitlement(): Promise<void> {
    return this.serial(async () => {
      const record = await this.verify();
      if (!this.refreshable(record)) return;
      const session = await this.secret(SECRET.session);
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
    this.dropCredential();
    await this.host.secrets.delete(SECRET.session, "other");
    await this.save({ ...record, signedIn: false });
  }

  /** Manage subscription: Creem's page for the account, in the browser; Pro is asked for again at the next wake-up. */
  async portal(): Promise<void> {
    const open = this.host.opener();
    if (!open) throw new RpcError("UNAVAILABLE", L("errors.pro.needsDesktop"));
    const url = await this.serial(async () => {
      const record = await this.load();
      const session = this.refreshable(record) ? await this.secret(SECRET.session) : null;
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
      await this.save({ ...record, aiConsent: consent });
    });
    return this.publish();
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
    // one fetch for every caller at once
    this.credentialFetch ??= (async () => {
      const session = await this.secret(SECRET.session);
      if (!session) throw new ProAccessError("signedOut");
      try {
        const credential = await this.need().post("/v1/ai/credential", {}, aiCredentialResponse, { session }, signal);
        this.credential = credential;
        return credential;
      } catch (error) {
        if (error instanceof CloudRequestError && error.code === "unauthorized") {
          await this.serial(() => this.signedOut(record));
          void this.publish();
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
      this.credentialFetch = null;
    });
    return this.credentialFetch;
  }

  pausedUntil(): number | null {
    return this.paused !== null && this.paused > this.host.now() ? this.paused : null;
  }

  notePaused(until: number): void {
    this.paused = until;
    this.changed();
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private dropCredential(): void {
    this.credential = null;
  }
}
