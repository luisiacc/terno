import { joinAnswerResponse, joinAskResponse, joinPendingResponse, joinWaitResponse, shareMeta, toBase64Url, fromBase64Url, type JoinPointerWire, type JoinView, type JoinWaitResponse } from "@terno/cloud-protocol";
import { buildJoinMessage, readJoinMessage, type JoinHeader, type JoinKind } from "@terno/core";
import { t as text } from "@terno/i18n";
import { deriveShareKeys, joinData, JoinError, joinProof, joinPublicKey, openHandover, requestBind, sealHandover, type ShareKeys } from "@terno/sync";
import type { ShareFailure, ShareTransport } from "./transport";

/**
 * Plan 320 §4.7: joining by signing in, the device's two halves. `Joiner` is N, this Mac joining the account's devices;
 * `Responder` is O, a member (or the account's first device) answering a join it heard of. Each half is a durable state
 * machine: what it's about to do is kept in `sync_state` (and its secrets in the secret store) before anything is sent,
 * so a quit, a lost response or a sleeping lid resumes where it was while the join lives (the design review, A6). Every
 * request a step sends is repeated with the same body, which the object answers as the same success. No timer runs
 * unless a join is under way, and then only in bounded bursts caused by the person's sign-in (Decision 7).
 *
 * The code review (A2, A9): each run is bound to the Terno account and session it began under (`JoinScope`); nothing is
 * kept or sent once those change, and every result that comes back from a wait is applied only to the join it was for.
 */

/** a hidden message's place and its writer's connection (the mail package's `JoinMailbox`, structurally) */
export interface JoinBox {
  readonly kind: JoinPointerWire["kind"];
  write(raw: Uint8Array, kept: (ptr: JoinPointerWire) => Promise<void>, signal: AbortSignal): Promise<JoinPointerWire | null>;
  hide(ptr: JoinPointerWire, signal: AbortSignal): Promise<void>;
  read(ptr: JoinPointerWire, signal: AbortSignal): Promise<Uint8Array | null>;
  remove(ptr: JoinPointerWire, signal: AbortSignal): Promise<void>;
  sweep(before: number, signal: AbortSignal): Promise<void>;
}

/** the Terno account and session a join runs under, never re-read midway (the code review, A2) */
export interface JoinScope {
  readonly accountId: string;
  readonly email: string;
  readonly installId: string;
  readonly session: string;
}

export interface JoiningHost {
  /** the account and session joins run under now (null: not signed in) */
  scope(): JoinScope | null;
  /** still the account and session `s` was taken under (A2): nothing is kept or sent for one that isn't */
  live(s: JoinScope): boolean;
  /** a transport for exactly that session (null: it's gone) */
  transport(s: JoinScope): Promise<ShareTransport | null>;
  state: { get(s: JoinScope, key: string): Promise<string | null>; set(s: JoinScope, key: string, value: string | null): Promise<void>; keys(s: JoinScope, prefix: string): Promise<string[]> };
  secret: { get(name: string): Promise<string | null>; put(name: string, value: string): Promise<void>; drop(name: string): Promise<void> };
  /** the Pro account's mailbox as this Mac holds it, when it can hide a message there (null: a code instead) */
  mailbox(s: JoinScope): Promise<JoinBox | null>;
  /**
   * the one-code design (A): the code join this Mac asked with its sign-in code to the scope's address before it had a
   * session (null: none): a code join begun now is that same one, so a code another device shows for it still works
   */
  preJoin?(s: JoinScope): Promise<{ joinId: string; nN: string } | null>;
  /** this Mac's key for an epoch, kept (`R` first, before anything else, A6) */
  keep(s: JoinScope, epoch: number, root: Uint8Array): Promise<ShareKeys>;
  keys(s: JoinScope, epoch: number): Promise<ShareKeys | null>;
  /** `R` of this Mac's epoch, to hand over */
  root(s: JoinScope, epoch: number): Promise<Uint8Array>;
  /** N was admitted: its membership kept (idempotent: a quit after it runs it again, A15), the engine, its own record */
  admitted(s: JoinScope, epoch: number, keys: ShareKeys): Promise<void>;
  /** this Mac's epoch while it's a member with its key (null: it isn't one) */
  memberEpoch(): number | null;
  /** a server time (a refusal's `until`) on this Mac's clock */
  localTime(serverTime: number): number;
  /** the server refused the session `s` (signed out elsewhere, a Start over): Devices hears it, as from any other request */
  sessionEnded(s: JoinScope): void;
  changed(): void;
  now(): number;
  log(level: "info" | "warn", message: string, extra?: unknown): void;
}

/** what the person sees of this Mac's own join (§4.7 item 7) */
export type JoinPhase = "adding" | "waiting" | "code" | "stepUp" | "failed";
export interface JoinStanding {
  phase: JoinPhase;
  /** "Use a code instead" is offered (2 minutes without an answer) */
  offerCode: boolean;
  /** code mode: a member shows the code now */
  codeShowing: boolean;
  /** `mailbox`: couldn't be confirmed through the mailbox (kept beside the code field, G11); `expired`: a day without an answer; `ended`: the other side stopped it */
  failure: "mailbox" | "expired" | "ended" | null;
}

const JOIN_KEY = "join";
/**
 * A member refused this Mac's join (That's not me) under this session: no join starts by itself again, after a quit or
 * a window to the front either, until the person's Try again or Use a code instead, or a new sign-in (the Codex review)
 */
