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
/** sync_state: a Clear AI data the account's object hasn't acknowledged (A8) */
export const CLEAR_PENDING_KEY = "calls:clearPending";
/** a pending Clear AI data is tried again at most this often while tasks come (no timer) */
const CLEAR_AGAIN_MS = 60_000;

const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder("utf-8", { fatal: true });

/** What a share needs while it runs: the transport as the account signed in now, and the epoch's keys. */
export interface CallsAccess {
  /** the Terno account (a pending clear and the generation are its own) */
  acct: string;
  transport: ShareTransport;
  keys: ShareKeys;
  epoch: number;
  /**
   * Aborted when this way in ends (A4): "Share AI work between devices" off, signed out or another account, removed, Pro
   * ended, another epoch. A wait or a claim stops, a grant releases, and nothing more is put.
   */
  stopped: AbortSignal;
  /** a refusal about this Mac's standing, heard under this way in: Devices acts on it only while it's still the one (A7) */
  refused(failure: ShareFailure): void;
}

export interface CallsHost {
  /**
   * §9: the account's way in while the call cache runs here (Pro, paired, "Share AI work between devices" on); null:
   * unshared. `clear`: Clear AI data's, which only needs this Mac to be a member.
   */
  access(o?: { clear?: boolean }): Promise<CallsAccess | null>;
  /** the local guard's line in Devices: past the day's limit until `until`, or sharing again (null) */
  localGuard(until: number | null): void;
  /** A8: a Clear AI data the account's object hasn't acknowledged yet, kept per Terno account across a quit */
  clearPending: { get(acct: string): Promise<boolean>; set(acct: string, pending: boolean): Promise<void> };
  now(): number;
  log(level: "info" | "warn", message: string, extra?: unknown): void;
  /** the local guard's day (tests); SHARE_BOUNDS.deviceCallsPerDay otherwise */
  dayLimit?: number;
}

/** the refusals Devices hears from the call cache (the rest are this call's alone: busy, offline, stale) */
const STANDING: ReadonlySet<ShareFailure["kind"]> = new Set(["gone", "notMember", "signedOut", "notPro", "badSignature"]);

type Held = { until: number };

/** what Clear AI data did with the account's shared answers: cleared, kept to clear when this Mac reaches them, or none here */
export type SharedClear = "cleared" | "pending" | "none";

export class CallShareClient {
  /** the cache generation as the last answer under this account and epoch said it (a grant's own is its claim's) */
  private gen: { acct: string; epoch: number; gen: number } | null = null;
  /** A8: whether each Terno account has a clear pending (read once, then kept with every write) */
  private readonly pending = new Map<string, boolean>();
  private clearing: Promise<SharedClear> | null = null;
  private clearTriedAt = -Infinity;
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

  /**
   * §3.5: Clear AI data clears the account's shared answers too (signed, against the generation last seen). A8: it's kept
   * as pending for the Terno account before it's sent, and while it is, nothing is looked up, claimed or put for that
   * account; a clear this Mac can't reach now is sent again when sharing settles (`resume`) or a task comes, until the
   * object acknowledges it. Says whether the shared part is done.
   */
  async clear(): Promise<SharedClear> {
    const access = await this.host.access({ clear: true });
    if (!access) return "none";
    for (const grant of this.grants) grant.release();
    await this.setPending(access.acct, true);
    return this.clearOnce(access);
  }

  /** A8: a clear kept from before (a quit, offline) goes now, if this Mac can reach the account (Devices: sharing settled) */
  async resume(): Promise<void> {
    const access = await this.host.access({ clear: true });
    if (access && (await this.isPending(access.acct))) await this.clearOnce(access);
  }

