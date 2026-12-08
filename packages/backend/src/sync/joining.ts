import { joinAnswerResponse, joinAskResponse, joinPendingResponse, joinWaitResponse, shareMeta, toBase64Url, fromBase64Url, type JoinPointerWire, type JoinView } from "@terno/cloud-protocol";
import { buildJoinMessage, readJoinMessage, type JoinKind } from "@terno/core";
import { t as text } from "@terno/i18n";
import { deriveShareKeys, joinData, JoinError, joinProof, joinPublicKey, openHandover, requestBind, sealHandover, type ShareKeys } from "@terno/sync";
import type { ShareAccess } from "../cloud/pro";
import type { ShareFailure, ShareTransport } from "./transport";

/**
 * Plan 320 §4.7: joining by signing in, the device's two halves. `Joiner` is N, this Mac joining the account's devices;
 * `Responder` is O, a member (or the account's first device) answering a join it heard of. Each half is a durable state
 * machine: what it's about to do is kept in `sync_state` (and its secrets in the secret store) before anything is sent,
 * so a quit, a lost response or a sleeping lid resumes where it was while the join lives (the design review, A6). Every
 * request a step sends is repeated with the same body, which the object answers as the same success. No timer runs
 * unless a join is under way, and then only in bounded bursts caused by the person's sign-in (Decision 7).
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

export interface JoiningHost {
  /** what the join is asked as (null: not signed in) and a transport for it */
  access(): ShareAccess | null;
  transport(): Promise<ShareTransport | null>;
  state: { get(key: string): Promise<string | null>; set(key: string, value: string | null): Promise<void> };
  secret: { get(name: string): Promise<string | null>; put(name: string, value: string): Promise<void>; drop(name: string): Promise<void> };
  /** the Pro account's mailbox as this Mac holds it, when it can hide a message there (null: a code instead) */
  mailbox(email: string): Promise<JoinBox | null>;
  /** this Mac's key for an epoch, kept (`R` first, before anything else, A6) */
  keep(epoch: number, root: Uint8Array): Promise<ShareKeys>;
  keys(epoch: number): Promise<ShareKeys | null>;
  /** `R` of this Mac's epoch, to hand over */
  root(epoch: number): Promise<Uint8Array>;
  /** N was admitted: the engine, its own record and its first join (DevicesService.joined) */
  admitted(epoch: number, keys: ShareKeys): Promise<void>;
  /** the first device set the account up: it seeds before it answers (§5.4, A4) */
  bootstrapped(keys: ShareKeys): Promise<void>;
  /** this Mac's epoch while it's a member with its key (null: it isn't one) */
  memberEpoch(): number | null;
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
  failure: "mailbox" | "expired" | null;
}

const JOIN_KEY = "join";
const answerKey = (joinId: string) => `answer:${joinId}`;
const secretName = (acct: string, joinId: string) => `share:join:${acct}:${joinId}`;
/** a provider may show a message a moment after it's written */
const READ_RETRY_MS = 2 * 60_000;
const READ_STEP_MS = 3_000;
/** after a member's decline, N moves to a code if no answer came in this long (G8): past Gmail's and Outlook's 40 s polls, so a member that can read it has heard the knock (the simulation) */
const DECLINE_GRACE_MS = 60_000;
/** "Use a code instead" after this long without an answer */
const OFFER_CODE_MS = 2 * 60_000;
/** a knock before any join exists is asked again this often, while the Worker says a code is fresh (A7) */
const KNOCK_RETRY_MS = 10_000;
/** a burst of held waits after the person's sign-in, a start or the window to the front */
const WAIT_BURST_MS = 2 * 60_000;
const JOIN_DAY_MS = 24 * 60 * 60_000;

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

/** the message's subject and text, in this Mac's language (another mail app shows them) */
function message(address: string, kind: JoinKind, joinId: Uint8Array, data: Uint8Array, now: number): Uint8Array {
  return buildJoinMessage({ address, kind, joinId, data, subject: text("devices.joinMail.subject"), body: text("devices.joinMail.body"), date: now });
}