const REFUSED_KEY = "joinRefused";
const ANSWER_PREFIX = "answer:";
const answerKey = (joinId: string) => `${ANSWER_PREFIX}${joinId}`;
const secretName = (acct: string, joinId: string) => `share:join:${acct}:${joinId}`;
/** O's mailbox secret and N's proof, out of plaintext `sync_state` (the code review, G13) */
const answerSecretName = (acct: string, joinId: string) => `share:answer:${acct}:${joinId}`;
/** every secret a join keeps for an account (signing out drops them) */
export const joinSecretPrefixes = (acct: string) => [`share:join:${acct}:`, `share:answer:${acct}:`];
/** a provider may show a message a moment after it's written */
const READ_RETRY_MS = 2 * 60_000;
const READ_STEP_MS = 3_000;
/** after a member's decline, N moves to a code if no answer came in this long (G8): past Gmail's and Outlook's 40 s polls, so a member that can read it has heard the knock (the simulation) */
const DECLINE_GRACE_MS = 60_000;
/** "Use a code instead" after this long without an answer */
const OFFER_CODE_MS = 2 * 60_000;
/**
 * A mailbox join reads as "Adding this device…" this long before "Waiting for one of your other devices…": most are
 * answered in seconds, past Gmail's and Outlook's 40 s polls at most (the staging run: the wait line flashed before
 * every join that worked)
 */
const ADDING_GRACE_MS = 60_000;
/** a knock before any join exists is asked again this often, while the Worker says a code is fresh (A7) */
const KNOCK_RETRY_MS = 10_000;
/** a burst of held waits after the person's sign-in, a start or the window to the front */
const WAIT_BURST_MS = 2 * 60_000;
const JOIN_DAY_MS = 24 * 60 * 60_000;
/** a `share_busy` that names no time is tried again this much later (A7) */
const BUSY_RETRY_MS = 60_000;
/** joins this Mac starts by itself after one ends (the mailbox's one retry, then a code's): past them it says so (A7) */
const RESTARTS_MAX = 2;

const b64 = toBase64Url;
const bytes = (s: string): Uint8Array => {
  const b = fromBase64Url(s);
  if (!b) throw new JoinError("shape");
  return b;
};
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });

/** the run's account or session changed, or its join was replaced, under it (A2, A9): it stops, keeping nothing */
class Stale extends Error {
  override readonly name = "Stale";
}

/** the message's subject and text, in this Mac's language (another mail app shows them) */
function message(address: string, kind: JoinKind, joinId: Uint8Array, data: Uint8Array, now: number): Uint8Array {
  return buildJoinMessage({ address, kind, joinId, data, subject: text("devices.joinMail.subject"), body: text("devices.joinMail.body"), date: now });
}

/**
 * A hidden message read at its pointer, again for up to 2 minutes (a late provider). The code review (G8): `aborted`
 * (a quit or a stop: nothing changes), `missing` (never showed, deleted, or not this join's message: no one's fault);
 * whether what was read is `invalid` (a binding or an open that fails) is the caller's to say.
 */
type ReadResult = { kind: "ok"; msg: JoinHeader } | { kind: "missing" } | { kind: "aborted" };
async function readAt(box: JoinBox, ptr: JoinPointerWire, address: string, kind: JoinKind, joinId: Uint8Array, signal: AbortSignal, now: () => number): Promise<ReadResult> {
  const until = now() + READ_RETRY_MS;
  for (;;) {
    if (signal.aborted) return { kind: "aborted" };
    const raw = await box.read(ptr, signal).catch(() => null);
    if (signal.aborted) return { kind: "aborted" };
    const got = raw ? readJoinMessage(raw, address) : null;
    if (got && got.kind === kind && b64(got.joinId) === b64(joinId) && got.expiresAt > now()) return { kind: "ok", msg: got };
    if (now() >= until) return { kind: "missing" };
    await sleep(READ_STEP_MS, signal);
  }
}

/** N's kept state for the account (one join at a time) */
interface Kept {
  joinId: string;
  mode: "mailbox" | "code";
  nN: string;
  /** when the join ends, on this Mac's wall clock (re-read at start; the server's `until` only shortens it) */
  until: number;
  phase: "writing" | "asking" | "waiting" | "staged" | "stepUp";
  ptr?: JoinPointerWire;
  /** joins started by themselves after one ended, so far (A7: bounded) */
  failures: number;
  startedAt: number;
  staged?: { epoch: number; answerPtr: JoinPointerWire };
  declinedAt?: number;
  /** `share_busy`: not asked again before this (A7) */
  retryAt?: number;
}

