import { UNSHARED, type CallShare, type RequestPriority, type ShareOutcome } from "@terno/ai";
import { callsClaimResponse, callsLookupResponse, callsWaitResponse, fromBase64Url, SHARE_BOUNDS, SHARE_CAP_MS, shareMeta, toBase64Url, WAIT_MS, type ShareMeta } from "@terno/cloud-protocol";
import { callKeyAsync, openAnswer, sealAnswer, SealTooLarge, type ShareKeys } from "@terno/sync";
import type { ShareFailure, ShareResult, ShareTransport } from "./transport";

/**
 * Plan 320 §2: the call cache's client. A background task looks up, claims or waits on its request's key before it asks
 * the model; a promoted one (plan 300) only looks up; anything that goes wrong is "unshared" and the device asks the
 * model itself. Answers are sealed under K_seal (padded to 512 bytes, bound to the key and the epoch) and put signed;
 * the server sees keys, sizes and timing. No timer runs here: the breaker and the local guard are times compared when a
 * task comes.
 */

/** §9's budgets */
const CLAIM_BUDGET_MS = 2_000;
const LOOKUP_BUDGET_MS = 1_000;
/** a held wait answers within WAIT_MS; a little more for the trip */
const WAIT_BUDGET_MS = WAIT_MS + 4_000;
/** a put whose answer is lost is sent this many more times */
const PUT_RESENDS = 2;
/** §2.2's breaker: two waits in a row that end at the cap stop waiting this long, doubling to at most a day */
const BREAKER_FIRST_MS = 10 * 60_000;
const BREAKER_MAX_MS = 24 * 60 * 60_000;
const BREAKER_STRIKES = 2;

const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder("utf-8", { fatal: true });

/** What a share needs while it runs: the transport as the account signed in now, and the epoch's keys. */
export interface CallsAccess {
  transport: ShareTransport;
  keys: ShareKeys;
  epoch: number;
}

export interface CallsHost {
  /**
   * §9: the account's way in while the call cache runs here (Pro, paired, "Share AI work between devices" on); null:
   * unshared. `clear`: Clear AI data's, which only needs this Mac to be a member.
   */
  access(o?: { clear?: boolean }): Promise<CallsAccess | null>;
  /** the local guard's line in Devices: past the day's limit until `until`, or sharing again (null) */
  localGuard(until: number | null): void;
  /** a refusal that says where this Mac stands (removed, signed out, Pro ended, sharing gone): Devices acts on it */
  refused(failure: ShareFailure): void;
  now(): number;
  log(level: "info" | "warn", message: string, extra?: unknown): void;
  /** the local guard's day (tests); SHARE_BOUNDS.deviceCallsPerDay otherwise */
  dayLimit?: number;
}

/** the refusals Devices hears from the call cache (the rest are this call's alone: busy, offline, stale) */
const STANDING: ReadonlySet<ShareFailure["kind"]> = new Set(["gone", "notMember", "signedOut", "notPro", "badSignature"]);

type Held = { until: number };

export class CallShareClient {
  /** the cache generation as the last answer said it (a grant's own is its claim's) */
  private gen: number | null = null;
  /** the local guard: requests today, by local day */
  private day = "";
  private sent = 0;
  private aloneUntil: number | null = null;
  /** the breaker */
  private strikes = 0;
  private openUntil = 0;
  private backoffMs = BREAKER_FIRST_MS;
  /** grants whose task hasn't ended: each releases at most once */
  private readonly grants = new Set<{ release(): void }>();

  constructor(private readonly host: CallsHost) {}

  /**
   * The hook one AI client gets (§1.3): `route` is the Terno AI route, upstream and model; `revoked` the client's own
   * (a destination change ends the sharing step as it ends the call); `mayApply` a hit's last look.
   */
  hook(route: string, revoked: AbortSignal, mayApply: (signal?: AbortSignal) => Promise<boolean>): CallShare {
    return {
      obtain: (request, o) => this.obtain(route, request, { ...o, revoked }).catch((error: unknown) => {
        this.host.log("warn", "AI sharing failed", error instanceof Error ? error.name : typeof error);
        return UNSHARED;
      }),
      mayApply,
    };
  }

  /** whether the breaker is open now (tests, Devices) */
  waitsStopped(): boolean {
    return this.openUntil > this.host.now();
  }

  /**
   * §4.6 item 4: a mail account went: what's in flight is released now (a digest's or the words' batch spans accounts, so
   * every one goes: at most a duplicate call elsewhere, only when an account is removed), and nothing it answers is stored.
   */
  accountRemoved(): void {
    for (const grant of this.grants) grant.release();
  }