  /** one clear at a time; acknowledged: no longer pending */
  private clearOnce(access: CallsAccess): Promise<SharedClear> {
    if (this.clearing) return this.clearing;
    this.clearTriedAt = this.host.now();
    const run = (async (): Promise<SharedClear> => {
      const once = async (): Promise<ShareResult<ShareMeta>> => {
        const gen = this.genOf(access) ?? (await this.learnGen(access));
        if (gen === null) return { ok: false, failure: { kind: "unreachable" } };
        return this.note(access, await access.transport.call("clear", { epoch: access.epoch, gen }, shareMeta, { sign: { keys: access.keys, epoch: access.epoch, route: "clear" } }));
      };
      let res = await once();
      // another device cleared since this one last heard: this clear is the person's own, so it goes against the new one
      if (!res.ok && res.failure.kind === "stale") {
        this.gen = null;
        res = await once();
      }
      if (!res.ok) {
        this.host.log("warn", `shared AI answers not cleared yet (${res.failure.kind})`);
        return "pending";
      }
      await this.setPending(access.acct, false);
      return "cleared";
    })();
    this.clearing = run;
    void run.finally(() => (this.clearing = null)).catch(() => {});
    return run;
  }

  private async isPending(acct: string): Promise<boolean> {
    const known = this.pending.get(acct);
    if (known !== undefined) return known;
    const kept = await this.host.clearPending.get(acct);
    if (!this.pending.has(acct)) this.pending.set(acct, kept);
    return this.pending.get(acct)!;
  }

  private async setPending(acct: string, on: boolean): Promise<void> {
    this.pending.set(acct, on);
    await this.host.clearPending.set(acct, on);
  }

  // ───────────────────────────── the sharing step ─────────────────────────────

  private async obtain(route: string, request: string, o: { signal?: AbortSignal; priority?: RequestPriority; revoked: AbortSignal }): Promise<ShareOutcome> {
    if (o.signal?.aborted || o.revoked.aborted || !this.guardAllows()) return UNSHARED;
    const access = await this.host.access();
    if (!access || access.stopped.aborted) return UNSHARED;
    // A8: the account's answers wait on a clear the object hasn't taken: none is used or put meanwhile (tried again, at most a minute apart)
    if (await this.isPending(access.acct)) {
      if (this.host.now() - this.clearTriedAt >= CLEAR_AGAIN_MS) void this.clearOnce(access).catch(() => {});
      return UNSHARED;
    }
    const keyBytes = await callKeyAsync(access.keys.kIndex, route, request);
    const key = toBase64Url(keyBytes);
    // §2.2 item 5: the caller's abort, a revocation, sharing ending here (A4) or a promotion ends the sharing step at once
    const promoted = new AbortController();
    const unlisten = o.priority?.onPromote(() => promoted.abort());
    const stop = AbortSignal.any([...(o.signal ? [o.signal] : []), o.revoked, access.stopped, promoted.signal]);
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
    const res = this.note(access, await access.transport.call("calls/lookup", { key }, callsLookupResponse, { budgetMs: LOOKUP_BUDGET_MS, signal: stop }));
    return res.ok && res.value.state === "hit" ? this.hit(access, keyBytes, res.value.ct) : UNSHARED;
  }

  /**
   * §2.2: claim; on held, wait while the holder's lease lives and claim again when it's free. One deadline for the whole
   * step (A14, G3): every claim, its resend and every wait is cut to what's left of SHARE_CAP_MS, so none starts past it.
   */
  private async claimOrWait(access: CallsAccess, keyBytes: Uint8Array, key: string, stop: AbortSignal): Promise<ShareOutcome> {
    const attempt = toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
    const capAt = this.host.now() + SHARE_CAP_MS;
    for (let waited = false; ; ) {
      if (stop.aborted) return UNSHARED;
      const claimed = await this.claim(access, key, attempt, stop, capAt);
      if (claimed === "cap") {
        // the step's time ran out between a wait and its claim: as a wait that ended at the cap
        if (waited) this.strike();
        return UNSHARED;
      }
      if (!claimed) return UNSHARED;
      if (claimed.state === "hit") return this.hit(access, keyBytes, claimed.ct);
      if (claimed.state === "granted") return this.granted(access, keyBytes, key, claimed.lease, claimed.gen);
      if (this.waitsStopped()) return UNSHARED;
      const w = await this.waitWhileHeld(access, key, this.localUntil(claimed), capAt, stop);
      waited = true;
      if (w.state === "hit") return this.hit(access, keyBytes, w.ct);
      if (w.state === "cap") {
        this.strike();
        return UNSHARED;
      }
      if (w.state === "error") return UNSHARED;
      // free, or the holder's lease lapsed: claim again (only a hit resets the breaker, G2)
    }
  }