/** N: this Mac joining the account's devices. */
export class Joiner {
  private kept: Kept | null = null;
  /** the account `kept` was read for */
  private loadedFor: string | null = null;
  private running: Promise<void> | null = null;
  /** this run's: aborted by a stop, a sign-out, or a step that replaces the join (A9) */
  private runCtl = new AbortController();
  private burstUntil = 0;
  private codeShowing = false;
  private failure: JoinStanding["failure"] = null;
  private typing = 0;
  /** one timer while a new mailbox join reads as adding: its end changes what's said */
  private graceTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly host: JoiningHost) {}

  /** where this Mac's join stands, for Devices and the sign-in flow; null: no join */
  standing(): JoinStanding | null {
    const k = this.kept;
    if (!k) return this.failure ? { phase: "failed", offerCode: true, codeShowing: false, failure: this.failure } : null;
    const fresh = k.mode === "mailbox" && this.host.now() - k.startedAt < ADDING_GRACE_MS;
    const phase: JoinPhase = k.phase === "stepUp" ? "stepUp" : k.mode === "code" ? "code" : k.phase === "staged" || fresh ? "adding" : "waiting";
    return { phase, offerCode: k.mode === "mailbox" && this.host.now() - k.startedAt >= OFFER_CODE_MS, codeShowing: this.codeShowing, failure: this.failure };
  }

  /**
   * A code typed for this join is under way (`enterCode`): its commit ends the join on the server before this Mac is a
   * member, so an end heard meanwhile starts no new one (it would be a stray join that prompts the member again).
   */
  typed(): () => void {
    this.typing++;
    let released = false;
    return () => {
      if (!released) this.typing--;
      released = true;
    };
  }

  /** the join under way (its id, mode) for the code path */
  current(): { joinId: string; mode: "mailbox" | "code" } | null {
    return this.kept ? { joinId: this.kept.joinId, mode: this.kept.mode } : null;
  }

  private async load(s: JoinScope): Promise<void> {
    if (this.loadedFor === s.accountId) return;
    const raw = await this.host.state.get(s, JOIN_KEY);
    if (!this.host.live(s)) throw new Stale();
    let k: Kept | null = null;
    try {
      const v = raw ? (JSON.parse(raw) as Kept) : null;
      k = v && typeof v.joinId === "string" ? v : null;
    } catch {
      k = null;
    }
    this.kept = k;
    this.loadedFor = s.accountId;
  }

  /** a step's result kept, only for the join it was taken for, under the account and session it ran under (A2, A9) */
  private async apply(s: JoinScope, k: Kept, next: Kept): Promise<void> {
    if (!this.host.live(s) || this.kept?.joinId !== k.joinId) throw new Stale();
    await this.write(s, next);
  }

  private async write(s: JoinScope, k: Kept | null): Promise<void> {
    if (!this.host.live(s)) throw new Stale();
    this.kept = k;
    await this.host.state.set(s, JOIN_KEY, k ? JSON.stringify(k) : null);
    if (this.host.live(s)) this.host.changed();
  }

  /**
   * Start or resume: a join kept from before goes on while it lives; otherwise a new one when `fresh` (signed in with
   * another device signed in, not a member). Runs a burst of held waits; nothing more once the burst ends.
   */
  wake(o: { fresh?: boolean } = {}): Promise<void> {
    // one at a time: two wakes at once (a start and the window to the front) each began a join, the second replacing the
    // first under its run, which then stopped with the request half written (the real-mailbox run)
    const next = this.waking.then(() => this.wakeNow(o));
    this.waking = next.catch(() => {});
    return next;
  }

  private waking: Promise<void> = Promise.resolve();

  private async wakeNow(o: { fresh?: boolean }): Promise<void> {
    const s = this.host.scope();
    if (!s) return;
    try {
      await this.load(s);
      if (this.kept && this.kept.until <= this.host.now()) await this.end(s, this.kept, "expired");
      if (!this.kept && o.fresh) {
        if ((await this.host.state.get(s, REFUSED_KEY)) === s.session) this.failure = "ended";
        else await this.begin(s, "auto", 0);
      }
    } catch (error) {
      if (error instanceof Stale) return;
      throw error;
    }
    if (!this.kept || !this.host.live(s)) return;
    this.armGrace(this.kept);
    this.burstUntil = this.host.now() + WAIT_BURST_MS;
    this.running ??= this.run(s, this.runCtl.signal).finally(() => {
      this.running = null;
      // the burst's end changes what's offered ("Use a code instead" after 2 minutes, G14)
      if (this.host.live(s)) this.host.changed();
    });
  }

  /** a new mailbox join's "adding" ends: what's said changes then, once */
  private armGrace(k: Kept): void {
    if (this.graceTimer) clearTimeout(this.graceTimer);
    this.graceTimer = null;
    const left = k.startedAt + ADDING_GRACE_MS - this.host.now();
    if (k.mode !== "mailbox" || left <= 0) return;
    this.graceTimer = setTimeout(() => {
      this.graceTimer = null;
      this.host.changed();
    }, left);
  }

  /** the run under way stops (its waits aborted) before something replaces the join (A9); never awaited from a run */
  private async halt(): Promise<void> {
    this.runCtl.abort();
    await this.running?.catch(() => {});
    this.runCtl = new AbortController();
  }

  /** the person's "Use a code instead" (or two mailbox failures, a decline, no place to hide a message) */
  async useCode(): Promise<void> {
    const s = this.host.scope();
    if (!s) return;
    await this.halt();
    try {
      await this.load(s);
      await this.host.state.set(s, REFUSED_KEY, null);
      if (this.kept?.mode !== "code") {
        // the mailbox join ends first, so an answer still under way for it is refused (A9)
        if (this.kept) await this.cancelOwn(s, this.kept);
        await this.begin(s, "code", 0, { keepFailure: true });
      }
    } catch (error) {
      if (!(error instanceof Stale)) throw error;
      return;
    }
    await this.wake();
  }

  /** "Try again" after a join ran out or stopped, or after a code to the account checked out (a step-up) */
  async again(): Promise<void> {
    if (await this.steppedUp()) return;
    this.failure = null;
    const s = this.host.scope();
    if (s && this.host.live(s)) await this.host.state.set(s, REFUSED_KEY, null);
    await this.wake({ fresh: true });
  }

  /**
   * A code to the account checked out (Devices' step-up, A4/G3): a join refused for an older sign-in asks again, the
   * same join and request. True when there was one.
   */
  async steppedUp(): Promise<boolean> {
    const s = this.host.scope();
    if (!s) return false;
    await this.halt();
    try {
      await this.load(s);
      const k = this.kept;
      if (!k || k.phase !== "stepUp") return false;
      await this.apply(s, k, { ...k, phase: "asking" });
    } catch (error) {
      if (error instanceof Stale) return false;
      throw error;
    }
    await this.wake();
    return true;
  }

  private async begin(s: JoinScope, mode: "auto" | "code", failures: number, o: { keepFailure?: boolean } = {}): Promise<void> {
    if (!o.keepFailure) this.failure = null;
    const box = mode === "code" ? null : await this.host.mailbox(s);
    this.host.log("info", `join: starting (${box ? `mailbox, ${box.kind}` : mode === "code" ? "code" : "code, no mailbox here"})`);
    // a code join takes the one asked before the session, when there's one (its id and nonce: the server's same ask)
    const seed = box ? null : ((await this.host.preJoin?.(s)) ?? null);
    const now = this.host.now();
    const k: Kept = { joinId: seed?.joinId ?? b64(random(16)), mode: box ? "mailbox" : "code", nN: seed?.nN ?? b64(random(16)), until: now + JOIN_DAY_MS, phase: box ? "writing" : "asking", failures, startedAt: now };
    if (!this.host.live(s)) throw new Stale();
    if (box) await this.host.secret.put(secretName(s.accountId, k.joinId), JSON.stringify({ seed: b64(random(32)), cN: b64(random(32)) }));
    await this.write(s, k);
  }

  private async secrets(s: JoinScope, joinId: string): Promise<{ seed: Uint8Array; cN: Uint8Array } | null> {
    const raw = await this.host.secret.get(secretName(s.accountId, joinId));
    if (!raw) return null;
    const v = JSON.parse(raw) as { seed: string; cN: string };
    return { seed: bytes(v.seed), cN: bytes(v.cN) };
  }

  /** each step from where the kept state is, until the join is done, ends, the burst does, or the run is stopped */
  private async run(s: JoinScope, signal: AbortSignal): Promise<void> {
    while (this.kept && !signal.aborted && this.host.live(s)) {
      const k = this.kept;
      try {
        // this Mac became a member another way (it started an epoch, a code's commit): its own join has nothing left to do
        if (this.host.memberEpoch() !== null && k.phase !== "staged") return await this.cancelOwn(s, k, signal);
        // a share_busy's time not reached: waited for within the burst, else the next wake (A7)
        if (k.retryAt !== undefined && this.host.now() < k.retryAt) {
          if (k.retryAt > this.burstUntil) return;
          await sleep(k.retryAt - this.host.now(), signal);
          continue;
        }
        const t = await this.host.transport(s);
        if (!t) return;
        if (k.phase === "writing") await this.writeRequest(s, k, signal);
        else if (k.phase === "asking") await this.ask(s, t, k, signal);
        else if (k.phase === "staged") await this.done(s, t, k, signal);
        else if (k.phase === "waiting") {
          if (this.host.now() >= this.burstUntil) return;
          await this.waitOnce(s, t, k, signal);
        } else return;
      } catch (error) {
        if (!(error instanceof Stale) && !signal.aborted) this.host.log("warn", "joining stopped", error instanceof Error ? error.name : error);
        return;
      }
    }
  }

  private async writeRequest(s: JoinScope, k: Kept, signal: AbortSignal): Promise<void> {
    const box = await this.host.mailbox(s);
    const sec = await this.secrets(s, k.joinId);
    if (!box || !sec) return this.switchToCode(s, k);
    // A10, G6: written and its pointer kept before a quit, its hiding perhaps not: hidden now, never written twice
    if (k.ptr) {
      if (k.ptr.kind === box.kind) await box.hide(k.ptr, signal);
      return this.apply(s, k, { ...k, phase: "asking" });
    }
    // each join write sweeps this mailbox's leftovers older than a day (a page per provider: bounded)
    await box.sweep(this.host.now() - JOIN_DAY_MS, signal).catch((error: unknown) => this.host.log("warn", "a join sweep failed", error instanceof Error ? error.name : error));
    const joinId = bytes(k.joinId);
    const ek = joinPublicKey(sec.seed);
    const bindN = requestBind(s.accountId, s.installId, joinId, bytes(k.nN), ek);
    const raw = message(s.email, "request", joinId, joinData("request", joinId, sec.cN, bindN, k.until), this.host.now());
    if (!this.host.live(s)) throw new Stale();
    const ptr = await box.write(raw, (p) => this.apply(s, k, { ...k, ptr: p }), signal);
    this.host.log("info", `join: request ${ptr ? "written" : "not written; a code instead"}`);
    if (!ptr) return this.switchToCode(s, k);
    await this.apply(s, k, { ...k, ptr, phase: "asking" });
  }

  private async ask(s: JoinScope, t: ShareTransport, k: Kept, signal: AbortSignal): Promise<void> {
    let body: object = { mode: "code", joinId: k.joinId, nN: k.nN };
    if (k.mode === "mailbox") {
      const sec = await this.secrets(s, k.joinId);
      if (!sec || !k.ptr) return this.switchToCode(s, k);
      body = { mode: "mailbox", joinId: k.joinId, nN: k.nN, ek: b64(joinPublicKey(sec.seed)), ptr: k.ptr, proof: b64(joinProof(sec.cN, bytes(k.joinId))) };
    }
    const res = await t.call("join/ask", body, joinAskResponse, { signal });
    this.host.log("info", `join: asked (${k.mode}) ${res.ok ? "ok" : res.failure.kind}`);
    if (res.ok) {
      const until = Math.min(k.until, this.host.now() + (res.value.until - res.value.time));
      const { retryAt: _, ...rest } = k;
      return this.apply(s, k, { ...rest, until, phase: "waiting" });
    }
    await this.refused(s, k, res.failure);
  }

  /** one held wait: the answer opened and kept, a decline's grace, a pairing for the code, or the end */
  private async waitOnce(s: JoinScope, t: ShareTransport, k: Kept, signal: AbortSignal): Promise<void> {
    const res = await t.call("join/wait", { joinId: k.joinId, knows: { declined: k.declinedAt !== undefined, pairing: this.codeShowing } }, joinWaitResponse, { signal });
    // the join it waited on was replaced meanwhile (Use a code instead): its answer is nothing to this one (A9)
    if (this.kept?.joinId !== k.joinId || !this.host.live(s)) throw new Stale();
    if (!res.ok) return this.refused(s, k, res.failure);
    const w = res.value;
    if (w.state !== "waiting" || w.declined) this.host.log("info", `join: heard ${w.state}${w.declined ? ", declined" : ""}${w.refused ? ", refused" : ""}`);
    if (this.codeShowing !== (w.pairing ?? false)) {
      this.codeShowing = w.pairing ?? false;
      this.host.changed();
    }
    // a member's "That's not me" (or a request it couldn't confirm): no other join by itself, so the members aren't
    // prompted again for a device the person said wasn't theirs (the staging run)
    if (w.state === "ended") return this.end(s, k, w.refused ? "refused" : "gone");
    if (w.state === "answered" && w.answer) return this.open(s, k, w.answer, signal);
    if (w.declined && k.declinedAt === undefined) await this.apply(s, k, { ...k, declinedAt: this.host.now() });
    else if (k.declinedAt !== undefined && this.host.now() - k.declinedAt >= DECLINE_GRACE_MS) await this.switchToCode(s, k);
    this.host.changed();
  }

  private async open(s: JoinScope, k: Kept, a: NonNullable<JoinWaitResponse["answer"]>, signal: AbortSignal): Promise<void> {
    const box = await this.host.mailbox(s);
    const sec = await this.secrets(s, k.joinId);
    if (!box || !sec) return this.switchToCode(s, k);
    const joinId = bytes(k.joinId);
    const got = await readAt(box, a.ptr, s.email, "answer", joinId, signal, () => this.host.now());
    // a quit or a stop mid-read changes nothing (G8)
    if (got.kind === "aborted") throw new Stale();
    // not there (deleted, or never shown): no one's fault, so not counted; one more join by itself, then a code (item 9)
    if (got.kind === "missing") return this.end(s, k, "gone");
    let opened: { epoch: number; root: Uint8Array };
    try {
      opened = await openHandover(
        { accountId: s.accountId, installO: a.installO, installN: s.installId, joinId, epoch: a.epoch, nN: bytes(k.nN), nO: bytes(a.nO), ek: joinPublicKey(sec.seed), ct: bytes(a.ct) },
        { seed: sec.seed, cN: sec.cN, m: got.msg.secret, bindO: got.msg.bind, sealed: bytes(a.sealed) },
      );
    } catch {
      return this.suspect(s, k);
    }
    try {
      // the keys from R must be the epoch's the object holds: a lying server or a stale epoch otherwise
      const keys = await deriveShareKeys(opened.root);
      if (b64(keys.verifyKey) !== a.verifyKey) return await this.suspect(s, k);
      if (signal.aborted || !this.host.live(s) || this.kept?.joinId !== k.joinId) throw new Stale();
      // R kept first; only then does the X-Wing secret go (a quit between them opens it again, A6)
      await this.host.keep(s, opened.epoch, opened.root);
      if (signal.aborted || !this.host.live(s) || this.kept?.joinId !== k.joinId) throw new Stale();
      await this.apply(s, k, { ...k, phase: "staged", staged: { epoch: opened.epoch, answerPtr: a.ptr } });
      if (signal.aborted || !this.host.live(s) || this.kept?.joinId !== k.joinId) throw new Stale();
      await this.host.secret.drop(secretName(s.accountId, k.joinId));
    } finally {
      opened.root.fill(0);
      sec.seed.fill(0);
    }
  }

  /** `join/done`, signed under the epoch's key, until it lands; then this Mac is a member, then the join's state goes */
  private async done(s: JoinScope, t: ShareTransport, k: Kept, signal: AbortSignal): Promise<void> {
    const staged = k.staged!;
    const keys = await this.host.keys(s, staged.epoch);
    if (signal.aborted || !this.host.live(s) || this.kept?.joinId !== k.joinId) throw new Stale();
    if (!keys) return this.end(s, k, "gone");
    const res = await t.call("join/done", { epoch: staged.epoch, joinId: k.joinId }, shareMeta, { sign: { keys, epoch: staged.epoch, route: "join/done" }, signal });
    if (signal.aborted || !this.host.live(s) || this.kept?.joinId !== k.joinId) throw new Stale();
    if (!res.ok) {
      if (res.failure.kind === "unreachable") throw new Error("unreachable");
      return this.end(s, k, "gone");
    }
    // A15, G13: the membership is kept before the staged join goes, so a quit between them finishes it again
    await this.host.admitted(s, staged.epoch, keys);
    if (signal.aborted || !this.host.live(s) || this.kept?.joinId !== k.joinId) throw new Stale();
    // Drop any staged join secret left behind if a previous shutdown interrupted open() after apply(), before clearing state
    await this.host.secret.drop(secretName(s.accountId, k.joinId));
    if (signal.aborted || !this.host.live(s) || this.kept?.joinId !== k.joinId) throw new Stale();
    this.failure = null;
    await this.write(s, null);
    if (signal.aborted || !this.host.live(s)) return;
    // as a member, N removes both messages (Gmail's stay in Trash)
    const box = await this.host.mailbox(s);
    if (signal.aborted || !this.host.live(s)) return;
    for (const ptr of [k.ptr, staged.answerPtr]) if (box && ptr && ptr.kind === box.kind) await box.remove(ptr, signal).catch(() => {});
  }

  private async refused(s: JoinScope, k: Kept, f: ShareFailure): Promise<void> {
    switch (f.kind) {
      case "stepUp":
        return this.apply(s, k, { ...k, phase: "stepUp" });
      case "codeOnly":
        return this.switchToCode(s, k);
      case "joinGone":
        return this.end(s, k, "gone");
      case "unreachable":
        throw new Error("unreachable");
      case "signedOut":
        // the join is kept as it stands: signed in again to the same account, it goes on
        this.host.sessionEnded(s);
        throw new Stale();
      case "busy":
        // a limit of the account's: the same join, asked again once it's over (A7: never a new join at once)
        return this.apply(s, k, { ...k, retryAt: f.until !== null ? this.host.localTime(f.until) : this.host.now() + BUSY_RETRY_MS });
      case "notPro":
        // Pro ended: the join stops, nothing new starts; Pro coming back joins again (A7)
        this.host.log("info", "a join stopped: not Pro");
        return this.cancelOwn(s, k);
      default:
        this.host.log("warn", `a join was refused (${f.kind})`);
        return this.end(s, k, "gone");
    }
  }

  /** a binding, the open or the verify key failed: the join ends, no mailbox retry (item 9); the reason stays beside the code field (G11) */
  private async suspect(s: JoinScope, k: Kept): Promise<void> {
    const t = await this.host.transport(s);
    // N's own cancel: counted against this install alone, never the account's failed joins (A8)
    await t?.call("join/cancel", { joinId: k.joinId, suspect: true }, shareMeta).catch(() => {});
    await this.clear(s, k);
    this.failure = "mailbox";
    await this.begin(s, "code", k.failures, { keepFailure: true });
  }

  private async switchToCode(s: JoinScope, k: Kept): Promise<void> {
    this.host.log("info", `join: to a code (from ${k.mode}, ${k.phase})`);
    await this.cancelOwn(s, k);
    await this.begin(s, "code", k.failures, { keepFailure: true });
  }

  private async cancelOwn(s: JoinScope, k: Kept, signal?: AbortSignal): Promise<void> {
    const t = await this.host.transport(s);
    if (signal?.aborted || !this.host.live(s)) return;
    await t?.call("join/cancel", { joinId: k.joinId }, shareMeta, signal ? { signal } : undefined).catch(() => {});
    if (signal?.aborted || !this.host.live(s)) return;
    await this.clear(s, k, signal);
  }

  /**
   * The join ended without this Mac in: a mailbox one is tried once more by itself, then a code; a code one again only
   * while this Mac hasn't started RESTARTS_MAX by itself (A7: no loop at a full quota or a member's "That's not me").
   */
  private async end(s: JoinScope, k: Kept, why: "gone" | "expired" | "refused"): Promise<void> {
    this.host.log("info", `join: ended (${k.mode}, ${why})`);
    await this.clear(s, k);
    if (k.mode === "code" && this.typing > 0) return;
    if (why === "refused") {
      // kept for this session, so a quit or the window to the front doesn't start another (the Codex review)
      if (this.host.live(s)) await this.host.state.set(s, REFUSED_KEY, s.session);
      this.failure = "ended";
      return this.host.changed();
    }
    if (why === "expired") {
      this.failure = "expired";
      return this.host.changed();
    }
    if (k.failures >= RESTARTS_MAX) {
      this.failure = "ended";
      return this.host.changed();
    }
    await this.begin(s, k.mode === "mailbox" && k.failures < 1 ? "auto" : "code", k.failures + 1, { keepFailure: true });
  }

  /** the join's secrets and its own message go */
  private async clear(s: JoinScope, k: Kept, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted || !this.host.live(s)) return;
    await this.host.secret.drop(secretName(s.accountId, k.joinId));
    if (signal?.aborted || !this.host.live(s)) return;
    const box = k.ptr ? await this.host.mailbox(s) : null;
    if (signal?.aborted || !this.host.live(s)) return;
    if (box && k.ptr?.kind === box.kind) await box.remove(k.ptr, signal ?? this.runCtl.signal).catch(() => {});
    if (signal?.aborted || !this.host.live(s)) return;
    this.codeShowing = false;
    if (this.kept?.joinId === k.joinId) await this.write(s, null);
  }

  /** this Mac is leaving the account mid-join (before Pro forgets the session): its join, secrets and message go */
  async leave(): Promise<void> {
    const s = this.host.scope();
    this.runCtl.abort();
    if (!s) return;
    try {
      await this.load(s);
      if (this.kept) await this.cancelOwn(s, this.kept);
    } catch (error) {
      if (!(error instanceof Stale)) throw error;
    }
    this.failure = null;
  }

  /** the code-mode join was committed (the pairing's own flow kept `R`): nothing left to wait for */
  async committed(): Promise<void> {
    const s = this.host.scope();
    if (!s) return;
    await this.halt();
    try {
      await this.load(s);
      if (this.kept) await this.write(s, null);
    } catch (error) {
      if (!(error instanceof Stale)) throw error;
    }
    this.failure = null;
  }

  /** the account or session changed, or this Mac signed out (A2): the run stops at once, nothing of it is kept here */
  forget(): void {
    this.stop();
    this.kept = null;
    this.loadedFor = null;
    this.codeShowing = false;
    this.failure = null;
  }

  stop(): void {
    this.runCtl.abort();
    this.runCtl = new AbortController();
    if (this.graceTimer) clearTimeout(this.graceTimer);
    this.graceTimer = null;
  }
}