  /** §3.5: Clear AI data clears the account's shared answers too (signed, against the generation last seen). */
  async clear(): Promise<void> {
    const access = await this.host.access({ clear: true });
    if (!access) return;
    for (const grant of this.grants) grant.release();
    const once = async (): Promise<ShareResult<ShareMeta>> => {
      if (this.gen === null) await this.learnGen(access);
      if (this.gen === null) return { ok: false, failure: { kind: "unreachable" } };
      return this.note(await access.transport.call("clear", { epoch: access.epoch, gen: this.gen }, shareMeta, { sign: { keys: access.keys, epoch: access.epoch, route: "clear" } }));
    };
    let res = await once();
    // another device cleared since this one last heard: this clear is the person's own, so it goes against the new one
    if (!res.ok && res.failure.kind === "stale") {
      this.gen = null;
      res = await once();
    }
    if (!res.ok) this.host.log("warn", `shared AI answers not cleared (${res.failure.kind})`);
  }

  // ───────────────────────────── the sharing step ─────────────────────────────

  private async obtain(route: string, request: string, o: { signal?: AbortSignal; priority?: RequestPriority; revoked: AbortSignal }): Promise<ShareOutcome> {
    if (o.signal?.aborted || o.revoked.aborted || !this.guardAllows()) return UNSHARED;
    const access = await this.host.access();
    if (!access) return UNSHARED;
    const keyBytes = await callKeyAsync(access.keys.kIndex, route, request);
    const key = toBase64Url(keyBytes);
    // §2.2 item 5: the caller's abort, a revocation or a promotion ends the sharing step at once
    const promoted = new AbortController();
    const unlisten = o.priority?.onPromote(() => promoted.abort());
    const stop = AbortSignal.any([...(o.signal ? [o.signal] : []), o.revoked, promoted.signal]);
    try {
      // §2.3: a person waits on it: a look, never a claim or a wait
      if (o.priority?.promoted) return await this.lookup(access, keyBytes, key, stop);
      return await this.claimOrWait(access, keyBytes, key, stop);
    } catch (error) {
      // the step ended (an abort, a promotion): the task goes on with its own signal
      if (stop.aborted) return UNSHARED;
      throw error;
    } finally {
      unlisten?.();
    }
  }

  private async lookup(access: CallsAccess, keyBytes: Uint8Array, key: string, stop: AbortSignal): Promise<ShareOutcome> {
    if (!this.count()) return UNSHARED;
    const res = this.note(await access.transport.call("calls/lookup", { key }, callsLookupResponse, { budgetMs: LOOKUP_BUDGET_MS, signal: stop }));
    return res.ok && res.value.state === "hit" ? this.hit(access, keyBytes, res.value.ct) : UNSHARED;
  }

  /** §2.2: claim; on held, wait while the holder's lease lives (at most SHARE_CAP_MS in all) and claim again when it's free */
  private async claimOrWait(access: CallsAccess, keyBytes: Uint8Array, key: string, stop: AbortSignal): Promise<ShareOutcome> {
    const attempt = toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
    const capAt = this.host.now() + SHARE_CAP_MS;
    for (;;) {
      if (stop.aborted) return UNSHARED;
      const claimed = await this.claim(access, key, attempt, stop);
      if (!claimed) return UNSHARED;
      if (claimed.state === "hit") return this.hit(access, keyBytes, claimed.ct);
      if (claimed.state === "granted") return this.granted(access, keyBytes, key, claimed.lease, claimed.gen);
      if (this.waitsStopped()) return UNSHARED;
      const waited = await this.waitWhileHeld(access, key, this.localUntil(claimed), capAt, stop);
      if (waited.state === "hit") return this.hit(access, keyBytes, waited.ct);
      if (waited.state === "cap") {
        this.strike();
        return UNSHARED;
      }
      if (waited.state === "error") return UNSHARED;
      // free, or the holder's lease lapsed: claim again
      this.strikes = 0;
    }
  }

  /** a claim with its own 2 s budget, sent once more with the same attempt when its answer is lost */
  private async claim(access: CallsAccess, key: string, attempt: string, stop: AbortSignal) {
    for (let tries = 0; tries < 2; tries++) {
      if (!this.count()) return null;
      const res = this.note(await access.transport.call("calls/claim", { key, attempt }, callsClaimResponse, { budgetMs: CLAIM_BUDGET_MS, signal: stop }));
      if (res.ok) return res.value;
      if (res.failure.kind !== "unreachable") return null;
    }
    return null;
  }

  private async waitWhileHeld(access: CallsAccess, key: string, until: number, capAt: number, stop: AbortSignal): Promise<{ state: "hit"; ct: string } | { state: "free" | "cap" | "error" }> {
    for (;;) {
      const now = this.host.now();
      if (now >= capAt) return { state: "cap" };
      if (now >= until) return { state: "free" };
      // never past the cap: a wait cut short by it reads as the cap
      const res = this.note(await access.transport.call("calls/wait", { key }, callsWaitResponse, { budgetMs: Math.min(WAIT_BUDGET_MS, capAt - now), signal: stop }));
      if (!res.ok) {
        if (this.host.now() >= capAt) return { state: "cap" };
        return { state: "error" };
      }
      if (res.value.state === "hit") return { state: "hit", ct: res.value.ct };
      if (res.value.state === "free") return { state: "free" };
      until = this.localUntil(res.value);
    }
  }