  /** a claim with its own 2 s budget (never past the step's deadline), sent once more with the same attempt when its answer is lost */
  private async claim(access: CallsAccess, key: string, attempt: string, stop: AbortSignal, capAt: number) {
    for (let tries = 0; tries < 2; tries++) {
      const left = capAt - this.host.now();
      if (left <= 0) return "cap" as const;
      if (!this.count()) return null;
      const res = this.note(access, await access.transport.call("calls/claim", { key, attempt }, callsClaimResponse, { budgetMs: Math.min(CLAIM_BUDGET_MS, left), signal: stop }));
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
      // a wait is a request like any other: the local guard counts it (G3)
      if (!this.count()) return { state: "error" };
      // never past the cap: a wait cut short by it reads as the cap
      const res = this.note(access, await access.transport.call("calls/wait", { key }, callsWaitResponse, { budgetMs: Math.min(WAIT_BUDGET_MS, capAt - now), signal: stop }));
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
    // another key's or epoch's, or tampered with: ignored, and this device asks itself; sharing ended meanwhile: not used
    if (!plain || access.stopped.aborted) return UNSHARED;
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

  /**
   * §2.2 item 2: this device asks; the accepted answer is put in the background (retried twice), else released. Sharing
   * ending here (A4) releases it at once: nothing it answers is put.
   */
  private granted(access: CallsAccess, keyBytes: Uint8Array, key: string, lease: string, gen: number): ShareOutcome {
    let done = false;
    const end = () => {
      done = true;
      this.grants.delete(grant);
      access.stopped.removeEventListener("abort", grant.release);
    };
    const grant = {
      release: () => {
        if (done) return;
        end();
        void access.transport.call("calls/release", { key, lease }, shareMeta).then((res) => this.note(access, res), () => {});
      },
    };
    this.grants.add(grant);
    access.stopped.addEventListener("abort", grant.release, { once: true });
    return {
      kind: "granted",
      release: grant.release,
      publish: (text) => {
        if (done) return;
        if (access.stopped.aborted) return grant.release();
        end();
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
      // sharing ended here, or a Clear AI data waits for this account: nothing more is put (A4, A8)
      if (access.stopped.aborted || this.pending.get(access.acct) || !this.count()) break;
      const res = this.note(access, await access.transport.call("calls/put", { epoch: access.epoch, key, lease, gen, ct }, shareMeta, { sign: { keys: access.keys, epoch: access.epoch, route: "calls/put" } }));
      // stored, or refused for good (a lapsed lease, a Clear AI data since: `stale`)
      if (res.ok || res.failure.kind !== "unreachable") {
        if (!res.ok && res.failure.kind !== "stale") void access.transport.call("calls/release", { key, lease }, shareMeta).catch(() => {});
        return;
      }
    }
    void access.transport.call("calls/release", { key, lease }, shareMeta).catch(() => {});
  }

  /** a lookup of a key nobody asked for: the generation, for a Clear AI data before any other call */
  private async learnGen(access: CallsAccess): Promise<number | null> {
    const key = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    this.note(access, await access.transport.call("calls/lookup", { key }, callsLookupResponse, { budgetMs: LOOKUP_BUDGET_MS }));
    return this.genOf(access);
  }

  private genOf(access: CallsAccess): number | null {
    const g = this.gen;
    return g && g.acct === access.acct && g.epoch === access.epoch ? g.gen : null;
  }

  // ───────────────────────────── bookkeeping ─────────────────────────────

  /** every answer's generation is kept with its account; a refusal about this Mac's standing goes to Devices, with the way in it came under */
  private note<T>(access: CallsAccess, res: ShareResult<T>): ShareResult<T> {
    if (res.ok) {
      const gen = (res.value as Partial<ShareMeta>).gen;
      if (typeof gen === "number") this.gen = { acct: access.acct, epoch: access.epoch, gen };
    } else if (STANDING.has(res.failure.kind)) access.refused(res.failure);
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