/** O's kept answer for a join (the same `answerId` again after a quit or a lost response); its secrets are in the secret store */
interface KeptAnswer {
  answerId: string;
  nO: string;
  ct: string;
  sealed: string;
  bindO: string;
  epoch: number;
  /** the join's end on the server's clock: the row goes after it */
  until: number;
  ptr?: JoinPointerWire;
  /** done: answered (won or not) */
  over?: true;
}

export interface ResponderHost extends JoiningHost {
  codeJoin(view: JoinView): void;
  bootstrap(s: JoinScope, view: JoinView, proof: Uint8Array): Promise<boolean>;
  /** every pending check's joins (a code shown on another device is said only while its join is live, G12) */
  pendingSeen?(views: readonly JoinView[]): void;
  /** a join this Mac couldn't confirm (O's warning, item 7) */
  suspected(): void;
  /** `join/pending` refused this Mac as not one of the account's devices (set up by another meanwhile): it joins */
  notMember?(): void;
}

/** O: a member (or the first device) answering joins it hears of. */
export class Responder {
  private busy: Promise<void> | null = null;
  private again = false;
  private ctl = new AbortController();

  constructor(private readonly host: ResponderHost) {}

  /**
   * A knock (the sign-in mail, a dropped join message, `joins` in a share response, Devices opening): `join/pending`,
   * held while the Worker says a code just went out, then each join handed here answered. One check at a time; a knock
   * meanwhile asks for one more after it.
   */
  check(o: { wait?: boolean } = {}): Promise<void> {
    if (this.busy) {
      this.again = true;
      return this.busy;
    }
    this.busy = this.loop(o.wait ?? false).finally(() => {
      this.busy = null;
    });
    return this.busy;
  }