  private async hit(access: CallsAccess, keyBytes: Uint8Array, ct: string): Promise<ShareOutcome> {
    const sealed = fromBase64Url(ct);
    const plain = sealed ? await openAnswer(access.keys.kSeal, { key: keyBytes, epoch: access.epoch }, sealed) : null;
    // another key's or epoch's, or tampered with: ignored, and this device asks itself
    if (!plain) return UNSHARED;
    let text: string;
    try {
      text = fromUtf8.decode(plain);
    } catch {
      return UNSHARED;
    }
    this.strikes = 0;
    this.openUntil = 0;
    this.backoffMs = BREAKER_FIRST_MS;
    return { kind: "hit", text };
  }

  /** §2.2 item 2: this device asks; the accepted answer is put in the background (retried twice), else released */
  private granted(access: CallsAccess, keyBytes: Uint8Array, key: string, lease: string, gen: number): ShareOutcome {
    this.strikes = 0;
    let done = false;
    const grant = {
      release: () => {
        if (done) return;
        done = true;
        this.grants.delete(grant);
        void access.transport.call("calls/release", { key, lease }, shareMeta).then((res) => this.note(res), () => {});
      },
    };
    this.grants.add(grant);
    return {
      kind: "granted",
      release: grant.release,
      publish: (text) => {
        if (done) return;
        done = true;
        this.grants.delete(grant);
        void this.put(access, keyBytes, key, lease, gen, text).catch((error: unknown) => {
          this.host.log("warn", "an AI answer wasn't shared", error instanceof Error ? error.name : typeof error);
        });
      },
    };
  }

  private async put(access: CallsAccess, keyBytes: Uint8Array, key: string, lease: string, gen: number, text: string): Promise<void> {
    let ct: string;
    try {
      ct = toBase64Url(await sealAnswer(access.keys.kSeal, { key: keyBytes, epoch: access.epoch }, utf8.encode(text)));
    } catch (error) {
      if (!(error instanceof SealTooLarge)) throw error;
      // too large to share: whoever waits asks for themselves
      void access.transport.call("calls/release", { key, lease }, shareMeta).catch(() => {});
      return;
    }
    for (let tries = 0; tries <= PUT_RESENDS; tries++) {
      if (!this.count()) break;
      const res = this.note(await access.transport.call("calls/put", { epoch: access.epoch, key, lease, gen, ct }, shareMeta, { sign: { keys: access.keys, epoch: access.epoch, route: "calls/put" } }));
      // stored, or refused for good (a lapsed lease, a Clear AI data since: `stale`)
      if (res.ok || res.failure.kind !== "unreachable") {
        if (!res.ok && res.failure.kind !== "stale") void access.transport.call("calls/release", { key, lease }, shareMeta).catch(() => {});
        return;
      }
    }
    void access.transport.call("calls/release", { key, lease }, shareMeta).catch(() => {});
  }

  /** a lookup of a key nobody asked for: the generation, for a Clear AI data before any other call */
  private async learnGen(access: CallsAccess): Promise<void> {
    const key = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    this.note(await access.transport.call("calls/lookup", { key }, callsLookupResponse, { budgetMs: LOOKUP_BUDGET_MS }));
  }

  // ───────────────────────────── bookkeeping ─────────────────────────────

  /** every answer's generation is kept; a refusal about this Mac's standing goes to Devices */
  private note<T>(res: ShareResult<T>): ShareResult<T> {
    if (res.ok) {
      const gen = (res.value as Partial<ShareMeta>).gen;
      if (typeof gen === "number") this.gen = gen;
    } else if (STANDING.has(res.failure.kind)) this.host.refused(res.failure);
    return res;
  }

  /** a held lease's end, on this Mac's clock (the server's `until` against its own time in the same answer) */
  private localUntil(held: Held & { time: number }): number {
    return this.host.now() + Math.max(0, held.until - held.time);
  }

  private strike(): void {
    if (++this.strikes < BREAKER_STRIKES) return;
    this.strikes = 0;
    this.openUntil = this.host.now() + this.backoffMs;
    this.backoffMs = Math.min(this.backoffMs * 2, BREAKER_MAX_MS);
    this.host.log("info", "AI sharing: waits stopped for a while");
  }

  /** §3.3's local guard: under the day's limit (a new day starts again, and Devices hears it) */
  private guardAllows(): boolean {
    const now = this.host.now();
    const day = dayOf(now);
    if (day !== this.day) {
      this.day = day;
      this.sent = 0;
      if (this.aloneUntil !== null) {
        this.aloneUntil = null;
        this.host.localGuard(null);
      }
    }
    return this.aloneUntil === null;
  }

  /** one request against the local guard; false once the day's are spent (unshared until midnight) */
  private count(): boolean {
    if (!this.guardAllows()) return false;
    if (++this.sent <= (this.host.dayLimit ?? SHARE_BOUNDS.deviceCallsPerDay)) return true;
    this.aloneUntil = nextMidnight(this.host.now());
    this.host.localGuard(this.aloneUntil);
    this.host.log("info", "AI sharing: the day's requests are spent");
    return false;
  }
}

function dayOf(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function nextMidnight(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
}