/** reads a hidden message at its pointer, again for up to 2 minutes (a late provider); null when it never shows */
async function readAt(box: JoinBox, ptr: JoinPointerWire, address: string, kind: JoinKind, joinId: Uint8Array, signal: AbortSignal) {
  const until = Date.now() + READ_RETRY_MS;
  for (;;) {
    const raw = await box.read(ptr, signal).catch(() => null);
    const got = raw ? readJoinMessage(raw, address) : null;
    if (got && got.kind === kind && b64(got.joinId) === b64(joinId) && got.expiresAt > Date.now()) return got;
    if (Date.now() >= until || signal.aborted) return null;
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
  /** mailbox failures so far (two: a code instead) */
  failures: number;
  startedAt: number;
  staged?: { epoch: number; answerPtr: JoinPointerWire };
  declinedAt?: number;
}

/** N: this Mac joining the account's devices. */
export class Joiner {
  private kept: Kept | null = null;
  private loaded = false;
  private running: Promise<void> | null = null;
  private abort = new AbortController();
  private burstUntil = 0;
  private codeShowing = false;
  private failure: JoinStanding["failure"] = null;
  /** a code for a code-mode join waits here (the person typed it) */
  constructor(private readonly host: JoiningHost) {}

  /** where this Mac's join stands, for Devices and the sign-in flow; null: no join */
  standing(): JoinStanding | null {
    const k = this.kept;
    if (!k) return this.failure ? { phase: "failed", offerCode: true, codeShowing: false, failure: this.failure } : null;
    const phase: JoinPhase = k.phase === "stepUp" ? "stepUp" : k.mode === "code" ? "code" : k.phase === "staged" ? "adding" : "waiting";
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
  private typing = 0;

  /** the join under way (its id, mode) for the code path */
  current(): { joinId: string; mode: "mailbox" | "code" } | null {
    return this.kept ? { joinId: this.kept.joinId, mode: this.kept.mode } : null;
  }

  private async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    const raw = await this.host.state.get(JOIN_KEY);
    try {
      const k = raw ? (JSON.parse(raw) as Kept) : null;
      this.kept = k && typeof k.joinId === "string" ? k : null;
    } catch {
      this.kept = null;
    }
  }

  private async save(k: Kept | null): Promise<void> {
    this.kept = k;
    await this.host.state.set(JOIN_KEY, k ? JSON.stringify(k) : null);
    this.host.changed();
  }

  /**
   * Start or resume: a join kept from before goes on while it lives; otherwise a new one when `fresh` (signed in with
   * another device signed in, not a member). Runs a burst of held waits; nothing more once the burst ends.
   */
  async wake(o: { fresh?: boolean } = {}): Promise<void> {
    await this.load();
    const access = this.host.access();
    if (!access) return;
    if (this.kept && this.kept.until <= this.host.now()) await this.end("expired");
    if (!this.kept && o.fresh) await this.begin(access, "auto");
    if (!this.kept) return;
    this.burstUntil = this.host.now() + WAIT_BURST_MS;
    this.running ??= this.run().finally(() => {
      this.running = null;
    });
  }

  /** the person's "Use a code instead" (or two mailbox failures, a decline, no place to hide a message) */
  async useCode(): Promise<void> {
    await this.load();
    const access = this.host.access();
    if (!access) return;
    if (this.kept?.mode === "code") return void this.wake();
    // the mailbox join ends first, so an answer still under way for it is refused (A9)
    if (this.kept) await this.cancelOwn();
    await this.begin(access, "code");
    await this.wake();
  }

  /** "Try again" after a day without an answer */
  async again(): Promise<void> {
    this.failure = null;
    await this.wake({ fresh: true });
  }

  private async begin(access: ShareAccess, mode: "auto" | "code"): Promise<void> {
    this.failure = null;
    const box = mode === "code" ? null : await this.host.mailbox(access.email);
    const joinId = random(16);
    const now = this.host.now();
    const k: Kept = { joinId: b64(joinId), mode: box ? "mailbox" : "code", nN: b64(random(16)), until: now + JOIN_DAY_MS, phase: box ? "writing" : "asking", failures: this.kept?.failures ?? 0, startedAt: now };
    if (box) await this.host.secret.put(secretName(access.accountId, k.joinId), JSON.stringify({ seed: b64(random(32)), cN: b64(random(32)) }));
    await this.save(k);
  }

  private async secrets(acct: string, joinId: string): Promise<{ seed: Uint8Array; cN: Uint8Array } | null> {
    const raw = await this.host.secret.get(secretName(acct, joinId));
    if (!raw) return null;
    const v = JSON.parse(raw) as { seed: string; cN: string };
    return { seed: bytes(v.seed), cN: bytes(v.cN) };
  }

  /** each step from where the kept state is, until the join is done, ends, or the burst does */
  private async run(): Promise<void> {
    const signal = this.abort.signal;
    while (this.kept && !signal.aborted) {
      // this Mac became a member another way (it started an epoch, a code's commit): its own join has nothing left to do
      if (this.host.memberEpoch() !== null && this.kept.phase !== "staged") {
        await this.cancelOwn();
        return;
      }
      const access = this.host.access();
      const t = await this.host.transport();
      if (!access || !t) return;
      const k = this.kept;
      try {
        if (k.phase === "writing") await this.write(access, k, signal);
        else if (k.phase === "asking") await this.ask(access, t, k);
        else if (k.phase === "staged") await this.done(access, t, k);
        else if (k.phase === "waiting") {
          if (this.host.now() >= this.burstUntil) return;
          await this.waitOnce(access, t, k, signal);
        } else return;
      } catch (error) {
        this.host.log("warn", "joining stopped", error instanceof Error ? error.name : error);
        return;
      }
    }
  }

  private async write(access: ShareAccess, k: Kept, signal: AbortSignal): Promise<void> {
    const box = await this.host.mailbox(access.email);
    const s = await this.secrets(access.accountId, k.joinId);
    if (!box || !s) return this.switchToCode();
    const joinId = bytes(k.joinId);
    const ek = joinPublicKey(s.seed);
    const bindN = requestBind(access.accountId, access.installId, joinId, bytes(k.nN), ek);
    const raw = message(access.email, "request", joinId, joinData("request", joinId, s.cN, bindN, k.until), this.host.now());
    const ptr = await box.write(raw, (p) => this.save({ ...k, ptr: p }), signal);
    if (!ptr) return this.switchToCode();
    await this.save({ ...k, ptr, phase: "asking" });
  }

  private async ask(access: ShareAccess, t: ShareTransport, k: Kept): Promise<void> {
    let body: object = { mode: "code", joinId: k.joinId, nN: k.nN };
    if (k.mode === "mailbox") {
      const s = await this.secrets(access.accountId, k.joinId);
      if (!s || !k.ptr) return this.switchToCode();
      body = { mode: "mailbox", joinId: k.joinId, nN: k.nN, ek: b64(joinPublicKey(s.seed)), ptr: k.ptr, proof: b64(joinProof(s.cN, bytes(k.joinId))) };
    }
    const res = await t.call("join/ask", body, joinAskResponse);
    if (res.ok) {
      const until = Math.min(k.until, this.host.now() + (res.value.until - res.value.time));
      return this.save({ ...k, until, phase: "waiting" });
    }
    await this.refused(res.failure);
  }

  /** one held wait: the answer opened and kept, a decline's grace, a pairing for the code, or the end */
  private async waitOnce(access: ShareAccess, t: ShareTransport, k: Kept, signal: AbortSignal): Promise<void> {
    const res = await t.call("join/wait", { joinId: k.joinId, knows: { declined: k.declinedAt !== undefined, pairing: this.codeShowing } }, joinWaitResponse, { signal });
    if (!res.ok) return this.refused(res.failure);
    const w = res.value;
    if (this.codeShowing !== (w.pairing ?? false)) {
      this.codeShowing = w.pairing ?? false;
      this.host.changed();
    }
    if (w.state === "ended") return this.end("mailbox");
    if (w.state === "answered" && w.answer) return this.open(access, k, w.answer, signal);
    if (w.declined && k.declinedAt === undefined) await this.save({ ...k, declinedAt: this.host.now() });
    else if (k.declinedAt !== undefined && this.host.now() - k.declinedAt >= DECLINE_GRACE_MS) await this.switchToCode();
    this.host.changed();
  }

  private async open(access: ShareAccess, k: Kept, a: NonNullable<import("@terno/cloud-protocol").JoinWaitResponse["answer"]>, signal: AbortSignal): Promise<void> {
    const box = await this.host.mailbox(access.email);
    const s = await this.secrets(access.accountId, k.joinId);
    if (!box || !s) return this.switchToCode();
    const joinId = bytes(k.joinId);
    const got = await readAt(box, a.ptr, access.email, "answer", joinId, signal);
    if (!got) return this.suspect(k);
    let opened: { epoch: number; root: Uint8Array };
    try {
      opened = await openHandover(
        { accountId: access.accountId, installO: a.installO, installN: access.installId, joinId, epoch: a.epoch, nN: bytes(k.nN), nO: bytes(a.nO), ek: joinPublicKey(s.seed), ct: bytes(a.ct) },
        { seed: s.seed, cN: s.cN, m: got.secret, bindO: got.bind, sealed: bytes(a.sealed) },
      );
    } catch {
      return this.suspect(k);
    }
    try {
      // the keys from R must be the epoch's the object holds: a lying server or a stale epoch otherwise
      const keys = await deriveShareKeys(opened.root);
      if (b64(keys.verifyKey) !== a.verifyKey) return this.suspect(k);
      // R kept first; only then does the X-Wing secret go (a quit between them opens it again, A6)
      await this.host.keep(opened.epoch, opened.root);
      await this.save({ ...k, phase: "staged", staged: { epoch: opened.epoch, answerPtr: a.ptr } });
      await this.host.secret.drop(secretName(access.accountId, k.joinId));
    } finally {
      opened.root.fill(0);
      s.seed.fill(0);
    }
  }

  /** `join/done`, signed under the epoch's key, until it lands; then the messages go and this Mac is a member */
  private async done(access: ShareAccess, t: ShareTransport, k: Kept): Promise<void> {
    const staged = k.staged!;
    const keys = await this.host.keys(staged.epoch);
    if (!keys) return this.end("mailbox");
    const res = await t.call("join/done", { epoch: staged.epoch, joinId: k.joinId }, shareMeta, { sign: { keys, epoch: staged.epoch, route: "join/done" } });
    if (!res.ok) {
      if (res.failure.kind === "unreachable") throw new Error("unreachable");
      return this.end("mailbox");
    }
    await this.save(null);
    this.failure = null;
    await this.host.admitted(staged.epoch, keys);
    // as a member, N removes both messages (Gmail's stay in Trash)
    const box = await this.host.mailbox(access.email);
    const signal = this.abort.signal;
    for (const ptr of [k.ptr, staged.answerPtr]) if (box && ptr && ptr.kind === box.kind) await box.remove(ptr, signal).catch(() => {});
  }

  private async refused(f: ShareFailure): Promise<void> {
    const k = this.kept!;
    switch (f.kind) {
      case "stepUp":
        return this.save({ ...k, phase: "stepUp" });
      case "codeOnly":
        return this.switchToCode();
      case "joinGone":
        return this.end("mailbox");
      case "unreachable":
        throw new Error("unreachable");
      default:
        this.host.log("warn", `a join was refused (${f.kind})`);
        return this.end("mailbox");
    }
  }

  /** a binding, the open or the verify key failed: the join ends on both sides, counted; no mailbox retry (item 9) */
  private async suspect(k: Kept): Promise<void> {
    const t = await this.host.transport();
    await t?.call("join/cancel", { joinId: k.joinId, suspect: true }, shareMeta).catch(() => {});
    await this.clear(k);
    this.failure = "mailbox";
    await this.begin(this.host.access()!, "code");
  }

  private async switchToCode(): Promise<void> {
    const k = this.kept;
    if (k) await this.cancelOwn();
    await this.begin(this.host.access()!, "code");
  }

  private async cancelOwn(): Promise<void> {
    const k = this.kept;
    if (!k) return;
    const t = await this.host.transport();
    await t?.call("join/cancel", { joinId: k.joinId }, shareMeta).catch(() => {});
    await this.clear(k);
  }

  /** the join ended without this Mac in: a mailbox one is tried once more by itself, then a code (item 9) */
  private async end(why: "mailbox" | "expired"): Promise<void> {
    const k = this.kept;
    if (!k) return;
    await this.clear(k);
    if (k.mode === "code" && this.typing > 0) return;
    if (why === "expired") {
      this.failure = "expired";
      return this.save(null);
    }
    const access = this.host.access();
    if (!access) return this.save(null);
    if (k.mode === "mailbox" && k.failures < 1) {
      await this.begin(access, "auto");
      await this.save({ ...this.kept!, failures: k.failures + 1 });
    } else await this.begin(access, "code");
  }

  /** the join's secrets and its own message go */
  private async clear(k: Kept): Promise<void> {
    const access = this.host.access();
    if (access) {
      await this.host.secret.drop(secretName(access.accountId, k.joinId));
      const box = k.ptr ? await this.host.mailbox(access.email) : null;
      if (box && k.ptr?.kind === box.kind) await box.remove(k.ptr, this.abort.signal).catch(() => {});
    }
    this.codeShowing = false;
    await this.save(null);
  }

  /** this Mac signed out or left the account mid-join: its join, secrets and message go */
  async leave(): Promise<void> {
    await this.load();
    await this.cancelOwn();
    this.failure = null;
  }

  /** the code-mode join was committed (the pairing's own flow kept `R`): nothing left to wait for */
  async committed(): Promise<void> {
    await this.load();
    if (this.kept) await this.save(null);
  }

  stop(): void {
    this.abort.abort();
    this.abort = new AbortController();
  }
}

/** O's kept answer for a join (the same `answerId` again after a quit or a lost response) */
interface KeptAnswer {
  answerId: string;
  nO: string;
  m: string;
  ct: string;
  sealed: string;
  bindO: string;
  epoch: number;
  proof: string;
  ptr?: JoinPointerWire;
  /** done: answered (won or not) */
  over?: true;
}

/** O: a member (or the first device) answering joins it hears of. */
export class Responder {
  private busy: Promise<void> | null = null;
  private again = false;
  private readonly abort = new AbortController();

  constructor(private readonly host: JoiningHost & { codeJoin(view: JoinView): void; bootstrap(view: JoinView, proof: Uint8Array): Promise<boolean> }) {}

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
    do {
      this.again = false;
      const t = await this.host.transport();
      if (!t) return;
      const got = await pendingJoins(t, wait);
      // the knock came before any join made the account's object (A7): asked again while the Worker says a code is fresh
      if (got && !got.views.length && got.until !== null && got.until > got.serverNow) {
        await sleep(Math.min(KNOCK_RETRY_MS, got.until - got.serverNow), this.abort.signal);
        this.again = true;
        continue;
      }
      for (const v of got?.views ?? []) {
        if (v.mode === "code") this.host.codeJoin(v);
        else await this.answer(t, v).catch((error: unknown) => this.host.log("warn", "answering a join failed", error instanceof Error ? error.name : error));
      }
    } while (this.again && !this.abort.signal.aborted);
  }

  private async answer(t: ShareTransport, v: JoinView): Promise<void> {
    const access = this.host.access();
    if (!access || !v.ptr || !v.ek) return;
    const signal = this.abort.signal;
    const keep = (k: KeptAnswer) => this.host.state.set(answerKey(v.joinId), JSON.stringify(k));
    const keptRaw = await this.host.state.get(answerKey(v.joinId));
    let kept = keptRaw ? (JSON.parse(keptRaw) as KeptAnswer) : null;
    if (kept?.over) return;
    const box = await this.host.mailbox(access.email);
    // another kind of connection can't read the pointer: say so, and N moves to a code (G8)
    if (!box || box.kind !== v.ptr.kind) {
      const epoch = this.host.memberEpoch();
      const keys = epoch !== null ? await this.host.keys(epoch) : null;
      if (keys && epoch !== null) await t.call("join/decline", { epoch, joinId: v.joinId }, shareMeta, { sign: { keys, epoch, route: "join/decline" } });
      return;
    }
    const joinId = bytes(v.joinId);
    if (!kept) {
      const req = await readAt(box, v.ptr, access.email, "request", joinId, signal);
      const bindN = req && requestBind(access.accountId, v.installN, joinId, bytes(v.nN), bytes(v.ek));
      if (!req || !bindN || b64(bindN) !== b64(req.bind)) {
        // a swapped key (or a forged request): not answered, the join ended, and said (item 7)
        await this.cancelSuspect(t, v.joinId);
        return;
      }
      const proof = joinProof(req.secret, joinId);
      let epoch = this.host.memberEpoch();
      if (epoch === null) {
        // the account's first device: set up for this join with the proof only its request gives (item 4)
        if (!(await this.host.bootstrap(v, proof))) return;
        epoch = 1;
      }
      const nO = random(16);
      const m = random(32);
      const root = await this.host.root(epoch);
      try {
        const sealed = await sealHandover({ accountId: access.accountId, installO: access.installId, installN: v.installN, joinId, epoch, nN: bytes(v.nN), nO, ek: bytes(v.ek) }, { cN: req.secret, bindN: req.bind, m, root });
        kept = { answerId: b64(random(16)), nO: b64(nO), m: b64(m), ct: b64(sealed.ct), sealed: b64(sealed.sealed), bindO: b64(sealed.bindO), epoch, proof: b64(proof) };
      } finally {
        root.fill(0);
      }
      await keep(kept);
    }
    const keys = await this.host.keys(kept.epoch);
    if (!keys) return;
    if (!kept.ptr) {
      const data = joinData("answer", joinId, bytes(kept.m), bytes(kept.bindO), v.until);
      const base = kept;
      const ptr = await box.write(message(access.email, "answer", joinId, data, this.host.now()), (p) => keep({ ...base, ptr: p }), signal);
      if (!ptr) return;
      kept = { ...kept, ptr };
      await keep(kept);
    }
    const res = await t.call(
      "join/answer",
      { epoch: kept.epoch, joinId: v.joinId, answerId: kept.answerId, nO: kept.nO, ct: kept.ct, ptr: kept.ptr, proof: kept.proof, sealed: kept.sealed },
      joinAnswerResponse,
      { sign: { keys, epoch: kept.epoch, route: "join/answer" } },
    );
    if (!res.ok && res.failure.kind === "unreachable") return;
    // another member's answer stood: this one's message goes (only a confirmed loser deletes, A6)
    if (res.ok && !res.value.won && kept.ptr) await box.remove(kept.ptr, signal).catch(() => {});
    await keep({ ...kept, m: "", sealed: "", over: true });
  }

  private async cancelSuspect(t: ShareTransport, joinId: string): Promise<void> {
    const epoch = this.host.memberEpoch();
    const keys = epoch !== null ? await this.host.keys(epoch) : null;
    if (keys && epoch !== null) await t.call("join/cancel", { joinId, epoch, suspect: true }, shareMeta, { sign: { keys, epoch, route: "join/cancel" } });
    this.suspected = true;
    this.host.changed();
  }

  /** a join this Mac couldn't confirm (O's warning, item 7), until Devices shows it */
  suspected = false;

  stop(): void {
    this.abort.abort();
  }
}

/** `join/pending` as the transport answers it (null: refused or unreachable) */
export async function pendingJoins(t: ShareTransport, wait: boolean): Promise<{ views: JoinView[]; until: number | null; serverNow: number } | null> {
  const res = await t.call("join/pending", wait ? { wait: true } : {}, joinPendingResponse);
  return res.ok ? { views: res.value.pending, until: res.value.until ?? null, serverNow: res.value.time } : null;
}