  private async loop(wait: boolean): Promise<void> {
    const s = this.host.scope();
    if (!s) return;
    const signal = this.ctl.signal;
    await this.prune(s, signal).catch(() => {});
    do {
      this.again = false;
      if (!this.host.live(s)) return;
      const t = await this.host.transport(s);
      if (!t) return;
      const got = await pendingJoins(t, wait, signal, (f) => {
        if (f.kind === "notMember") this.host.notMember?.();
      }).catch(() => null);
      if (got) this.host.pendingSeen?.(got.views);
      this.host.log("info", `join: knock, ${got ? `${got.views.length} pending` : "refused"}`);
      // the knock came before any join made the account's object (A7): asked again while the Worker says a code is fresh
      if (got && !got.views.length && got.until !== null && got.until > got.serverNow) {
        await sleep(Math.min(KNOCK_RETRY_MS, got.until - got.serverNow), signal);
        this.again = true;
        continue;
      }
      for (const v of got?.views ?? []) {
        if (signal.aborted || !this.host.live(s)) return;
        if (v.mode === "code") this.host.codeJoin(v);
        else
          await this.answer(s, t, v, signal).catch((error: unknown) => {
            if (!(error instanceof Stale) && !signal.aborted) this.host.log("warn", "answering a join failed", error instanceof Error ? error.name : error);
          });
      }
    } while (this.again && !signal.aborted);
  }

  private async keep(s: JoinScope, joinId: string, k: KeptAnswer): Promise<void> {
    if (!this.host.live(s)) throw new Stale();
    await this.host.state.set(s, answerKey(joinId), JSON.stringify(k));
  }

  private async answer(s: JoinScope, t: ShareTransport, v: JoinView, signal: AbortSignal): Promise<void> {
    if (!v.ptr || !v.ek) return;
    this.host.log("info", `join: answering a ${v.ptr.kind} request`);
    const keptRaw = await this.host.state.get(s, answerKey(v.joinId));
    let kept = keptRaw ? (JSON.parse(keptRaw) as KeptAnswer) : null;
    if (kept?.over) return;
    /** a pointer kept before a quit: its message may not be hidden yet (A10) */
    const resumed = !!kept?.ptr;
    const box = await this.host.mailbox(s);
    // another kind of connection, or not the mailbox at all, can't read the pointer: say so, and N moves to a code (G8, G10)
    if (!box || box.kind !== v.ptr.kind) {
      this.host.log("info", `join: declined (${box ? `this Mac reads it as ${box.kind}` : "no Pro mailbox here"})`);
      return this.decline(s, t, v.joinId, signal);
    }
    const joinId = bytes(v.joinId);
    const secretOf = answerSecretName(s.accountId, v.joinId);
    if (!kept) {
      const req = await readAt(box, v.ptr, s.email, "request", joinId, signal, () => this.host.now());
      if (req.kind === "aborted") throw new Stale();
      // not there (deleted, never shown, or something else at the pointer): ended plainly, never as suspect (G8, A8)
      if (req.kind === "missing") {
        this.host.log("info", "join: the request wasn't at its pointer");
        return this.endPlainly(s, t, v.joinId, signal);
      }
      const bindN = requestBind(s.accountId, v.installN, joinId, bytes(v.nN), bytes(v.ek));
      if (b64(bindN) !== b64(req.msg.bind)) {
        // this join's own request, its binding failed: a swapped key, which a member reports (the evidence the object counts)
        return this.reportSuspect(s, t, v.joinId, signal);
      }
      const proof = joinProof(req.msg.secret, joinId);
      let epoch = this.host.memberEpoch();
      if (epoch === null) {
        if (!this.host.live(s)) throw new Stale();
        // the account's first device: set up for this join with the proof only its request gives (item 4)
        const set = await this.host.bootstrap(s, v, proof);
        this.host.log("info", `join: first device ${set ? "set the account up" : "couldn't set the account up"}`);
        if (!set) return;
        epoch = 1;
      }
      const nO = random(16);
      const m = random(32);
      const root = await this.host.root(s, epoch);
      try {
        const sealed = await sealHandover({ accountId: s.accountId, installO: s.installId, installN: v.installN, joinId, epoch, nN: bytes(v.nN), nO, ek: bytes(v.ek) }, { cN: req.msg.secret, bindN: req.msg.bind, m, root });
        if (!this.host.live(s)) throw new Stale();
        await this.host.secret.put(secretOf, JSON.stringify({ m: b64(m), proof: b64(proof) }));
        kept = { answerId: b64(random(16)), nO: b64(nO), ct: b64(sealed.ct), sealed: b64(sealed.sealed), bindO: b64(sealed.bindO), epoch, until: v.until };
      } finally {
        root.fill(0);
        m.fill(0);
      }
      await this.keep(s, v.joinId, kept);
    }
    const sec = await this.host.secret.get(secretOf);
    const keys = await this.host.keys(s, kept.epoch);
    if (!keys || !sec) return;
    const { m, proof } = JSON.parse(sec) as { m: string; proof: string };
    if (!kept.ptr) {
      await box.sweep(this.host.now() - JOIN_DAY_MS, signal).catch(() => {});
      const data = joinData("answer", joinId, bytes(m), bytes(kept.bindO), v.until);
      const base = kept;
      if (!this.host.live(s)) throw new Stale();
      const ptr = await box.write(message(s.email, "answer", joinId, data, this.host.now()), (p) => this.keep(s, v.joinId, { ...base, ptr: p }), signal);
      if (!ptr) return;
      kept = { ...kept, ptr };
      await this.keep(s, v.joinId, kept);
    } else if (resumed) await box.hide(kept.ptr, signal);
    const res = await t.call(
      "join/answer",
      { epoch: kept.epoch, joinId: v.joinId, answerId: kept.answerId, nO: kept.nO, ct: kept.ct, ptr: kept.ptr, proof, sealed: kept.sealed },
      joinAnswerResponse,
      { sign: { keys, epoch: kept.epoch, route: "join/answer" }, signal },
    );
    this.host.log("info", `join: answer ${res.ok ? (res.value.won ? "taken" : "another's taken") : res.failure.kind}`);
    if (!res.ok && res.failure.kind === "unreachable") return;
    // another member's answer stood: this one's message goes (only a confirmed loser deletes, A6)
    if (res.ok && !res.value.won && kept.ptr) await box.remove(kept.ptr, signal).catch(() => {});
    // only that it was answered is kept, till the join's day ends (G13)
    await this.keep(s, v.joinId, { answerId: kept.answerId, nO: "", ct: "", sealed: "", bindO: "", epoch: kept.epoch, until: kept.until, over: true });
    if (signal.aborted || !this.host.live(s)) throw new Stale();
    await this.host.secret.drop(secretOf);
  }

  /** what this Mac signs with, when it's a member with its key */
  private async signer(s: JoinScope): Promise<{ keys: ShareKeys; epoch: number } | null> {
    const epoch = this.host.memberEpoch();
    const keys = epoch !== null ? await this.host.keys(s, epoch) : null;
    return keys && epoch !== null ? { keys, epoch } : null;
  }

  /** "I can't read it here": a member's signed; the first device's, before the account is set up, unsigned (G10) */
  private async decline(s: JoinScope, t: ShareTransport, joinId: string, signal: AbortSignal): Promise<void> {
    const signer = await this.signer(s);
    if (!this.host.live(s)) throw new Stale();
    if (signer) await t.call("join/decline", { epoch: signer.epoch, joinId }, shareMeta, { sign: { ...signer, route: "join/decline" }, signal });
    else await t.call("join/decline", { joinId }, shareMeta, { signal });
  }

  /** a request not there: a member ends the join plainly (N tries once more, then a code); the first device declines */
  private async endPlainly(s: JoinScope, t: ShareTransport, joinId: string, signal: AbortSignal): Promise<void> {
    const signer = await this.signer(s);
    if (!signer) return this.decline(s, t, joinId, signal);
    if (!this.host.live(s)) throw new Stale();
    await t.call("join/cancel", { joinId, epoch: signer.epoch }, shareMeta, { sign: { ...signer, route: "join/cancel" }, signal });
  }

  /** a binding that failed: not answered, the join ended (a member's: signed and counted), and said (item 7) */
  private async reportSuspect(s: JoinScope, t: ShareTransport, joinId: string, signal: AbortSignal): Promise<void> {
    const signer = await this.signer(s);
    if (!this.host.live(s)) throw new Stale();
    if (signer) await t.call("join/cancel", { joinId, epoch: signer.epoch, suspect: true }, shareMeta, { sign: { ...signer, route: "join/cancel" }, signal });
    else await this.decline(s, t, joinId, signal);
    this.host.suspected();
  }

  /** answers whose join's day is over go (G13) */
  private async prune(s: JoinScope, signal: AbortSignal): Promise<void> {
    const now = this.host.now();
    for (const key of await this.host.state.keys(s, ANSWER_PREFIX)) {
      if (signal.aborted || !this.host.live(s)) throw new Stale();
      const raw = await this.host.state.get(s, key);
      let until = 0;
      try {
        until = raw ? ((JSON.parse(raw) as Partial<KeptAnswer>).until ?? 0) : 0;
      } catch {
        until = 0;
      }
      // the server's clock may run ahead of this one: a day's slack is plenty
      if (until + JOIN_DAY_MS > now) continue;
      if (signal.aborted || !this.host.live(s)) throw new Stale();
      // Drop the secret before removing the cleanup marker so an interruption never orphans the secret
      await this.host.secret.drop(answerSecretName(s.accountId, key.slice(ANSWER_PREFIX.length)));
      if (signal.aborted || !this.host.live(s)) throw new Stale();
      await this.host.state.set(s, key, null);
    }
  }

  /** the account or session changed, or the backend stops: what's under way ends at once (A2) */
  stop(): void {
    this.ctl.abort();
    this.ctl = new AbortController();
  }
}

/** `join/pending` as the transport answers it (null: refused or unreachable) */
export async function pendingJoins(t: ShareTransport, wait: boolean, signal?: AbortSignal, refused?: (f: ShareFailure) => void): Promise<{ views: JoinView[]; until: number | null; serverNow: number } | null> {
  const res = await t.call("join/pending", wait ? { wait: true } : {}, joinPendingResponse, signal ? { signal } : {});
  if (!res.ok) refused?.(res.failure);
  return res.ok ? { views: res.value.pending, until: res.value.until ?? null, serverNow: res.value.time } : null;
}
