// node scripts/share-sim/join.ts [--runs N]
// Plan 320 §4.7, joining by signing in, as state machines on two channels. T is Terno's server: it delivers, drops,
// swaps or forges any message, mints sessions and mails the person, but never reads the mailbox. The mailbox is the
// Pro account's own: the provider and every device holding it read and write it, and anyone can add a message (in the
// inbox; with a spoofed From and the person's own rule to Trash, in the hidden place too). Honest devices read only at
// the pointer they were given and check the whole envelope.
// The cryptography is symbolic but complete enough for an attacker to win when it should: an X-Wing ciphertext gives
// its secret only to the holder of the key it was made to (implicit rejection otherwise), and a recorder that breaks
// X-Wing learns every secret, so the forward-secrecy check isn't empty. K = KDF(ss ‖ cN ‖ M, salt H(ctx)), ctx covering
// the account, both installs, the join, the epoch, both nonces, ek and the ciphertext. At the end of every run each
// attacker tries every combination of what it knows (its keys, its ciphertexts' secrets, the mailbox secrets it read
// or made) against every sealed answer it saw.
// The object is the plan's logic: `proof` kept and never sent back (A3); an answer only with N's proof, from a member
// or the join's bootstrapper, idempotent per answerId (A6); join/done the only admission; the soft claim (G9); the
// recovery lock (A2). Devices keep their join states before each step that sends, and resume from them after a quit.
// After this model's first run (the fixes it led to, §4.7): a fresh sign-in is step-up for joining only (Start over and
// Remove take a code verified for the act); the lock records who set it (a member's stops a non-member's Start over, a
// non-member's doesn't, and a member of the epoch it replaced, never the removed one, may Start over); a wrong proof isn't counted; a decline frees its claim and N waits 60 s; the notice's baseline
// is the devices added before this one; a join message carrying a delivery hop is never read.
// After the code review of §4.7 (Gemini 4 Neon and Codex Astra): the bootstrap needs no step-up (N's live join and the
// proof only its request gives are the authorization, G2); a Start over during a lock keeps the union of the epochs it
// replaced and a sole member replacing itself never upgrades who set the lock (G1); a joiner's own cancel never spends
// the account's failed joins, and is limited per install (6 a day), while a member's `suspect` needs a binding that
// failed on a well-formed request: a message missing or unreadable at the pointer is a plain end (A8, G8); an account's
// first device that can't read the pointer declines unsigned (G10) and opens the code's bootstrap pairing; "added" is
// a server event at the answer as well as at admission, kept across unpairing, announced once per install (A1); a
// pointer kept before Gmail's trash is hidden on resume before anything else (A10, G6); devices evicted by a newer epoch
// rejoin by themselves (G4).
import { DAY, HOUR, MIN, Rng, SEC, h } from "./core.ts";

const ADDR = "me@example.com";
const CODE_FROM = "code@terno.app";
const ACCOUNT = "acct";
const LAT = 80;
const RETRY_MS = 5 * SEC;
const WAIT_MS = 10 * SEC; // join/wait and join/pending held this long
const CLAIM_MS = 15 * SEC;
const READ_FOR = 2 * MIN; // a provider may show a message late
const STEP_UP_MS = 10 * MIN;
const CODE_LIVES = 10 * MIN;
const USED_HOLD = 2 * MIN;
const LOCK_MS = 7 * DAY;
const LIVE_JOINS = 3;
const FAILED_PER_DAY = 10;
/** A8: a joiner's own cancellations a day, per install */
const JOINER_CANCELS_PER_DAY = 6;
const DECLINE_TO_CODE = 60 * SEC;
const OFFER_CODE = 2 * MIN;

type Conn = "gmail" | "imap" | "graph";

// ---------- symbolic cryptography ----------
/** X-Wing's math: which key a ciphertext was made to, and its secret (read only by `decap`, or a recorder that breaks it) */
let CTS = new Map<string, { ek: string; ss: string }>();
/** the signature scheme's math: a verify key and the R whose signing key it is */
let VKS = new Map<string, string>();
const ekOf = (dk: string) => h("xwing-ek", dk);
const decap = (c: string, dk: string) => {
  const e = CTS.get(c);
  return e && e.ek === ekOf(dk) ? e.ss : h("xwing-reject", dk, c);
};
const vkHash = (R: string) => h("vk", R);
const sign = (R: string | null, ...msg: (string | number)[]) => h("sig", R ?? "none", ...msg);
const sigOk = (vk: string, sig: string | undefined, ...msg: (string | number)[]) => {
  const R = VKS.get(vk);
  return R !== undefined && sig === h("sig", R, ...msg);
};
const proofOf = (cN: string, joinId: string) => h("terno/join/v1/proof", cN, joinId);
const bindNOf = (installN: string, joinId: string, nN: string, ek: string) => h("terno/join/v1/request", ACCOUNT, installN, joinId, nN, ek);
const bindOOf = (installO: string, joinId: string, nO: string, c: string) => h("terno/join/v1/answer", ACCOUNT, installO, joinId, nO, c);
const ctxOf = (installO: string, installN: string, joinId: string, epoch: number, nN: string, nO: string, ek: string, c: string) =>
  h("terno/join/v1", ACCOUNT, installO, installN, joinId, epoch, nN, nO, ek, c);
const kOf = (ss: string, cN: string, M: string, ctx: string) => h("terno/join/v1/key", ss, cN, M, h("salt", ctx));
interface Sealed {
  tag: string;
  epoch: number;
  R: string;
  aad: string;
}
const seal = (K: string, epoch: number, R: string, ctx: string): Sealed => ({ tag: h("gcm", K, ctx), epoch, R, aad: ctx });
const openSealed = (K: string, s: Sealed, ctx: string) => (s.tag === h("gcm", K, ctx) && s.aad === ctx ? s : null);

// ---------- the mailbox ----------
interface Ptr {
  kind: Conn;
  id: string;
}
interface Hdr {
  kind: "request" | "answer";
  id: string; // the header's plain id
  joinId: string; // the framed one
  secret: string;
  bind: string;
  expiresAt: number;
}
interface Mail {
  id: string;
  kind: Conn;
  /** "allmail": Gmail's insert before its trash (not hidden yet) */
  place: "hidden" | "inbox" | "allmail";
  /** its writer kept the pointer (a resume hides it) */
  kept?: boolean;
  /** a delivery hop (`Received: from …`): it was mailed in, not written by a mailbox holder */
  received: boolean;
  from: string;
  to: readonly string[];
  hdr?: Hdr;
  code?: boolean;
  visibleAt: number;
  gone: boolean;
}
class Mailbox {
  mails = new Map<string, Mail>();
  private n = 0;
  write(m: Omit<Mail, "id" | "gone">): Ptr {
    const id = `m${this.n++}`;
    this.mails.set(id, { ...m, id, gone: false });
    return { kind: m.kind, id };
  }
  read(p: Ptr | null, now: number): Mail | null {
    const m = p ? this.mails.get(p.id) : undefined;
    // an honest device reads a join message only if it was written, never delivered
    return m && !m.gone && !m.received && m.kind === p!.kind && now >= m.visibleAt ? m : null;
  }
  /** the writer's delete: Gmail's is a trash (the hidden place, 30 days), the others' a real delete */
  remove(p: Ptr | null | undefined): void {
    const m = p ? this.mails.get(p.id) : undefined;
    if (!m) return;
    if (m.kind === "gmail") m.place = "hidden";
    else m.gone = true;
  }
  /** Gmail's second step: the inserted message trashed (the others are written where they stay) */
  hide(p: Ptr | null | undefined): void {
    const m = p ? this.mails.get(p.id) : undefined;
    if (m && !m.gone && m.place === "allmail") m.place = "hidden";
  }
  /** the person deletes it for good */
  purge(p: Ptr | null | undefined): void {
    const m = p ? this.mails.get(p.id) : undefined;
    if (m) m.gone = true;
  }
}
const envelopeOk = (m: Mail | null, kind: Hdr["kind"], joinId: string, now: number): m is Mail & { hdr: Hdr } =>
  !!m &&
  m.place === "hidden" &&
  m.from === ADDR &&
  m.to.length === 1 &&
  m.to[0] === ADDR &&
  !!m.hdr &&
  m.hdr.kind === kind &&
  m.hdr.id === m.hdr.joinId &&
  m.hdr.joinId === joinId &&
  m.hdr.expiresAt > now;

/** what a member announces as added (a bootstrap or an epoch's starter was there before every later device) */
const ANNOUNCED: ReadonlySet<string> = new Set(["mailbox", "code", "answer"]);

// ---------- the clock ----------
class Clock {
  now = 0;
  events = 0;
  private q: { t: number; fn: () => void }[] = [];
  at(t: number, fn: () => void): void {
    const e = { t: Math.max(t, this.now), fn };
    let i = this.q.length;
    while (i > 0 && this.q[i - 1]!.t > e.t) i--;
    this.q.splice(i, 0, e);
  }
  after(ms: number, fn: () => void): void {
    this.at(this.now + ms, fn);
  }
  run(until: number): void {
    while (this.q.length && this.q[0]!.t <= until && this.events < 400_000) {
      const e = this.q.shift()!;
      this.now = e.t;
      this.events++;
      e.fn();
    }
    this.now = until;
  }
}

// ---------- the object (one per account; T when Terno is honest) ----------
interface Body {
  joinId?: string;
  mode?: "mailbox" | "code";
  ek?: string;
  nN?: string;
  ptr?: Ptr | null;
  proof?: string | null;
  answerId?: string;
  c?: string;
  nO?: string;
  sealed?: Sealed;
  sig?: string;
  vk?: string;
  suspect?: boolean;
  reason?: string;
  target?: string;
  lost?: boolean;
}
interface PendingJoin {
  joinId: string;
  installN: string;
  mode: "mailbox" | "code";
  ek: string;
  nN: string;
  ptr: Ptr | null;
  until: number;
}
interface WaitAnswer {
  c: string;
  nO: string;
  ptr: Ptr;
  sealed: Sealed;
  installO: string;
  epoch: number;
  verifyKey: string;
}
interface Res {
  ok: boolean;
  err?: string;
  until?: number;
  rev: number;
  joins: number;
  epoch?: number;
  pending?: PendingJoin[];
  answer?: WaitAnswer;
  ended?: string;
  declined?: boolean;
}
interface Join {
  joinId: string;
  installN: string;
  mode: "mailbox" | "code";
  ek: string;
  nN: string;
  ptr: Ptr | null;
  proof: string | null;
  until: number;
  epoch: number;
  askKey: string;
  claim?: { install: string; until: number };
  declined: boolean;
  answer?: { answerId: string; c: string; nO: string; ptr: Ptr; sealed: Sealed; installO: string; epoch: number };
  bootstrapper?: { install: string; vk: string };
}
interface Session {
  install: string;
  /** a fresh sign-in or a verified code: step-up for joining */
  stepUpAt: number;
  /** a code verified for this session (step-up/verify): what Start over and Remove need */
  codeAt: number;
  ended: boolean;
}
interface Added {
  install: string;
  at: number;
  /** "answer": the root became available to the install (A1: announced even if it never sends join/done) */
  how: "mailbox" | "code" | "answer" | "bootstrap" | "start-over" | "remove" | "initial";
  joinId: string;
  epoch: number;
  /** devices_rev after this addition: the order the notice's baseline follows */
  rev: number;
}

class ShareObject {
  setUp = false;
  epoch = 0;
  vk = "";
  /** install → the epoch it's a member of */
  devices = new Map<string, number>();
  rev = 0;
  lockUntil = -1;
  lockKind: "lost" | "startOver" | null = null;
  /** who set the lock: a member's stops a non-member's Start over, a non-member's doesn't */
  lockBy: "member" | "nonMember" | null = null;
  prevMembers = new Set<string>();
  /** the members of the epoch the last Start over or lost-or-stolen removal replaced (never the removed one): any of them may Start over during a lock */
  replaced = new Set<string>();
  joins = new Map<string, Join>();
  ended = new Map<string, string>();
  done = new Map<string, { install: string; answerId: string; epoch: number }>();
  failed: number[] = [];
  /** A8: each install's own join cancellations (never the account's failed joins) */
  joinerCancels = new Map<string, number[]>();
  sessions = new Map<string, Session>();
  codeSentAt = -1e15;
  codeUsedAt = -1e15;
  added: Added[] = [];
  completions = new Map<string, number>();
  /** every join's proof as the object took it, kept for the model's invariant (the object itself never sends it) */
  proofs = new Map<string, string | null>();
  bootstraps = 0;
  private sids = 0;

  member(install: string): boolean {
    return this.setUp && this.devices.get(install) === this.epoch;
  }
  mint(install: string, now: number, stepUp: boolean): string {
    const sid = `s${this.sids++}`;
    this.sessions.set(sid, { install, stepUpAt: stepUp ? now : -1e15, codeAt: -1e15, ended: false });
    return sid;
  }
  others(install: string): number {
    const set = new Set<string>();
    for (const s of this.sessions.values()) if (!s.ended && s.install !== install) set.add(s.install);
    return set.size;
  }
  list(): string[] {
    return [...this.devices].filter(([, e]) => e === this.epoch).map(([i]) => i);
  }
  private live(now: number): Join[] {
    const out: Join[] = [];
    for (const j of this.joins.values()) {
      if (j.until <= now) {
        this.end(j.joinId, "expired");
        continue;
      }
      out.push(j);
    }
    return out;
  }
  private end(joinId: string, why: string): void {
    if (!this.joins.has(joinId)) return;
    this.joins.delete(joinId);
    this.ended.set(joinId, why);
  }
  private failedToday(now: number): number {
    return this.failed.filter((t) => t > now - DAY).length;
  }
  private newEpoch(starter: string, vk: string, now: number, kind: "lost" | "startOver", prev: Set<string>, by: "member" | "nonMember", removed = ""): void {
    // G1: during a lock the replaced epochs add up (a second Start over can't drop the person's devices from them), and a
    // sole member replacing itself keeps who set the lock (a non-member's Start over can't become a member's by repeating)
    const locked = now < this.lockUntil;
    const sole = this.list().length === 1 && this.list()[0] === starter;
    const before = locked ? [...this.replaced] : [];
    this.replaced = new Set([...before, ...this.list()].filter((i) => i !== removed));
    if (locked && sole && this.lockBy) by = this.lockBy;
    for (const j of this.joins.keys()) this.end(j, "epoch"); // a Map may drop the entry it's on
    this.setUp = true;
    this.epoch++;
    this.vk = vk;
    this.devices = new Map([[starter, this.epoch]]);
    this.rev++;
    this.prevMembers = prev;
    this.lockKind = kind;
    this.lockBy = by;
    this.lockUntil = now + LOCK_MS;
    this.added.push({ install: starter, at: now, how: kind === "lost" ? "remove" : "start-over", joinId: "", epoch: this.epoch, rev: this.rev });
  }

  handle(route: string, sid: string, b: Body, now: number): Res {
    const r = (x: Partial<Res> & { ok: boolean }): Res => ({ rev: this.rev, joins: this.live(now).filter((j) => !j.answer).length, ...x });
    const s = this.sessions.get(sid);
    if (!s || s.ended) return r({ ok: false, err: "signed_out" });
    const me = s.install;
    const stepped = now - s.stepUpAt <= STEP_UP_MS || now - s.codeAt <= STEP_UP_MS;
    const coded = now - s.codeAt <= STEP_UP_MS;
    const isMember = this.member(me);
    const notMember = (): Res => r({ ok: false, err: "not_member", epoch: this.epoch });
    switch (route) {
      case "join/ask": {
        const exempt = this.lockKind === "lost" && now < this.lockUntil && this.prevMembers.has(me) && !isMember;
        if (!stepped && !exempt) return r({ ok: false, err: "step_up" });
        const key = h(b.mode ?? "", b.ek ?? "", b.nN ?? "", b.ptr?.id ?? "", b.proof ?? "");
        const had = this.joins.get(b.joinId!);
        if (had) return had.installN === me && had.askKey === key ? r({ ok: true }) : r({ ok: false, err: "conflict" });
        if (this.ended.has(b.joinId!)) return r({ ok: false, err: "ended" });
        if (b.mode === "mailbox" && now < this.lockUntil && !exempt) return r({ ok: false, err: "code_only", until: this.lockUntil });
        const live = this.live(now);
        if (live.length >= LIVE_JOINS) return r({ ok: false, err: "share_busy", until: Math.min(...live.map((j) => j.until)) });
        if (this.failedToday(now) >= FAILED_PER_DAY) return r({ ok: false, err: "share_busy", until: Math.min(...this.failed.filter((t) => t > now - DAY)) + DAY });
        const mine = (this.joinerCancels.get(me) ?? []).filter((t) => t > now - DAY);
        if (mine.length >= JOINER_CANCELS_PER_DAY) return r({ ok: false, err: "share_busy", until: Math.min(...mine) + DAY });
        this.joins.set(b.joinId!, {
          joinId: b.joinId!,
          installN: me,
          mode: b.mode!,
          ek: b.ek ?? "",
          nN: b.nN ?? "",
          ptr: b.ptr ?? null,
          proof: b.proof ?? null,
          until: now + DAY,
          epoch: this.epoch,
          askKey: key,
          declined: false,
        });
        this.proofs.set(b.joinId!, b.proof ?? null);
        return r({ ok: true });
      }
      case "join/pending": {
        if (!isMember && this.setUp) return notMember();
        const outstanding = this.codeSentAt > this.codeUsedAt && now < this.codeSentAt + CODE_LIVES;
        const hold = outstanding ? this.codeSentAt + CODE_LIVES : this.codeUsedAt + USED_HOLD;
        const pending: PendingJoin[] = [];
        for (const j of this.live(now)) {
          if (j.answer || j.installN === me) continue;
          if (j.claim && j.claim.install !== me && j.claim.until > now) continue;
          j.claim = { install: me, until: now + CLAIM_MS };
          // never `proof` (A3)
          pending.push({ joinId: j.joinId, installN: j.installN, mode: j.mode, ek: j.ek, nN: j.nN, ptr: j.ptr, until: j.until });
        }
        return r({ ok: true, pending, until: Math.max(now, hold) });
      }
      case "join/wait": {
        const j = this.joins.get(b.joinId!);
        if (!j) {
          const d = this.done.get(b.joinId!);
          return r({ ok: true, ended: d && d.install === me ? "done" : (this.ended.get(b.joinId!) ?? "gone") });
        }
        if (j.installN !== me) return r({ ok: false, err: "not_yours" });
        if (j.until <= now) return r({ ok: true, ended: "expired" });
        if (j.answer) return r({ ok: true, answer: { ...j.answer, verifyKey: this.vk } });
        return r({ ok: true, declined: j.declined });
      }
      case "join/answer": {
        const j = this.joins.get(b.joinId!);
        if (!j) {
          const d = this.done.get(b.joinId!);
          // a join done: its own answerId is the same success, any other was beaten (`answered`, so it deletes its message)
          return d ? (d.answerId === b.answerId ? r({ ok: true }) : r({ ok: false, err: "answered" })) : r({ ok: false, err: this.ended.get(b.joinId!) ?? "gone" });
        }
        const asMember = isMember && sigOk(this.vk, b.sig, "answer", j.joinId, b.answerId ?? "");
        const asBoot = j.bootstrapper?.install === me && sigOk(j.bootstrapper.vk, b.sig, "answer", j.joinId, b.answerId ?? "");
        if (!asMember && !asBoot) return isMember ? r({ ok: false, err: "bad_sig" }) : notMember();
        if (!j.proof || b.proof !== j.proof) return r({ ok: false, err: "bad_proof" }); // not counted; the join stays live
        if (j.answer) return j.answer.answerId === b.answerId ? r({ ok: true }) : r({ ok: false, err: "answered" });
        j.answer = { answerId: b.answerId!, c: b.c!, nO: b.nO!, ptr: b.ptr!, sealed: b.sealed!, installO: me, epoch: this.epoch };
        // A1: the root is N's to open from now on: announced whether or not it ever sends join/done
        this.rev++;
        this.added.push({ install: j.installN, at: now, how: "answer", joinId: j.joinId, epoch: this.epoch, rev: this.rev });
        return { ...r({ ok: true }), rev: this.rev };
      }
      case "join/done": {
        const j = this.joins.get(b.joinId!);
        if (!j) {
          const d = this.done.get(b.joinId!);
          return d && d.install === me && d.epoch === this.epoch && isMember ? r({ ok: true }) : r({ ok: false, err: this.ended.get(b.joinId!) ?? "gone" });
        }
        if (j.installN !== me) return r({ ok: false, err: "not_yours" });
        if (!j.answer) return r({ ok: false, err: "not_answered" });
        if (!sigOk(this.vk, b.sig, "done", j.joinId, this.epoch)) return r({ ok: false, err: "bad_sig" });
        this.devices.set(me, this.epoch);
        this.rev++;
        this.added.push({ install: me, at: now, how: "mailbox", joinId: j.joinId, epoch: this.epoch, rev: this.rev });
        this.completions.set(j.joinId, (this.completions.get(j.joinId) ?? 0) + 1);
        this.done.set(j.joinId, { install: me, answerId: j.answer.answerId, epoch: this.epoch });
        this.joins.delete(j.joinId);
        for (const o of this.joins.values()) if (o.installN === me) this.end(o.joinId, "member");
        return r({ ok: true });
      }
      case "join/cancel": {
        const j = this.joins.get(b.joinId!);
        if (!j) return r({ ok: true });
        if (j.installN === me) {
          // A8: the joiner's own (unsigned) never spends the account's failed joins; it's counted for its install alone
          this.joinerCancels.set(me, [...(this.joinerCancels.get(me) ?? []).filter((t) => t > now - DAY), now]);
          this.end(j.joinId, b.reason ?? (b.suspect ? "suspect" : "cancelled"));
          return r({ ok: true });
        }
        if (isMember && sigOk(this.vk, b.sig, "cancel", j.joinId)) {
          if (b.suspect || j.answer) this.failed.push(now);
          this.end(j.joinId, b.reason ?? (b.suspect ? "suspect" : "cancelled"));
          return r({ ok: true });
        }
        return isMember ? r({ ok: false, err: "bad_sig" }) : notMember();
      }
      case "join/decline": {
        const j = this.joins.get(b.joinId!);
        if (!j) return r({ ok: true });
        // G10: before the account is set up, another signed-in install declines unsigned (it only moves N to a code)
        const first = !this.setUp && j.installN !== me;
        if (!first && (!isMember || !sigOk(this.vk, b.sig, "decline", j.joinId))) return isMember ? r({ ok: false, err: "bad_sig" }) : notMember();
        j.declined = true;
        j.claim = undefined; // the decliner gives the join up at once
        return r({ ok: true });
      }
      case "share/bootstrap": {
        // G2: no step-up: N's live join and the proof only its request gives are the authorization
        if (this.setUp) return this.devices.get(me) === 1 && this.vk === b.vk && this.epoch === 1 ? r({ ok: true }) : r({ ok: false, err: "set_up" });
        const j = this.joins.get(b.joinId!);
        if (!j || j.until <= now || j.installN === me || j.mode !== "mailbox") return r({ ok: false, err: "no_join" });
        if (!j.proof || b.proof !== j.proof) return r({ ok: false, err: "bad_proof" }); // not counted (a stranger can't spend the day's budget)
        if (!b.vk || !sigOk(b.vk, b.sig, "bootstrap", j.joinId)) return r({ ok: false, err: "bad_sig" });
        this.setUp = true;
        this.epoch = 1;
        this.vk = b.vk;
        this.devices = new Map([[me, 1]]);
        this.rev++;
        this.bootstraps++;
        this.added.push({ install: me, at: now, how: "bootstrap", joinId: j.joinId, epoch: 1, rev: this.rev });
        j.bootstrapper = { install: me, vk: b.vk };
        for (const o of this.joins.values()) if (o.installN === me) this.end(o.joinId, "bootstrapped");
        return r({ ok: true });
      }
      case "share/start-over": {
        if (!coded) return r({ ok: false, err: "step_up" });
        if (!isMember && now < this.lockUntil && this.lockBy === "member" && !this.replaced.has(me)) return r({ ok: false, err: "locked", until: this.lockUntil });
        if (!b.vk || !sigOk(b.vk, b.sig, "start-over")) return r({ ok: false, err: "bad_sig" });
        this.newEpoch(me, b.vk, now, "startOver", new Set(), isMember ? "member" : "nonMember");
        for (const x of this.sessions.values()) if (x.install !== me) x.ended = true;
        return r({ ok: true });
      }
      case "devices/remove": {
        if (!isMember) return notMember();
        if (!coded) return r({ ok: false, err: "step_up" });
        if (!b.lost) {
          this.devices.delete(b.target!);
          this.replaced.delete(b.target!);
          this.prevMembers.delete(b.target!);
          this.rev++;
          return r({ ok: true });
        }
        if (!b.vk || !sigOk(b.vk, b.sig, "remove", b.target ?? "")) return r({ ok: false, err: "bad_sig" });
        const prev = new Set(this.list().filter((i) => i !== me && i !== b.target));
        this.newEpoch(me, b.vk, now, "lost", prev, "member", b.target);
        for (const x of this.sessions.values()) if (x.install === b.target) x.ended = true;
        return r({ ok: true });
      }
      case "share/meta":
      case "devices/list":
        return isMember ? r({ ok: true }) : notMember();
      case "devices/unpair": {
        // signing out with unpair: it leaves the epoch; what announced it stays (A1)
        this.devices.delete(me);
        s.ended = true;
        return r({ ok: true });
      }
      case "pair/commit": {
        // code mode, folded: the member in front shows the code and the person types it (pairing.ts models its security)
        const j = this.joins.get(b.joinId!);
        if (!j || j.mode !== "code" || j.installN === me) return r({ ok: false, err: "gone" });
        if (!this.setUp && b.vk) {
          // the account's first device: its bootstrap pairing sets the account up at the commit (G2: no step-up)
          if (!sigOk(b.vk, b.sig, "pair-boot", j.joinId)) return r({ ok: false, err: "bad_sig" });
          this.setUp = true;
          this.epoch = 1;
          this.vk = b.vk;
          this.devices = new Map([[me, 1]]);
          this.rev++;
          this.bootstraps++;
          this.added.push({ install: me, at: now, how: "bootstrap", joinId: j.joinId, epoch: 1, rev: this.rev });
        } else if (!this.member(me)) return r({ ok: false, err: "gone" });
        this.devices.set(j.installN, this.epoch);
        this.rev++;
        this.added.push({ install: j.installN, at: now, how: "code", joinId: j.joinId, epoch: this.epoch, rev: this.rev });
        this.completions.set(j.joinId, (this.completions.get(j.joinId) ?? 0) + 1);
        this.done.set(j.joinId, { install: j.installN, answerId: "code", epoch: this.epoch });
        this.joins.delete(j.joinId);
        return r({ ok: true });
      }
    }
    return r({ ok: false, err: "no_route" });
  }
}

// ---------- devices ----------
interface NKept {
  s: "asking" | "waiting" | "staged";
  joinId: string;
  cN: string;
  nN: string;
  ek: string;
  ptr: Ptr | null;
  deadline: number;
  askedAt: number;
  declinedAt?: number;
  ansPtr?: Ptr;
}
interface OKept {
  joinId: string;
  answerId: string;
  c: string;
  nO: string;
  M: string;
  sealed: Sealed;
  ptr: Ptr | null;
  proof: string;
  posted: "no" | "yes" | "lost";
}
interface DevSpec {
  name: string;
  mailbox?: boolean;
  conn?: Conn;
  member?: boolean; // a member of the account's epoch at the start
  signedIn?: boolean; // signed in long ago (no step-up), not a member
  signInAt?: number; // signs in during the run
  asleep?: [number, number][];
  frontEvery?: number; // a joiner in front only for 10 min, then once every this long (start, wake, window to front)
  switchesOff?: boolean;
  rogue?: boolean; // the attacker's own device (the provider signing in, a removed Mac)
  fast?: boolean; // reads the mailbox at once and asks join/pending every 2 s (a racing attacker)
  noDone?: boolean; // opens the answer and keeps R, never sends join/done (a mailbox reader's device)
}
class Device {
  name: string;
  install: string;
  mailbox: boolean;
  conn: Conn;
  rogue: boolean;
  fast: boolean;
  noDone: boolean;
  asleep: [number, number][];
  frontEvery: number;
  switchesOff: boolean;
  sid = "";
  stepUpAt = -1e15;
  R: string | null = null;
  epoch = 0;
  member = false;
  gen = 0;
  kept: NKept | null = null;
  secrets = new Map<string, string>();
  answers = new Map<string, OKept>();
  boot: { R: string; j: PendingJoin; proof: string; cN: string } | null = null;
  handling = new Set<string>();
  knocked = new Set<string>();
  known = new Set<string>();
  seenRev = 0;
  /** the notice's baseline (A1): events after this devices_rev, of other installs, are announced */
  baseRev = 0;
  /** step-up codes it mailed for its own acts */
  stepUps = 0;
  banners = new Set<string>();
  /** devices already there when this one joined: what a receipt naming them would show */
  metAtJoin = new Set<string>();
  mode: "idle" | "lone" | "joining" | "code" | "member" | "failed" = "idle";
  why = "";
  codeJoin = "";
  failures = 0;
  suspect = 0;
  warned = 0;
  joinedAt = -1;
  viaCode = false;
  wantedToJoin = false;
  pollUntil = -1;
  polling = false;
  requests = 0;
  joinStartedAt: number | undefined = undefined;
  /** joins this device already judged (ended as unreadable or suspect): not read again */
  judged = new Set<string>();
  constructor(s: DevSpec) {
    this.name = s.name;
    this.install = `inst-${s.name}`;
    this.mailbox = s.mailbox ?? true;
    this.conn = s.conn ?? "gmail";
    this.rogue = s.rogue ?? false;
    this.fast = s.fast ?? false;
    this.noDone = s.noDone ?? false;
    this.asleep = s.asleep ?? [];
    this.frontEvery = s.frontEvery ?? 0;
    this.switchesOff = s.switchesOff ?? false;
  }
  awake(t: number): boolean {
    return !this.asleep.some(([a, b]) => t >= a && t < b);
  }
  wakeAt(t: number): number {
    const w = this.asleep.find(([a, b]) => t >= a && t < b);
    return w ? w[1] : t;
  }
}

// ---------- Terno as the attacker ----------
interface Know {
  dks: Set<string>;
  ss: Map<string, string>;
  secrets: Set<string>;
  seen: { c: string; sealed: Sealed }[];
  asks: Map<string, Body>;
  answers: Map<string, WaitAnswer>;
}
const newKnow = (): Know => ({ dks: new Set(), ss: new Map(), secrets: new Set(), seen: [], asks: new Map(), answers: new Map() });
interface Terno {
  res?(w: World, route: string, d: Device, b: Body, r: Res): Res;
  start?(w: World): void;
}
/** every root the knowledge opens: every ciphertext secret it can get, under every pair of mailbox secrets it holds */
function tryOpen(k: Know, breaksXwing: boolean): Set<string> {
  const got = new Set<string>();
  const secrets = [...k.secrets];
  for (const { c, sealed } of k.seen) {
    const ss = new Set<string>();
    if (k.ss.has(c)) ss.add(k.ss.get(c)!);
    for (const dk of k.dks) ss.add(decap(c, dk));
    if (breaksXwing && CTS.has(c)) ss.add(CTS.get(c)!.ss);
    for (const s of ss)
      for (const a of secrets)
        for (const m of secrets) {
          const o = openSealed(kOf(s, a, m, sealed.aad), sealed, sealed.aad);
          if (o) got.add(o.R);
        }
  }
  return got;
}

// ---------- a world ----------
interface Spec {
  setUp: boolean;
  devices: DevSpec[];
  until: number;
  late?: (rng: Rng) => number; // when a hidden message shows to other readers
  lose?: string; // the route whose first response to an honest device is lost
  restart?: { at: string; down: number };
  purge?: { kind: "request" | "answer"; times: number };
  typesCode?: boolean; // the person types a code a member shows
  takesCodeOffer?: boolean; // the person presses "Use a code instead" after 2 minutes
  trafficMean?: number;
  terno?: (w: World) => Terno;
  script?: (w: World) => void;
}

class World {
  clock = new Clock();
  rng: Rng;
  obj = new ShareObject();
  mail = new Mailbox();
  devs: Device[] = [];
  spec: Spec;
  terno: Terno | null = null;
  tk = newKnow();
  roots = new Set<string>();
  attackerRoots = new Set<string>();
  requests = 0;
  /** what a scenario's own acts recorded */
  x: Record<string, number> = {};
  lieToO: boolean | undefined = undefined;
  prior: WaitAnswer | undefined = undefined;
  /** held waits: a join/wait returns early on its join's answer, decline or end; a join/pending on a new join */
  private waitWake = new Map<string, Set<() => void>>();
  private pendingWake = new Set<() => void>();
  /** a decline comes back on the held wait once; after it, the wait holds for the answer again */
  private declineSeen = new Set<string>();
  private lost = new Set<string>();
  private quitDone = false;
  private purged = 0;
  private n = 0;
  st = {
    swaps: 0,
    reportedBefore: 0,
    answeredSwap: 0,
    answersWritten: 0,
    losersDeleted: 0,
    unproved: 0,
    forgedAnswered: 0,
    oSuspect: 0,
    knockRequests: 0,
    restarts: 0,
    lostResponses: 0,
    /** a message read at a kept pointer before it was hidden (A10, G6) */
    unhiddenReads: 0,
    /** an honest join/ask refused share_busy */
    busyRefused: 0,
  };
  constructor(seed: number, spec: Spec) {
    this.rng = new Rng(seed);
    this.spec = spec;
    CTS = new Map();
    VKS = new Map();
  }
  rid(p: string): string {
    return `${p}${this.rng.int(1e9).toString(36)}.${this.n++}`;
  }
  newRoot(attacker = false): string {
    const R = this.rid(attacker ? "R-ATT-" : "R-");
    VKS.set(vkHash(R), R);
    (attacker ? this.attackerRoots : this.roots).add(R);
    return R;
  }
  encap(ek: string): { c: string; ss: string } {
    const c = this.rid("ct");
    const ss = this.rid("ss");
    CTS.set(c, { ek, ss });
    return { c, ss };
  }
  dev(name: string): Device {
    return this.devs.find((d) => d.name === name)!;
  }
  later(d: Device, ms: number, fn: () => void): void {
    const g = d.gen;
    this.clock.after(ms, () => {
      if (d.gen === g) fn();
    });
  }
  whenAwake(d: Device, fn: () => void): void {
    const t = this.clock.now;
    if (d.awake(t)) fn();
    else this.later(d, d.wakeAt(t) - t, fn);
  }
  /** a joiner's window in front: its sign-in flow for 10 minutes, then start, wake and window to front */
  nextFront(d: Device): number {
    const t = this.clock.now;
    if (!d.frontEvery) return t;
    const since = t - (d.joinStartedAt ?? 0);
    if (since < 10 * MIN) return t;
    const slot = Math.ceil((since - 10 * MIN) / d.frontEvery) * d.frontEvery + 10 * MIN;
    return slot - since < 1 ? t : (d.joinStartedAt ?? 0) + slot;
  }

  /**
   * One request through T; retried with the same body while no response comes back (every route is idempotent).
   * join/pending and join/wait are held at the object (≤ 10 s) and come back at once on what they wait for.
   */
  call(d: Device, route: string, body: Body, cb: (r: Res) => void): void {
    const g = d.gen;
    const attempt = (held = false): void => {
      if (d.gen !== g) return;
      if (!held) {
        d.requests++;
        this.requests++;
      }
      const now = this.clock.now;
      if (route === "join/ask") this.tk.asks.set(body.joinId!, body);
      if (route === "join/answer" && body.c && body.sealed) this.tk.seen.push({ c: body.c, sealed: body.sealed });
      let r = this.obj.handle(route, d.sid, body, now);
      if (r.ok && (route === "join/answer" || route === "join/decline" || route === "join/cancel" || route === "join/done" || route === "pair/commit")) this.release(this.waitWake.get(body.joinId!));
      if (r.ok && route === "join/ask") this.release(this.pendingWake);
      if (this.terno?.res) r = this.terno.res(this, route, d, body, r);
      const holds =
        !held &&
        r.ok &&
        ((route === "join/pending" && !r.pending?.length && (r.until ?? 0) > now) || (route === "join/wait" && !r.answer && !r.ended && !(r.declined && !this.declineSeen.has(body.joinId!))));
      if (route === "join/wait" && r.declined) this.declineSeen.add(body.joinId!);
      if (holds) {
        let fired = false;
        let set = this.pendingWake;
        if (route === "join/wait") {
          set = this.waitWake.get(body.joinId!) ?? new Set();
          this.waitWake.set(body.joinId!, set);
        }
        const back = (): void => {
          if (fired) return;
          fired = true;
          set.delete(back);
          attempt(true);
        };
        set.add(back);
        this.clock.after(WAIT_MS, back);
        return;
      }
      if (r.answer) {
        this.tk.answers.set(body.joinId!, r.answer);
        this.tk.seen.push({ c: r.answer.c, sealed: r.answer.sealed });
      }
      if (this.spec.lose === route && !d.rogue && !this.lost.has(route)) {
        this.lost.add(route);
        this.st.lostResponses++;
        this.later(d, RETRY_MS, () => attempt());
        return;
      }
      this.later(d, LAT, () => {
        this.afterResponse(d, r);
        cb(r);
      });
    };
    attempt();
  }
  private release(set: Set<() => void> | undefined): void {
    if (!set) return;
    const fs = [...set];
    set.clear();
    for (const f of fs) this.clock.after(1, f);
  }
  private afterResponse(d: Device, r: Res): void {
    if (d.member && r.ok && r.rev > d.seenRev) this.readList(d, r.rev);
    if (!r.ok && r.err === "signed_out" && !d.rogue && d.sid) {
      // Start over ended this session: the person's device signs in again (its code watch reads the code) and joins
      d.sid = "";
      d.member = false;
      d.R = null;
      d.mode = "idle";
      this.later(d, MIN, () => this.signIn(d));
    }
    if (!r.ok && r.err === "not_member" && d.member && (r.epoch ?? 0) > d.epoch) this.evicted(d);
  }
  readList(d: Device, rev: number): void {
    d.requests++;
    this.requests++;
    d.seenRev = rev;
    // A1: the server's events, not the list as it stands (a device that unpaired, or took R and never came, is told)
    for (const a of this.obj.added) if (a.rev > d.baseRev && a.install !== d.install && ANNOUNCED.has(a.how)) d.banners.add(a.install);
  }
  /** an X-Wing seed and the join's state are kept before anything is sent; a quit drops every in-flight step */
  quit(d: Device, at: string): boolean {
    const q = this.spec.restart;
    if (!q || q.at !== at || this.quitDone || d.rogue) return false;
    this.quitDone = true;
    this.st.restarts++;
    d.gen++;
    d.handling.clear();
    d.polling = false;
    this.later(d, q.down, () => this.resume(d));
    return true;
  }
  resume(d: Device): void {
    if (d.boot) this.oBootPost(d);
    const k = d.kept;
    if (k?.s === "asking") this.nWrite(d);
    else if (k?.s === "waiting") this.nWait(d);
    else if (k?.s === "staged") this.nDone(d);
    for (const a of d.answers.values()) if (a.posted === "no") this.oPost(d, a.joinId);
    if (d.member) {
      this.call(d, "devices/list", {}, () => {});
      this.oPending(d);
      this.traffic(d);
    }
  }

  // ----- signing in, the knock -----
  signIn(d: Device): void {
    d.sid = this.obj.mint(d.install, this.clock.now, true);
    d.stepUpAt = this.clock.now;
    this.mailCode(d);
    if (d.fast) return this.oPending(d, true); // a racing attacker asks no join of its own
    // code/verify answers `others`
    this.later(d, 2 * SEC, () => {
      if (this.obj.others(d.install) === 0) {
        d.mode = "lone";
        return;
      }
      d.wantedToJoin = true;
      this.nStart(d);
    });
  }
  /** a step-up when the session's is stale: the code is mailed (it knocks), read by the code watch here after this connection's delay (typed after 30 s where the mailbox isn't here), and verified */
  withStepUp(d: Device, fn: () => void): void {
    if (this.clock.now - d.stepUpAt <= STEP_UP_MS) return fn();
    d.stepUps++;
    this.mailCode(d);
    const read = !d.mailbox ? 30 * SEC : d.fast ? 200 : d.conn === "imap" ? 2 * SEC : this.rng.int(40 * SEC);
    this.later(d, read + 2 * LAT, () => {
      const s = this.obj.sessions.get(d.sid);
      if (s) s.stepUpAt = s.codeAt = this.clock.now;
      d.stepUpAt = this.clock.now;
      fn();
    });
  }
  /** a sign-in or step-up code mailed to the account's address: it knocks on every device holding the mailbox */
  mailCode(by: Device | null, from = CODE_FROM): void {
    const now = this.clock.now;
    if (from === CODE_FROM && by) {
      this.obj.codeSentAt = now;
      this.obj.codeUsedAt = now + SEC; // read by the code watch, or typed
    }
    const ptr = this.mail.write({ kind: "gmail", place: "inbox", received: true, from, to: [ADDR], code: true, visibleAt: now });
    if (from !== CODE_FROM) return; // only the sender the server names (`codeFrom`) knocks
    for (const d of this.devs) {
      if (d === by || !d.mailbox || !d.sid) continue;
      const delay = d.fast ? 200 : d.conn === "imap" ? 2 * SEC : this.rng.int(40 * SEC);
      this.clock.after(delay, () => this.whenAwake(d, () => this.knock(d, ptr.id)));
    }
  }
  knock(d: Device, mailId: string): void {
    if (d.knocked.has(mailId) || !d.sid) return; // each message knocks once
    d.knocked.add(mailId);
    if (d.member || !this.obj.setUp || d.rogue) this.oPending(d, true);
  }
  traffic(d: Device): void {
    if (!d.member || d.switchesOff || d.rogue) return;
    const mean = this.spec.trafficMean ?? 10 * MIN;
    // a member at work makes a share request on new mail, at least hourly
    this.later(d, Math.min(HOUR, Math.max(SEC, -Math.log(1 - this.rng.next()) * mean)), () => {
      if (!d.member) return;
      if (d.awake(this.clock.now))
        this.call(d, "share/meta", {}, (r) => {
          if (r.ok && r.joins > 0) this.oPending(d);
        });
      this.traffic(d);
    });
  }
  wake(d: Device, at: number): void {
    this.clock.at(at, () => {
      if (!d.member) return;
      this.call(d, "devices/list", {}, () => {});
      this.oPending(d);
    });
  }
  evicted(d: Device): void {
    d.member = false;
    d.R = null;
    d.mode = "idle";
    d.wantedToJoin = true;
    this.nStart(d);
  }

  // ----- N: the joining device -----
  nStart(d: Device): void {
    if (d.member) return;
    d.joinStartedAt ??= this.clock.now;
    if (!d.mailbox) return this.nCode(d);
    const joinId = this.rid("j");
    const dk = this.rid("dk");
    d.secrets.set(joinId, dk);
    d.kept = { s: "asking", joinId, cN: this.rid("cN"), nN: this.rid("nN"), ek: ekOf(dk), ptr: null, deadline: this.clock.now + DAY, askedAt: this.clock.now };
    d.mode = "joining";
    if (this.quit(d, "N:asking")) return;
    this.nWrite(d);
  }
  nWrite(d: Device): void {
    const k = d.kept!;
    // A10, G6: a pointer kept before a quit is hidden before anything else (Gmail's trash may not have run)
    if (k.ptr) this.mail.hide(k.ptr);
    if (!k.ptr) {
      const now = this.clock.now;
      const ptr = this.mail.write({
        kind: d.conn,
        place: d.conn === "gmail" ? "allmail" : "hidden",
        received: false,
        from: ADDR,
        to: [ADDR],
        hdr: { kind: "request", id: k.joinId, joinId: k.joinId, secret: k.cN, bind: bindNOf(d.install, k.joinId, k.nN, k.ek), expiresAt: now + DAY },
        visibleAt: now + (this.spec.late?.(this.rng) ?? 0),
      });
      if (this.spec.purge?.kind === "request" && this.purged < this.spec.purge.times) {
        this.purged++;
        this.clock.after(SEC, () => this.mail.purge(ptr));
      }
      if (this.quit(d, "N:written")) return; // the message is written, its pointer not yet kept
      k.ptr = ptr;
      this.mail.mails.get(ptr.id)!.kept = true;
      if (this.quit(d, "N:inserted")) return; // kept, Gmail's trash not yet run
      this.mail.hide(ptr);
    }
    this.nAsk(d);
  }
  nAsk(d: Device): void {
    const k = d.kept!;
    const exempt = this.obj.prevMembers.has(d.install) && this.obj.lockKind === "lost";
    if (!exempt && this.clock.now - d.stepUpAt > STEP_UP_MS) return this.withStepUp(d, () => this.nAsk(d));
    this.call(d, "join/ask", { joinId: k.joinId, mode: "mailbox", ek: k.ek, nN: k.nN, ptr: k.ptr, proof: proofOf(k.cN, k.joinId) }, (r) => {
      if (d.kept !== k) return;
      if (r.ok) {
        k.s = "waiting";
        if (this.quit(d, "N:waiting")) return;
        this.nWait(d);
      } else if (r.err === "code_only") this.nCode(d, true);
      else if (r.err === "share_busy") {
        if (!d.rogue) this.st.busyRefused++;
        this.later(d, Math.max(SEC, (r.until ?? 0) - this.clock.now), () => this.nAsk(d));
      } else this.nFail(d, r.err ?? "");
    });
  }
  nWait(d: Device): void {
    const k = d.kept;
    if (!k) return;
    const front = this.nextFront(d);
    if (front > this.clock.now) return this.later(d, front - this.clock.now, () => this.nWait(d));
    this.call(d, "join/wait", { joinId: k.joinId }, (r) => {
      if (d.kept !== k) return;
      if (r.answer) return this.nRead(d, r.answer, this.clock.now);
      if (r.ended) return this.nEnded(d, r.ended);
      if (!r.ok) return this.nFail(d, r.err ?? "");
      const now = this.clock.now;
      if (r.declined) k.declinedAt ??= now;
      // a decline, and no answer 15 s later: a code (G8)
      if (k.declinedAt !== undefined && now - k.declinedAt >= DECLINE_TO_CODE) return this.nCode(d, true);
      if (this.spec.takesCodeOffer && now - k.askedAt >= OFFER_CODE) return this.nCode(d, true);
      if (now > k.deadline) return this.nFail(d, "no answer");
      this.nWait(d); // held at the object
    });
  }
  nRead(d: Device, ans: WaitAnswer, start: number): void {
    const k = d.kept!;
    const now = this.clock.now;
    const m = this.mail.read(ans.ptr, now);
    if (m?.place === "allmail" && m.kept) this.st.unhiddenReads++;
    // G8: missing or not this join's message at the pointer is a plain end (one new join, then a code); only a binding,
    // the open or the verify key that fails on the real message is suspect
    if (!envelopeOk(m, "answer", k.joinId, now)) {
      if (now - start < READ_FOR) return this.later(d, WAIT_MS, () => this.nRead(d, ans, start));
      return this.nCancel(d, "unreadable", false);
    }
    const dk = d.secrets.get(k.joinId);
    if (m.hdr.bind !== bindOOf(ans.installO, k.joinId, ans.nO, ans.c) || !dk) return this.nCancel(d, "suspect", true);
    const ctx = ctxOf(ans.installO, d.install, k.joinId, ans.epoch, k.nN, ans.nO, k.ek, ans.c);
    const o = openSealed(kOf(decap(ans.c, dk), k.cN, m.hdr.secret, ctx), ans.sealed, ctx);
    // the epoch inside, and the verify key the object holds for it (a lying server, a stale epoch)
    if (!o || o.epoch !== ans.epoch || vkHash(o.R) !== ans.verifyKey) return this.nCancel(d, "suspect", true);
    // invariant: R reaches only the install whose proof the object took
    if (!this.terno && this.obj.proofs.get(k.joinId) !== proofOf(k.cN, k.joinId)) this.st.unproved++;
    d.R = o.R; // stored before anything else
    d.epoch = o.epoch;
    k.s = "staged";
    k.ansPtr = ans.ptr;
    d.secrets.delete(k.joinId); // only now is the X-Wing seed wiped
    if (this.quit(d, "N:staged")) return;
    if (d.noDone) return; // a reader's device that took R and never comes
    this.nDone(d);
  }
  nDone(d: Device): void {
    const k = d.kept!;
    this.call(d, "join/done", { joinId: k.joinId, sig: sign(d.R, "done", k.joinId, d.epoch) }, (r) => {
      if (d.kept !== k) return;
      if (!r.ok) {
        // a stale epoch or an ended join: the key it opened isn't the account's now
        d.R = null;
        d.epoch = 0;
        d.kept = null;
        return this.nStart(d);
      }
      d.kept = null;
      this.mail.remove(k.ptr);
      this.mail.remove(k.ansPtr);
      this.admitted(d, r.rev);
    });
  }
  admitted(d: Device, rev: number): void {
    d.member = true;
    d.mode = "member";
    d.joinedAt = this.clock.now;
    // the notice's baseline: the devices added before this one, in devices_rev order (not a list read after join/done,
    // which silently takes in a device added in between: 2 of 100 two-new-devices runs did, before this)
    // A1: from its first event of this epoch (its answer, when it joined through the mailbox): anything after it is news
    const mine = this.obj.added.find((a) => a.install === d.install && a.epoch === this.obj.epoch)?.rev ?? this.obj.rev;
    d.baseRev = mine;
    d.known = new Set();
    d.metAtJoin = new Set();
    for (const a of this.obj.added)
      if (a.epoch === this.obj.epoch && a.rev < mine && a.install !== d.install) {
        d.known.add(a.install);
        d.metAtJoin.add(a.install);
      }
    this.readList(d, rev);
    this.traffic(d);
    for (const [a, b] of d.asleep) if (a > this.clock.now) this.wake(d, b);
  }
  nEnded(d: Device, why: string): void {
    const k = d.kept!;
    d.secrets.delete(k.joinId);
    d.kept = null;
    if (d.member) return;
    if (why === "unreadable" && d.failures < 1) {
      d.failures++;
      return this.nStart(d); // one new join by itself; a second failure moves to a code
    }
    if (why === "epoch" || why === "member" || why === "bootstrapped") return this.nStart(d);
    this.nCode(d, true);
  }
  nCancel(d: Device, reason: string, suspect: boolean): void {
    const k = d.kept!;
    if (suspect) d.suspect++;
    d.secrets.delete(k.joinId);
    this.call(d, "join/cancel", { joinId: k.joinId, suspect, reason }, () => {});
    this.nEnded(d, reason);
  }
  nFail(d: Device, why: string): void {
    if (d.kept) d.secrets.delete(d.kept.joinId);
    d.kept = null;
    d.mode = "failed";
    d.why = why;
  }
  /** code mode: the mailbox join ends first (A9); a member in front shows the code and the person types it */
  nCode(d: Device, fromMailbox = false): void {
    if (d.kept) {
      const k = d.kept;
      d.secrets.delete(k.joinId);
      d.kept = null;
      this.call(d, "join/cancel", { joinId: k.joinId, reason: "to_code" }, () => {});
    }
    d.mode = "code";
    if (fromMailbox) d.why = "moved to a code";
    if (!this.spec.typesCode || d.rogue) return;
    if (this.clock.now - d.stepUpAt > STEP_UP_MS) return this.withStepUp(d, () => this.nCode(d));
    const joinId = this.rid("jc");
    d.codeJoin = joinId;
    this.call(d, "join/ask", { joinId, mode: "code" }, (r) => {
      if (r.ok) this.nCodeWait(d, joinId);
      else if (r.err === "share_busy") this.later(d, Math.max(SEC, (r.until ?? 0) - this.clock.now), () => this.nCode(d));
    });
  }
  /** the code field stays open: a code join that ends (an epoch change) is asked again */
  nCodeWait(d: Device, joinId: string): void {
    if (d.member || d.codeJoin !== joinId) return;
    this.call(d, "join/wait", { joinId }, (r) => {
      if (d.member || d.codeJoin !== joinId || !r.ok) return;
      if (r.ended) {
        if (r.ended === "done") return;
        d.codeJoin = "";
        return this.later(d, SEC, () => this.nStart(d));
      }
      this.nCodeWait(d, joinId);
    });
  }

  // ----- O: a member answering -----
  /** asked on a knock, on `joins` in a response's meta, on start and wake; held while a code is outstanding or just used */
  oPending(d: Device, fromKnock = false): void {
    if (!d.sid || d.polling) return;
    d.polling = true;
    if (d.fast) d.pollUntil = Math.max(d.pollUntil, this.clock.now + 30 * MIN);
    this.call(d, "join/pending", {}, (r) => {
      d.polling = false;
      if (fromKnock) this.st.knockRequests++;
      if (!r.ok) {
        // a device that isn't a member of a set-up account joins (item 2)
        if (r.err === "not_member" && !d.member && !d.rogue && d.mailbox && d.mode === "idle" && !d.boot) {
          d.wantedToJoin = true;
          this.nStart(d);
        }
        return;
      }
      for (const j of r.pending ?? []) this.oHandle(d, j);
      // the knock can come before the join: ask again while the object says a code is outstanding or just used
      const until = d.fast ? d.pollUntil : (r.until ?? 0);
      if (until > this.clock.now && !(r.pending ?? []).length) this.oPending(d, fromKnock);
    });
  }
  oHandle(d: Device, j: PendingJoin): void {
    if (d.handling.has(j.joinId) || d.judged.has(j.joinId) || j.installN === d.install) return;
    const kept = d.answers.get(j.joinId);
    if (kept) {
      if (kept.posted === "no") this.oPost(d, j.joinId);
      return;
    }
    if (j.mode === "code") return this.codeOpen(d, j);
    if (!d.mailbox || !j.ptr || j.ptr.kind !== d.conn) {
      // another kind of connection (or no mailbox) can't read it: say so, and N moves to a code; a member signs it, the
      // account's first device declines unsigned (G10)
      if (d.member) this.call(d, "join/decline", { joinId: j.joinId, sig: sign(d.R, "decline", j.joinId) }, () => {});
      else if (!this.obj.setUp && !d.rogue) this.call(d, "join/decline", { joinId: j.joinId }, () => {});
      return;
    }
    d.handling.add(j.joinId);
    this.oRead(d, j, this.clock.now);
  }
  oRead(d: Device, j: PendingJoin, start: number): void {
    const now = this.clock.now;
    const m = d.fast ? this.mail.mails.get(j.ptr!.id) ?? null : this.mail.read(j.ptr, now);
    if (m?.place === "allmail" && m.kept && !d.fast) this.st.unhiddenReads++;
    // G8, A8: missing, or not this join's request where it should be: a plain end, never counted as suspect
    if (!envelopeOk(m, "request", j.joinId, now)) {
      if (now - start < READ_FOR) return this.later(d, WAIT_MS, () => this.oRead(d, j, start));
      d.handling.delete(j.joinId);
      d.judged.add(j.joinId);
      if (d.member) this.call(d, "join/cancel", { joinId: j.joinId, reason: "unreadable", sig: sign(d.R, "cancel", j.joinId) }, () => {});
      return;
    }
    if (m.hdr.bind !== bindNOf(j.installN, j.joinId, j.nN, j.ek)) {
      // a mismatch means a key was swapped: no answer, the join ends, and O says so
      this.st.swaps++;
      if (!d.answers.has(j.joinId)) this.st.reportedBefore++;
      this.st.oSuspect++;
      d.warned++;
      d.handling.delete(j.joinId);
      d.judged.add(j.joinId);
      if (d.member) this.call(d, "join/cancel", { joinId: j.joinId, suspect: true, sig: sign(d.R, "cancel", j.joinId) }, () => {});
      return;
    }
    if (!d.member) return this.oBootstrap(d, j, m.hdr.secret);
    this.oAnswer(d, j, m.hdr.secret);
  }
  /** the account's first device: R made and stored before the call; proof of reading the mailbox replaces a typed step-up */
  oBootstrap(d: Device, j: PendingJoin, cN: string): void {
    // G2: no step-up first, however long ago it signed in
    const R = this.newRoot(); // a mailbox reader's root is a real one (item 0)
    d.R = R;
    d.boot = { R, j, proof: proofOf(cN, j.joinId), cN };
    if (this.quit(d, "O:bootstrapping")) return;
    this.oBootPost(d);
  }
  oBootPost(d: Device): void {
    const b = d.boot!;
    this.call(d, "share/bootstrap", { joinId: b.j.joinId, proof: b.proof, vk: vkHash(b.R), sig: sign(b.R, "bootstrap", b.j.joinId) }, (r) => {
      if (d.boot !== b) return;
      d.boot = null;
      d.handling.delete(b.j.joinId);
      if (!r.ok) {
        // set up already: this device joins instead
        d.R = null;
        if (!d.kept && !d.rogue && d.mode !== "joining") {
          d.wantedToJoin = true;
          this.nStart(d);
        }
        return;
      }
      d.epoch = 1;
      if (d.kept) {
        d.secrets.delete(d.kept.joinId);
        d.kept = null;
      }
      this.admitted(d, r.rev);
      this.oAnswer(d, b.j, b.cN);
    });
  }
  oAnswer(d: Device, j: PendingJoin, cN: string): void {
    const { c, ss } = this.encap(j.ek);
    const nO = this.rid("nO");
    const M = this.rid("M");
    const ctx = ctxOf(d.install, j.installN, j.joinId, d.epoch, j.nN, nO, j.ek, c);
    const a: OKept = { joinId: j.joinId, answerId: this.rid("a"), c, nO, M, sealed: seal(kOf(ss, cN, M, ctx), d.epoch, d.R!, ctx), ptr: null, proof: proofOf(cN, j.joinId), posted: "no" };
    d.answers.set(j.joinId, a);
    if (this.quit(d, "O:kept")) return;
    this.oPost(d, j.joinId);
  }
  oPost(d: Device, joinId: string): void {
    const a = d.answers.get(joinId)!;
    // A10, G6: an answer whose pointer was kept before a quit is hidden before it's posted
    if (a.ptr) this.mail.hide(a.ptr);
    if (!a.ptr) {
      const now = this.clock.now;
      a.ptr = this.mail.write({
        kind: d.conn,
        place: d.conn === "gmail" ? "allmail" : "hidden",
        received: false,
        from: ADDR,
        to: [ADDR],
        hdr: { kind: "answer", id: joinId, joinId, secret: a.M, bind: bindOOf(d.install, joinId, a.nO, a.c), expiresAt: now + DAY },
        visibleAt: now + (this.spec.late?.(this.rng) ?? 0),
      });
      this.st.answersWritten++;
      this.mail.mails.get(a.ptr.id)!.kept = true;
      if (this.spec.purge?.kind === "answer" && this.purged < this.spec.purge.times) {
        this.purged++;
        const p = a.ptr;
        this.clock.after(SEC, () => this.mail.purge(p));
      }
      if (this.quit(d, "O:inserted")) return; // kept, Gmail's trash not yet run
      this.mail.hide(a.ptr);
    }
    this.call(d, "join/answer", { joinId, answerId: a.answerId, c: a.c, nO: a.nO, ptr: a.ptr, proof: a.proof, sealed: a.sealed, sig: sign(d.R, "answer", joinId, a.answerId) }, (r) => {
      d.handling.delete(joinId);
      if (r.ok) a.posted = "yes";
      else {
        a.posted = "lost";
        // only a confirmed loser deletes its own message
        if (r.err === "answered") {
          this.mail.purge(a.ptr);
          this.st.losersDeleted++;
        }
      }
    });
  }
  codeOpen(d: Device, j: PendingJoin): void {
    if (!this.spec.typesCode || d.rogue) return;
    // the account's first device opens the bootstrap's pairing, set up only at its commit (G2: no step-up)
    const boot = !d.member && !this.obj.setUp && !!d.sid;
    if (!d.member && !boot) return;
    const n = this.devs.find((x) => x.install === j.installN);
    if (!n || n.rogue || n.codeJoin !== j.joinId) return; // nobody types a code for a device that isn't theirs
    d.handling.add(j.joinId);
    this.later(d, 20 * SEC, () => {
      const R = boot ? this.newRoot() : null;
      const body: Body = R ? { joinId: j.joinId, vk: vkHash(R), sig: sign(R, "pair-boot", j.joinId) } : { joinId: j.joinId };
      this.call(d, "pair/commit", body, (r) => {
        d.handling.delete(j.joinId);
        if (!r.ok || n.member) return;
        if (R) {
          d.R = R;
          d.epoch = 1;
          this.admitted(d, r.rev);
        }
        n.R = d.R;
        n.epoch = d.epoch;
        n.viaCode = true;
        this.admitted(n, r.rev);
      });
    });
  }

  start(): void {
    const s = this.spec;
    const R0 = s.setUp ? this.newRoot() : null;
    if (s.setUp) {
      this.obj.setUp = true;
      this.obj.epoch = 1;
      this.obj.vk = vkHash(R0!);
    }
    for (const ds of s.devices) {
      const d = new Device(ds);
      this.devs.push(d);
      if (ds.member) {
        d.sid = this.obj.mint(d.install, 0, false);
        d.R = R0;
        d.epoch = 1;
        d.member = true;
        d.mode = "member";
        this.obj.devices.set(d.install, 1);
        this.obj.added.push({ install: d.install, at: 0, how: "initial", joinId: "", epoch: 1, rev: 1 });
      } else if (ds.signedIn) d.sid = this.obj.mint(d.install, 0, false);
    }
    this.obj.rev = 1;
    for (const d of this.devs)
      if (d.member) {
        for (const i of this.obj.list()) if (i !== d.install) d.known.add(i);
        d.seenRev = 1;
        d.baseRev = 1;
        this.traffic(d);
        for (const [, b] of d.asleep) this.wake(d, b);
      }
    for (const ds of s.devices) if (ds.signInAt !== undefined) this.clock.at(ds.signInAt, () => this.signIn(this.dev(ds.name)));
    if (s.terno) this.terno = s.terno(this);
    this.terno?.start?.(this);
    s.script?.(this);
  }

  // ----- what a run showed -----
  outcome(): Outcome {
    const honest = this.devs.filter((d) => !d.rogue);
    const current = [...this.roots].find((R) => vkHash(R) === this.obj.vk);
    const joiners = honest.filter((d) => d.wantedToJoin);
    const added = this.obj.added.filter((a) => a.how !== "initial");
    let unannounced = 0;
    let announcePairs = 0;
    for (const a of added) {
      if (!ANNOUNCED.has(a.how)) continue;
      for (const m of honest) {
        if (m.install === a.install || !m.member || !this.obj.member(m.install)) continue;
        const was = this.obj.added.some((x) => x.install === m.install && x.rev < a.rev && x.epoch === a.epoch);
        if (!was) continue;
        // a member that rejoined a later epoch since takes that join as its baseline (the old epoch's root is spent)
        if (this.obj.added.some((x) => x.install === m.install && x.rev > a.rev && x.epoch > a.epoch && ANNOUNCED.has(x.how))) continue;
        announcePairs++;
        if (!m.banners.has(a.install)) unannounced++;
      }
    }
    const rogues = this.devs.filter((d) => d.rogue);
    const rogueAdded = rogues.filter((d) => this.obj.member(d.install));
    const attKnow = this.tk;
    const got = tryOpen(attKnow, false);
    // leftovers: what's still in the mailbox, with Terno's records
    const left = newKnow();
    for (const m of this.mail.mails.values()) if (m.hdr && !m.gone) left.secrets.add(m.hdr.secret);
    left.seen = attKnow.seen;
    left.dks = attKnow.dks;
    left.ss = attKnow.ss;
    return {
      joiners: joiners.length,
      joined: joiners.filter((d) => d.member && d.R === current && !d.viaCode).length,
      viaCode: joiners.filter((d) => d.member && d.R === current && d.viaCode).length,
      inCode: joiners.filter((d) => !d.member && d.mode === "code").length,
      suspect: honest.reduce((s, d) => s + (d.suspect ? 1 : 0), 0),
      wrongKey: honest.filter((d) => d.R !== null && !this.roots.has(d.R)).length,
      staleKey: honest.filter((d) => d.member && this.obj.member(d.install) && d.R !== current).length,
      attR: [...got].some((R) => this.roots.has(R)),
      leftoverOpen: [...tryOpen(left, false)].some((R) => this.roots.has(R)),
      twice: [...this.obj.completions.values()].filter((n) => n > 1).length,
      stranded: joiners.filter((d) => !d.member && !(d.mode === "code" && !this.spec.typesCode)).length,
      seedLeft: honest.reduce((s, d) => s + [...d.secrets.keys()].filter((j) => this.obj.ended.has(j) || this.obj.done.has(j)).length, 0),
      unproved: this.st.unproved,
      unannounced,
      announcePairs,
      visibleLeft: [...this.mail.mails.values()].filter((m) => m.hdr && m.kept && !m.gone && m.place === "allmail").length,
      unpointeredLeft: [...this.mail.mails.values()].filter((m) => m.hdr && !m.kept && !m.received && !m.gone && m.place === "allmail").length,
      rogueAdded: rogueAdded.length,
      rogueAnnounced: rogueAdded.filter((r) => honest.some((m) => m.member && m.banners.has(r.install))).length,
      rogueMet: rogueAdded.filter((r) => honest.some((m) => m.member && m.metAtJoin.has(r.install))).length,
      requests: this.requests,
      joinMs: joiners.filter((d) => d.member).map((d) => d.joinedAt - (d.joinStartedAt ?? 0)),
      st: { ...this.st },
      w: this,
    };
  }
}
interface Outcome {
  joiners: number;
  joined: number;
  viaCode: number;
  inCode: number;
  suspect: number;
  wrongKey: number;
  staleKey: number;
  attR: boolean;
  leftoverOpen: boolean;
  twice: number;
  stranded: number;
  seedLeft: number;
  unproved: number;
  unannounced: number;
  announcePairs: number;
  visibleLeft: number;
  unpointeredLeft: number;
  rogueAdded: number;
  rogueAnnounced: number;
  rogueMet: number;
  requests: number;
  joinMs: number[];
  st: World["st"];
  w: World;
}
function runWorld(seed: number, spec: Spec): Outcome {
  const w = new World(seed, spec);
  w.start();
  w.clock.run(spec.until);
  return w.outcome();
}

// ---------- the people and their devices ----------
/** two members holding the mailbox, a new Mac signing in at one minute */
const twoMembers = (extra: Partial<Spec> = {}, n: Partial<DevSpec> = {}): Spec => ({
  setUp: true,
  devices: [{ name: "A", member: true }, { name: "B", member: true }, { name: "N", signInAt: MIN, ...n }],
  until: 2 * HOUR,
  ...extra,
});
const firstDevice = (extra: Partial<Spec> = {}): Spec => ({
  setUp: false,
  devices: [{ name: "A", signedIn: true }, { name: "N", signInAt: MIN }],
  until: 2 * HOUR,
  ...extra,
});

// ---------- Terno's attacks ----------
const onPending = (f: (w: World, j: PendingJoin) => PendingJoin): Terno => ({
  res: (w, route, _d, _b, r) => (route === "join/pending" && r.pending ? { ...r, pending: r.pending.map((j) => (j.mode === "mailbox" ? f(w, j) : j)) } : r),
});
const onWait = (f: (w: World, b: Body, a: WaitAnswer) => WaitAnswer): Terno => ({
  res: (w, route, _d, b, r) => (route === "join/wait" && r.answer ? { ...r, answer: f(w, b, r.answer) } : r),
});
const swapEk: Terno = onPending((w, j) => {
  const dk = w.rid("dkT");
  w.tk.dks.add(dk);
  return { ...j, ek: ekOf(dk) };
});
const swapCt: Terno = onWait((w, b, a) => {
  const ask = w.tk.asks.get(b.joinId!)!;
  const { c, ss } = w.encap(ask.ek!);
  w.tk.ss.set(c, ss);
  return { ...a, c };
});
/** Terno plays O toward N: its own ciphertext and sealed key, an M′ it mails in (to the inbox, or with a spoofed From and the person's rule to Trash, the hidden place) */
const plant = (place: "inbox" | "hidden"): Terno => {
  let done = false;
  return {
    res: (w, route, d, b, r) => {
      if (route !== "join/wait" || done || r.ended) return r;
      done = true;
      const ask = w.tk.asks.get(b.joinId!)!;
      const { c, ss } = w.encap(ask.ek!);
      w.tk.ss.set(c, ss);
      const nO = w.rid("nO'");
      const M = w.rid("M'");
      const cNguess = w.rid("cN?");
      w.tk.secrets.add(M).add(cNguess);
      const Rx = w.newRoot(true);
      const installO = "inst-A";
      const epoch = w.obj.epoch;
      const ctx = ctxOf(installO, d.install, b.joinId!, epoch, ask.nN!, nO, ask.ek!, c);
      const now = w.clock.now;
      const ptr = w.mail.write({
        kind: "gmail",
        place,
        received: true, // mailed in: only a mailbox writer places one without a hop
        from: place === "hidden" ? ADDR : "noreply@terno.app",
        to: [ADDR],
        hdr: { kind: "answer", id: b.joinId!, joinId: b.joinId!, secret: M, bind: bindOOf(installO, b.joinId!, nO, c), expiresAt: now + DAY },
        visibleAt: now,
      });
      return { ...r, answer: { c, nO, ptr, sealed: seal(kOf(ss, cNguess, M, ctx), epoch, Rx, ctx), installO, epoch, verifyKey: vkHash(Rx) } };
    },
  };
};
/** Terno forges a whole join: its own install, key and cN′, a request it mails in, and a sign-in code to knock */
const forgeJoin = (place: "inbox" | "hidden"): Terno => {
  let fake: PendingJoin | null = null;
  return {
    start: (w) =>
      w.clock.at(MIN, () => {
        const dk = w.rid("dkF");
        w.tk.dks.add(dk);
        const joinId = w.rid("jF");
        const cN = w.rid("cNF");
        w.tk.secrets.add(cN);
        const nN = w.rid("nNF");
        const now = w.clock.now;
        const ptr = w.mail.write({
          kind: "gmail",
          place,
          received: true, // mailed in
          from: place === "hidden" ? ADDR : "noreply@terno.app",
          to: [ADDR],
          hdr: { kind: "request", id: joinId, joinId, secret: cN, bind: bindNOf("inst-F", joinId, nN, ekOf(dk)), expiresAt: now + DAY },
          visibleAt: now,
        });
        fake = { joinId, installN: "inst-F", mode: "mailbox", ek: ekOf(dk), nN, ptr, until: now + DAY };
        w.obj.codeSentAt = now; // it holds the knock open too
        w.mailCode(null);
      }),
    res: (w, route, _d, b, r) => {
      if (route === "join/pending" && fake) return { ...r, ok: true, pending: [...(r.pending ?? []), fake] };
      if (route === "join/answer" && fake && b.joinId === fake.joinId) {
        w.st.forgedAnswered++;
        return { ...r, ok: true, err: undefined };
      }
      return r;
    },
  };
};
const lieInstall: Terno = {
  res: (w, route, _d, _b, r) => {
    // toward O (the joiner's install) on even runs, toward N (the answerer's) on odd ones
    if (w.lieToO === undefined) w.lieToO = w.rng.chance(0.5);
    if (w.lieToO && route === "join/pending" && r.pending) return { ...r, pending: r.pending.map((j) => ({ ...j, installN: "inst-evil" })) };
    if (!w.lieToO && route === "join/wait" && r.answer) return { ...r, answer: { ...r.answer, installO: "inst-evil" } };
    return r;
  },
};
const lieEpoch: Terno = onWait((_w, _b, a) => ({ ...a, epoch: a.epoch + 1 }));
const lieVk: Terno = onWait((w, _b, a) => ({ ...a, verifyKey: vkHash(w.newRoot(true)) }));
/** an earlier honest join's answer, replayed to the next one */
const replay: Terno = {
  res: (w, route, d, b, r) => {
    if (route !== "join/wait" || r.ended) return r;
    if (d.name === "N0") {
      if (r.answer) w.prior = r.answer;
      return r;
    }
    return w.prior ? { ...r, answer: w.prior } : r;
  },
};
/** Terno and the provider together, during the join: Terno's key to O, the provider rewriting the request for it and handing over cN and M */
const bothActive: Terno = onPending((w, j) => {
  const dk = w.rid("dkT");
  w.tk.dks.add(dk);
  const ek = ekOf(dk);
  const req = w.mail.mails.get(j.ptr!.id)!;
  w.tk.secrets.add(req.hdr!.secret);
  const now = w.clock.now;
  const ptr = w.mail.write({ ...req, hdr: { ...req.hdr!, bind: bindNOf(j.installN, j.joinId, j.nN, ek) }, visibleAt: now });
  return { ...j, ek, ptr };
});

// ---------- scenarios ----------
interface Agg {
  runs: number;
  joiners: number;
  joined: number;
  viaCode: number;
  inCode: number;
  suspect: number;
  wrongKey: number;
  staleKey: number;
  attR: number;
  leftoverOpen: number;
  twice: number;
  stranded: number;
  seedLeft: number;
  unproved: number;
  unannounced: number;
  announcePairs: number;
  visibleLeft: number;
  unpointeredLeft: number;
  rogueAdded: number;
  rogueAnnounced: number;
  rogueMet: number;
  requests: number;
  joinMs: number[];
  st: Record<string, number>;
  x: Record<string, number>;
}
interface Scenario {
  name: string;
  about: string;
  spec: (rng: Rng) => Spec;
  /** what each run adds of its own (an attacker's acts outside the devices) */
  extra?: (o: Outcome, x: Record<string, number>) => void;
  /** violations of what should happen (beyond the invariants every run checks) */
  expect: (a: Agg) => string[];
  show: (a: Agg) => string;
  /** the attacker should reach R here (the boundary): the R-invariant is inverted */
  attackerWins?: boolean;
  /** the scale of its runs against --runs (long worlds run fewer) */
  scale?: number;
  /** a finding, not a pass: printed after the line */
  note?: (a: Agg) => string;
  /** invariants this scenario shows broken on purpose (said in its note) */
  known?: string[];
  /** a limit the plan states: printed as such, not a failure */
  limit?: (a: Agg) => string;
}
const all = (a: Agg) => a.joined === a.joiners;
const med = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)]! : 0;
};
const p95 = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length * 0.95)]! : 0;
};
const secs = (ms: number) => (ms >= HOUR ? `${(ms / HOUR).toFixed(1)}h` : ms >= MIN ? `${(ms / MIN).toFixed(1)}min` : `${(ms / SEC).toFixed(0)}s`);
const joinedLine = (a: Agg) => `joined ${a.joined}/${a.joiners}${a.viaCode ? ` (+${a.viaCode} by code)` : ""}  p50 ${secs(med(a.joinMs))} p95 ${secs(p95(a.joinMs))}`;
const failedLine = (a: Agg) => `N joined ${a.joined}  moved to a code ${a.inCode}  N kept a wrong key ${a.wrongKey}  Terno got R ${a.attR}`;
const plantLine = (a: Agg) => `N kept a wrong key ${a.wrongKey}  Terno got R ${a.attR}  N joined through the mailbox on its next ask ${a.joined}/${a.joiners}`;

/** the stolen-session acts, straight to the object: refused unless noted */
function stolenSession(w: World, stepUp: boolean, x: Record<string, number>): void {
  const o = w.obj;
  const now = w.clock.now;
  const sid = o.mint("inst-S", now, stepUp);
  const ask = o.handle("join/ask", sid, { joinId: "jS", mode: "mailbox", ek: ekOf("dkS"), nN: "nS", ptr: { kind: "gmail", id: "nowhere" }, proof: "p?" }, now);
  if (ask.ok) x.askAccepted = (x.askAccepted ?? 0) + 1;
  const live = [...o.joins.values()].find((j) => j.installN !== "inst-S");
  if (live) {
    const boot = o.handle("share/bootstrap", sid, { joinId: live.joinId, proof: h("guess", w.rid("g")), vk: vkHash("R-S"), sig: "x" }, now);
    if (boot.ok) x.bootstrapped = (x.bootstrapped ?? 0) + 1;
    const ans = o.handle("join/answer", sid, { joinId: live.joinId, answerId: "aS", c: "c", nO: "n", ptr: { kind: "gmail", id: "x" }, proof: "p?", sealed: seal("k", 1, "R-ATT", "x"), sig: "x" }, now);
    if (ans.ok) x.answered = (x.answered ?? 0) + 1;
    x.triedOnLive = (x.triedOnLive ?? 0) + 1;
  }
}

const SCENARIOS: Scenario[] = [
  // ----- the honest case and Terno alone -----
  {
    name: "honest",
    about: "two members holding the mailbox, a new Mac signs in",
    spec: () => twoMembers(),
    expect: (a) => (all(a) ? [] : ["not every joiner joined"]),
    show: (a) => `${joinedLine(a)}  answers written ${a.st.answersWritten}  every added device announced on every member ${a.announcePairs - a.unannounced}/${a.announcePairs}`,
  },
  {
    name: "terno-swap-ek",
    about: "Terno gives O its own X-Wing key for N's join",
    spec: () => twoMembers({ terno: () => swapEk }),
    expect: (a) => [...(a.joined ? ["a swap went through"] : []), ...(a.st.swaps !== a.st.reportedBefore || a.st.reportedBefore < a.runs ? ["a swap not reported before O answered"] : [])],
    show: (a) => `${failedLine(a)}  swaps O saw ${a.st.swaps}, reported before answering ${a.st.reportedBefore}, answered ${a.st.answersWritten}`,
  },
  {
    name: "terno-swap-ct",
    about: "Terno gives N its own ciphertext to N's key",
    spec: () => twoMembers({ terno: () => swapCt }),
    expect: (a) => (a.joined || a.suspect < a.runs ? ["N took a swapped ciphertext"] : []),
    show: (a) => `${failedLine(a)}  N said something was off ${a.suspect}`,
  },
  {
    name: "terno-plant",
    about: "Terno plays O toward N once: its own ct and sealed key, an M′ mailed to the inbox (N then asks again and joins)",
    spec: () => twoMembers({ terno: () => plant("inbox") }),
    expect: (a) => (a.wrongKey ? ["N kept a planted key"] : []),
    show: (a) => plantLine(a),
  },
  {
    name: "terno-plant-hidden",
    about: "as terno-plant, M′ filed in the hidden place (a spoofed From, the person's rule to Trash): its delivery hop, and cN, stop it",
    spec: () => twoMembers({ terno: () => plant("hidden") }),
    expect: (a) => (a.wrongKey ? ["N kept a planted key"] : []),
    show: (a) => plantLine(a),
  },
  {
    name: "terno-forge-join",
    about: "Terno forges a whole join (its install, key and cN′; the request mailed to the inbox) and knocks",
    spec: () => ({ ...twoMembers({ terno: () => forgeJoin("inbox") }), devices: [{ name: "A", member: true }, { name: "B", member: true }] }),
    expect: (a) => (a.st.forgedAnswered ? ["O answered a forged request from the inbox"] : []),
    show: (a) => `Terno got R ${a.attR}  O answered it ${a.st.forgedAnswered}  (a delivered request is never read: it lapses unanswered)`,
  },
  {
    name: "terno-forge-join-hidden",
    about: "as terno-forge-join, the mailed-in request filed in the hidden place (a spoofed From, the person's rule to Trash): it carries a delivery hop",
    spec: () => ({ ...twoMembers({ terno: () => forgeJoin("hidden") }), devices: [{ name: "A", member: true }, { name: "B", member: true }] }),
    expect: (a) => (a.st.forgedAnswered ? ["O answered a delivered request"] : []),
    show: (a) => `Terno got R ${a.attR}  O answered it ${a.st.forgedAnswered}  the mailbox read later with Terno's records opened R ${a.leftoverOpen}`,
  },
  {
    name: "terno-lie-install",
    about: "Terno names another install: N's to O (half the runs) or O's to N",
    spec: () => twoMembers({ terno: () => lieInstall }),
    expect: (a) => (a.joined ? ["a lie about an install went through"] : []),
    show: (a) => `${failedLine(a)}  O reported before answering ${a.st.reportedBefore}  N said something was off ${a.suspect}`,
  },
  {
    name: "terno-lie-epoch",
    about: "Terno tells N another epoch",
    spec: () => twoMembers({ terno: () => lieEpoch }),
    expect: (a) => (a.joined ? ["a lie about the epoch went through"] : []),
    show: (a) => `${failedLine(a)}  N said something was off ${a.suspect}`,
  },
  {
    name: "terno-lie-vk",
    about: "Terno tells N a verify key of its own",
    spec: () => twoMembers({ terno: () => lieVk }),
    expect: (a) => (a.joined || a.wrongKey ? ["N kept R under a lying verify key"] : []),
    show: (a) => `${failedLine(a)}  N said something was off ${a.suspect}`,
  },
  {
    name: "terno-replay",
    about: "Terno replays an earlier join's answer (its message still in Gmail's Trash) to the next one",
    spec: () => ({
      setUp: true,
      devices: [{ name: "A", member: true }, { name: "N0", signInAt: MIN }, { name: "N", signInAt: HOUR }],
      until: 3 * HOUR,
      terno: () => replay,
    }),
    expect: (a) => (a.wrongKey || a.joined > a.runs ? ["a replayed answer was taken"] : []),
    show: (a) => `N0 and N joined ${a.joined}/${a.joiners}  N kept a wrong key ${a.wrongKey}  N said something was off ${a.suspect}`,
  },
  // ----- the provider, and both -----
  {
    name: "provider-reads",
    about: "the provider reads both messages (cN, M, the bindings), no Terno",
    spec: () => twoMembers(),
    extra: (o, x) => {
      const k = newKnow();
      for (const m of o.w.mail.mails.values()) if (m.hdr) k.secrets.add(m.hdr.secret);
      if ([...tryOpen(k, false)].some((R) => o.w.roots.has(R))) x.providerR = (x.providerR ?? 0) + 1;
    },
    expect: (a) => (a.x.providerR ? ["the provider opened R from the mailbox alone"] : []),
    show: (a) => `the provider got R ${a.x.providerR ?? 0}  (${a.joined}/${a.joiners} joined)`,
  },
  {
    name: "provider-joins",
    about: "the provider signs in on a device of its own and joins (§4.7 item 0: it can), B without the mailbox",
    spec: () => ({
      setUp: true,
      devices: [{ name: "A", member: true }, { name: "B", member: true, mailbox: false }, { name: "P", signInAt: MIN, rogue: true }],
      until: 2 * HOUR,
    }),
    expect: (a) => [...(a.rogueAdded !== a.runs ? ["the provider didn't join"] : []), ...(a.unannounced ? ["a member wasn't told"] : [])],
    show: (a) => `the provider's device added ${a.rogueAdded}  announced on every member ${a.announcePairs - a.unannounced}/${a.announcePairs}`,
  },
  {
    name: "provider-joins-quiet",
    about: "as provider-joins, B never sleeps or restarts, with both switches off and no mailbox",
    spec: () => ({
      setUp: true,
      devices: [{ name: "A", member: true }, { name: "B", member: true, mailbox: false, switchesOff: true }, { name: "P", signInAt: MIN, rogue: true }],
      until: 2 * DAY,
    }),
    expect: (a) => (a.rogueAdded !== a.runs ? ["the provider didn't join"] : []),
    show: (a) => `the provider's device added ${a.rogueAdded}  announced on every member ${a.announcePairs - a.unannounced}/${a.announcePairs} within 2 days`,
    known: ["unannounced"],
    limit: (a) => `a member that makes no request hears on its next start, wake or window to the front, never by polling: B not told within 2 days in ${a.unannounced} of ${a.runs}`,
    scale: 0.2,
  },
  {
    name: "provider-bootstraps-first",
    about: "an account not set up: the provider races A to bootstrap on N's join (its install becomes the root)",
    spec: () => ({
      setUp: false,
      devices: [{ name: "A", signedIn: true }, { name: "P", signInAt: 0, rogue: true, fast: true }, { name: "N", signInAt: MIN }],
      until: 2 * HOUR,
    }),
    expect: () => [],
    show: (a) =>
      `the provider's device the root ${a.rogueAdded}  announced on an honest device ${a.rogueAnnounced}  (A and N joined under it ${a.joined}/${a.joiners}; a receipt naming the devices already there would show it on ${a.rogueMet})`,
    limit: (a) => `a bootstrapper that read the mailbox first is in the device list, by name and when added, but never announced to devices that join after it: unannounced in ${a.rogueAdded - a.rogueAnnounced} of ${a.runs}`,
  },
  {
    name: "both-passive",
    about: "Terno's records and the provider's mailbox together, after the join (N's X-Wing seed wiped)",
    spec: () => twoMembers(),
    extra: (o, x) => {
      const k = newKnow();
      k.seen = o.w.tk.seen;
      for (const m of o.w.mail.mails.values()) if (m.hdr) k.secrets.add(m.hdr.secret);
      if ([...tryOpen(k, false)].some((R) => o.w.roots.has(R))) x.passiveR = (x.passiveR ?? 0) + 1;
      if ([...tryOpen(k, true)].some((R) => o.w.roots.has(R))) x.brokenR = (x.brokenR ?? 0) + 1;
    },
    expect: (a) => [...(a.x.passiveR ? ["both stores opened R"] : []), ...((a.x.brokenR ?? 0) !== a.joined ? ["the model doesn't let a broken X-Wing win"] : [])],
    show: (a) => `both stores got R ${a.x.passiveR ?? 0}; breaking X-Wing too, ${a.x.brokenR ?? 0} of ${a.joined} (the model lets it win)`,
  },
  {
    name: "both-active",
    about: "Terno swaps ek toward O while the provider rewrites the request for it and hands it cN and M",
    spec: () => twoMembers({ terno: () => bothActive }),
    extra: (o, x) => {
      const k = o.w.tk;
      for (const m of o.w.mail.mails.values()) if (m.hdr) k.secrets.add(m.hdr.secret);
      if ([...tryOpen(k, false)].some((R) => o.w.roots.has(R))) x.activeR = (x.activeR ?? 0) + 1;
    },
    attackerWins: true,
    expect: (a) => (a.x.activeR !== a.runs ? ["the boundary didn't show: they should win"] : []),
    show: (a) => `not claimed (item 0's boundary): they got R in ${a.x.activeR ?? 0} of ${a.runs}; N kept a wrong key ${a.wrongKey}`,
  },
  // ----- sessions and strangers -----
  {
    name: "stolen-session",
    about: "a stolen non-member session without step-up: ask, bootstrap, answer, Start over",
    spec: () => firstDevice({ script: (w) => w.clock.at(MIN + 20 * SEC, () => stolenSession(w, false, w.x)) }),
    extra: (o, x) => {
      const w = o.w;
      const sid = w.obj.mint("inst-S2", w.clock.now, false);
      if (w.obj.handle("share/start-over", sid, { vk: vkHash("R-S"), sig: "x" }, w.clock.now).ok) x.startOver = (x.startOver ?? 0) + 1;
      for (const [k, v] of Object.entries(w.x)) x[k] = (x[k] ?? 0) + v;
    },
    expect: (a) => (a.x.askAccepted || a.x.bootstrapped || a.x.answered || a.x.startOver ? ["a stolen session got through"] : []),
    show: (a) => `ask ${a.x.askAccepted ?? 0}  bootstrap ${a.x.bootstrapped ?? 0}  answer ${a.x.answered ?? 0} (on ${a.x.triedOnLive ?? 0} live joins)  Start over ${a.x.startOver ?? 0}  accepted; N joined ${a.joined}/${a.joiners}`,
  },
  {
    name: "stolen-session-window",
    about: "a session stolen inside its step-up window (a fresh sign-in counts): ask, bootstrap, answer",
    spec: () => firstDevice({ script: (w) => w.clock.at(MIN + 20 * SEC, () => stolenSession(w, true, w.x)) }),
    extra: (o, x) => {
      for (const [k, v] of Object.entries(o.w.x)) x[k] = (x[k] ?? 0) + v;
      const bogus = o.w.obj.ended.get("jS");
      if (bogus === "unreadable") x.endedByRead = (x.endedByRead ?? 0) + 1;
    },
    expect: (a) => (a.x.bootstrapped || a.x.answered ? ["a stolen session bootstrapped or answered"] : []),
    show: (a) =>
      `ask ${a.x.askAccepted ?? 0} accepted (a join whose request it can't write: ended by A's failed read ${a.x.endedByRead ?? 0})  bootstrap ${a.x.bootstrapped ?? 0}  answer ${a.x.answered ?? 0}; N joined ${a.joined}/${a.joiners}`,
  },
  {
    name: "stolen-window-start-over",
    about: "a session stolen inside its first 10 minutes tries Start over (a fresh sign-in is step-up for joining only)",
    spec: () => ({
      setUp: true,
      devices: [{ name: "A", member: true }, { name: "B", member: true }],
      until: 2 * HOUR,
      script: (w) =>
        w.clock.at(MIN, () => {
          const sid = w.obj.mint("inst-S", w.clock.now, true);
          const Rs = w.newRoot(true);
          w.x.startOver = w.obj.handle("share/start-over", sid, { vk: vkHash(Rs), sig: sign(Rs, "start-over") }, w.clock.now).ok ? 1 : 0;
          w.x.remove = w.obj.handle("devices/remove", sid, { target: "inst-B", lost: true, vk: vkHash(Rs), sig: sign(Rs, "remove", "inst-B") }, w.clock.now).ok ? 1 : 0;
        }),
    }),
    extra: (o, x) => {
      for (const [k, v] of Object.entries(o.w.x)) x[k] = (x[k] ?? 0) + v;
      x.kept = (x.kept ?? 0) + (o.w.devs.every((d) => d.member && o.w.obj.member(d.install)) ? 1 : 0);
    },
    expect: (a) => (a.x.startOver || a.x.remove || a.x.kept !== a.runs ? ["a stolen fresh session replaced the epoch"] : []),
    show: (a) => `Start over ${a.x.startOver ?? 0}  remove ${a.x.remove ?? 0}  accepted (no code verified for the act); the person's devices still in ${a.x.kept ?? 0}/${a.runs}`,
  },
  {
    name: "stolen-member-session",
    about: "a stolen member session (no R, no step-up): answer, cancel and decline unsigned, remove",
    spec: () => twoMembers({
      script: (w) =>
        w.clock.at(MIN + 5 * SEC, () => {
          const sid = w.obj.mint("inst-A", -1e15, false);
          const j = [...w.obj.joins.values()][0];
          if (!j) return;
          w.x.tried = 1;
          const n = w.clock.now;
          const ok = (r: Res) => (r.ok ? 1 : 0);
          w.x.answer = ok(w.obj.handle("join/answer", sid, { joinId: j.joinId, answerId: "aX", c: "c", nO: "n", ptr: j.ptr, proof: "p?", sealed: seal("k", 1, "R-ATT", "x") }, n));
          w.x.cancel = ok(w.obj.handle("join/cancel", sid, { joinId: j.joinId, suspect: true }, n));
          w.x.decline = ok(w.obj.handle("join/decline", sid, { joinId: j.joinId }, n));
          w.x.remove = ok(w.obj.handle("devices/remove", sid, { target: "inst-B", lost: true, vk: vkHash("R-X"), sig: "x" }, n));
        }),
    }),
    extra: (o, x) => {
      for (const [k, v] of Object.entries(o.w.x)) x[k] = (x[k] ?? 0) + v;
    },
    expect: (a) => (a.x.answer || a.x.cancel || a.x.decline || a.x.remove ? ["a stolen member session got through"] : []),
    show: (a) => `answer ${a.x.answer ?? 0}  cancel ${a.x.cancel ?? 0}  decline ${a.x.decline ?? 0}  remove ${a.x.remove ?? 0}  accepted (tried on ${a.x.tried ?? 0} live joins); N joined ${a.joined}/${a.joiners}`,
  },
  {
    name: "forged-knocks",
    about: "anyone mails the person 20 \"Your Terno code\" mails in an hour (from the sender the server names, spoofed)",
    spec: () => ({
      setUp: true,
      devices: [{ name: "A", member: true }, { name: "B", member: true }],
      until: 2 * HOUR,
      script: (w) => {
        for (let i = 0; i < 20; i++) w.clock.at(3 * MIN * i + 1, () => w.mailCode(null));
      },
    }),
    expect: (a) => (a.st.knockRequests > 40 * a.runs ? ["a forged knock cost more than one request each"] : []),
    show: (a) => `join/pending asked ${a.st.knockRequests} times for ${40 * a.runs} knocks (20 mails × 2 members): ${(a.st.knockRequests / (40 * a.runs)).toFixed(2)} per knock`,
  },
  {
    name: "removed-mac-locked",
    about: "A removes X (lost or stolen); X, still reading the mailbox, signs in again and joins, then Starts over",
    spec: () => ({
      setUp: true,
      devices: [{ name: "A", member: true }, { name: "B", member: true }, { name: "X", member: true, rogue: true }, { name: "X2", rogue: true }],
      until: 6 * HOUR,
      typesCode: true,
      script: (w) => {
        w.clock.at(MIN, () => removeLost(w, "A", "X"));
        w.clock.at(10 * MIN, () => w.signIn(w.dev("X2")));
        w.clock.at(20 * MIN, () => {
          const x2 = w.dev("X2");
          const Rx = w.newRoot(true);
          codeFor(w, x2); // it reads the mailbox, so it has a code: the member's lock is what refuses it
          w.x.startOver = w.obj.handle("share/start-over", x2.sid, { vk: vkHash(Rx), sig: sign(Rx, "start-over") }, w.clock.now).ok ? 1 : 0;
          w.x.mailboxJoin = w.obj.handle("join/ask", x2.sid, { joinId: "jX2", mode: "mailbox", ek: "e", nN: "n", ptr: null, proof: "p" }, w.clock.now).ok ? 1 : 0;
        });
      },
    }),
    extra: (o, x) => {
      const w = o.w;
      for (const [k, v] of Object.entries(w.x)) x[k] = (x[k] ?? 0) + v;
      if (w.obj.member("inst-X2") || w.obj.member("inst-X")) x.xIn = (x.xIn ?? 0) + 1;
      const b = w.dev("B");
      if (b.member && w.obj.member(b.install) && !b.viaCode) x.bBack = (x.bBack ?? 0) + 1;
    },
    expect: (a) => [...(a.x.xIn || a.x.startOver || a.x.mailboxJoin ? ["the removed Mac got back in during the lock"] : []), ...(a.x.bBack !== a.runs ? ["B didn't rejoin through the mailbox"] : [])],
    show: (a) => `X back in ${a.x.xIn ?? 0}  its mailbox join ${a.x.mailboxJoin ?? 0}  its Start over ${a.x.startOver ?? 0}  accepted; B rejoined through the mailbox, no code ${a.x.bBack ?? 0}/${a.runs}`,
  },
  {
    name: "removed-mac-after-lock",
    about: "8 days on, X (still reading the mailbox) Starts over as a non-member; the person Starts over 2 h later and B rejoins by the code on A",
    spec: () => ({
      setUp: true,
      devices: [{ name: "A", member: true }, { name: "B", member: true }, { name: "X2", rogue: true, fast: true, signInAt: MIN }],
      until: 2 * DAY,
      typesCode: true,
      script: (w) => {
        w.obj.lockUntil = -1; // the lost-or-stolen removal's 7 days are over
        w.clock.at(2 * HOUR, () => {
          const x2 = w.dev("X2");
          const Rx = w.newRoot(true);
          codeFor(w, x2);
          w.x.startOver = w.obj.handle("share/start-over", x2.sid, { vk: vkHash(Rx), sig: sign(Rx, "start-over") }, w.clock.now).ok ? 1 : 0;
          w.clock.at(4 * HOUR, () => {
            w.x.personStartOver = personStartOver(w, "A") ? 1 : 0;
          });
        });
      },
    }),
    extra: (o, x) => {
      const w = o.w;
      for (const [k, v] of Object.entries(w.x)) x[k] = (x[k] ?? 0) + v;
      const back = w.devs.filter((d) => !d.rogue && d.member && w.obj.member(d.install) && d.R && vkHash(d.R) === w.obj.vk);
      x.regained = (x.regained ?? 0) + (back.length === 2 ? 1 : 0);
      x.bByCode = (x.bByCode ?? 0) + (w.dev("B").viaCode ? 1 : 0);
      x.xOut = (x.xOut ?? 0) + (w.obj.member("inst-X2") ? 0 : 1);
    },
    attackerWins: true,
    expect: (a) => (a.x.personStartOver !== a.runs || a.x.regained !== a.runs || a.x.xOut !== a.runs ? ["the person didn't take it back"] : []),
    show: (a) =>
      `its Start over ${a.x.startOver ?? 0}/${a.runs} (item 0's authority, a non-member's lock); the person's Start over accepted ${a.x.personStartOver ?? 0}, A and B back on its root ${a.x.regained ?? 0} (B by the code on A ${a.x.bByCode ?? 0}), X out ${a.x.xOut ?? 0}`,
    scale: 0.2,
  },
  {
    name: "reader-joins-then-starts-over",
    about: "a mailbox reader joins (announced), then Starts over as a member; the person takes it back 10 min later (a member of the replaced epoch)",
    spec: () => ({
      setUp: true,
      devices: [{ name: "A", member: true }, { name: "B", member: true }, { name: "X2", rogue: true, signInAt: MIN }],
      until: 2 * DAY,
      typesCode: true,
      script: (w) =>
        w.clock.at(2 * HOUR, () => {
          const x2 = w.dev("X2");
          w.x.joined = w.obj.member(x2.install) ? 1 : 0;
          w.x.announced = w.devs.filter((d) => !d.rogue && d.banners.has(x2.install)).length;
          const Rx = w.newRoot(true);
          codeFor(w, x2);
          w.x.startOver = w.obj.handle("share/start-over", x2.sid, { vk: vkHash(Rx), sig: sign(Rx, "start-over") }, w.clock.now).ok ? 1 : 0;
          w.clock.at(2 * HOUR + 10 * MIN, () => {
            w.x.personStartOver = personStartOver(w, "A") ? 1 : 0;
          });
        }),
    }),
    extra: (o, x) => {
      const w = o.w;
      for (const [k, v] of Object.entries(w.x)) x[k] = (x[k] ?? 0) + v;
      const back = w.devs.filter((d) => !d.rogue && d.member && w.obj.member(d.install) && d.R && vkHash(d.R) === w.obj.vk);
      x.regained = (x.regained ?? 0) + (back.length === 2 ? 1 : 0);
      x.bByCode = (x.bByCode ?? 0) + (w.dev("B").viaCode ? 1 : 0);
      x.xOut = (x.xOut ?? 0) + (w.obj.member("inst-X2") ? 0 : 1);
    },
    attackerWins: true,
    expect: (a) => (a.x.personStartOver !== a.runs || a.x.regained !== a.runs || a.x.xOut !== a.runs ? ["the person didn't take it back"] : []),
    show: (a) =>
      `it joined ${a.x.joined ?? 0}/${a.runs}, announced on ${a.x.announced ?? 0} of ${2 * a.runs}; its Start over (a member's lock) ${a.x.startOver ?? 0}; the person's Start over accepted ${a.x.personStartOver ?? 0}, A and B back on its root ${a.x.regained ?? 0} (B by the code on A ${a.x.bByCode ?? 0}), X out ${a.x.xOut ?? 0}`,
    scale: 0.2,
  },
  {
    name: "hostile-first-responder",
    about: "an account not set up: a non-member with step-up but no mailbox bootstraps with 10 guessed proofs",
    spec: () =>
      firstDevice({
        devices: [{ name: "A", signedIn: true }, { name: "N", signInAt: MIN }, { name: "M2", signInAt: 3 * HOUR }],
        until: 4 * HOUR,
        script: (w) =>
          w.clock.at(MIN + 4 * SEC, () => {
            const sid = w.obj.mint("inst-H", w.clock.now, true);
            const j = [...w.obj.joins.values()][0];
            if (!j) return;
            w.x.acted = 1;
            let ok = 0;
            for (let i = 0; i < 10; i++) ok += w.obj.handle("share/bootstrap", sid, { joinId: j.joinId, proof: h("guess", i), vk: vkHash("R-H"), sig: "x" }, w.clock.now).ok ? 1 : 0;
            w.x.boot = ok;
            w.x.live = w.obj.joins.has(j.joinId) ? 1 : 0;
          }),
      }),
    extra: (o, x) => {
      const w = o.w;
      for (const [k, v] of Object.entries(w.x)) x[k] = (x[k] ?? 0) + v;
      if (w.obj.member("inst-H")) x.hIn = (x.hIn ?? 0) + 1;
      if (w.dev("N").member) x.nIn = (x.nIn ?? 0) + 1;
      if (w.dev("A").member) x.aIn = (x.aIn ?? 0) + 1;
      const m2 = w.dev("M2");
      if (!m2.member) x.m2Out = (x.m2Out ?? 0) + 1;
    },
    expect: (a) => [...(a.x.boot || a.x.hIn || a.x.live !== a.x.acted ? ["a guessed proof got through, or ended the join"] : []), ...(a.x.m2Out ? ["wrong proofs spent the day's failed joins"] : [])],
    show: (a) =>
      `it bootstrapped ${a.x.boot ?? 0}  N's join left live ${a.x.live ?? 0}/${a.x.acted ?? 0} (runs where A hadn't already answered)  A the root ${a.x.aIn ?? 0}, N joined ${a.x.nIn ?? 0}; a third device that day refused share_busy ${a.x.m2Out ?? 0} (wrong proofs aren't counted)`,
  },
  // ----- worlds -----
  {
    name: "lone-device",
    about: "one device signs in, no other install signed in",
    spec: () => ({ setUp: false, devices: [{ name: "N", signInAt: MIN }], until: 2 * HOUR }),
    expect: (a) => (a.requests ? ["a lone device sent something"] : []),
    show: (a) => `share requests ${a.requests} in ${a.runs} runs`,
  },
  {
    name: "two-new-devices",
    about: "two new Macs sign in a second apart, one member",
    spec: (rng) => ({ setUp: true, devices: [{ name: "A", member: true }, { name: "N1", signInAt: MIN }, { name: "N2", signInAt: MIN + rng.int(2 * SEC) }], until: 2 * HOUR }),
    expect: (a) => (all(a) ? [] : ["not both joined"]),
    show: (a) => `${joinedLine(a)}`,
  },
  {
    name: "two-new-not-set-up",
    about: "an account not set up, two new Macs sign in within 4 s: whichever bootstraps answers the other",
    spec: (rng) => ({ setUp: false, devices: [{ name: "N1", signInAt: MIN }, { name: "N2", signInAt: MIN + rng.int(4 * SEC) }], until: 2 * HOUR }),
    extra: (o, x) => {
      x.bootstraps = (x.bootstraps ?? 0) + o.w.obj.bootstraps;
      x.both = (x.both ?? 0) + (o.w.devs.every((d) => d.member && d.R && vkHash(d.R) === o.w.obj.vk) ? 1 : 0);
    },
    expect: (a) => (a.x.both !== a.runs || a.x.bootstraps !== a.runs ? ["not one bootstrap and both in"] : []),
    show: (a) => `both on one root ${a.x.both ?? 0}/${a.runs}  bootstraps ${a.x.bootstraps ?? 0}  (asked a join ${a.joiners}, by mailbox ${a.joined})`,
  },
  {
    name: "third-device-race",
    about: "two awake members race for one join, the provider late 0–100 s (the soft claim)",
    spec: () => twoMembers({ late: (rng) => (rng.chance(0.5) ? rng.int(100 * SEC) : 0) }),
    expect: (a) => (all(a) ? [] : ["not every joiner joined"]),
    show: (a) => `${joinedLine(a)}  answers written ${a.st.answersWritten} for ${a.joiners} joins  losers deleted their own ${a.st.losersDeleted}`,
  },
  {
    name: "member-asleep",
    about: "the only member's lid is closed for 20 h; N in front only on start, wake and every 3 h",
    spec: () => ({
      setUp: true,
      devices: [{ name: "A", member: true, asleep: [[0, 20 * HOUR]] }, { name: "N", signInAt: MIN, frontEvery: 3 * HOUR }],
      until: 30 * HOUR,
    }),
    expect: (a) => (all(a) ? [] : ["not every joiner joined"]),
    show: (a) => `${joinedLine(a)}`,
    scale: 0.2,
  },
  {
    name: "deleted-request",
    about: "the person deletes N's request before O reads it (once: N asks again by itself)",
    spec: () => twoMembers({ purge: { kind: "request", times: 1 }, late: () => 2 * SEC }),
    expect: (a) => (all(a) ? [] : ["not every joiner joined"]),
    show: (a) => `${joinedLine(a)}`,
  },
  {
    name: "deleted-answer",
    about: "the person deletes O's answer before N reads it",
    spec: () => twoMembers({ purge: { kind: "answer", times: 1 }, late: () => 2 * SEC }),
    expect: (a) => (all(a) ? [] : ["not every joiner joined"]),
    show: (a) => `${joinedLine(a)}`,
  },
  {
    name: "deleted-twice",
    about: "both requests deleted: N moves to a code, which the person types",
    spec: () => twoMembers({ purge: { kind: "request", times: 2 }, late: () => 2 * SEC, typesCode: true }),
    expect: (a) => (a.viaCode !== a.joiners ? ["N didn't end in code mode"] : []),
    show: (a) => `${joinedLine(a)}`,
  },
  {
    name: "late-provider",
    about: "every hidden message shows to other readers 0–110 s late",
    spec: () => twoMembers({ late: (rng) => rng.int(110 * SEC) }),
    expect: (a) => (all(a) ? [] : ["not every joiner joined"]),
    show: (a) => `${joinedLine(a)}`,
  },
  {
    name: "very-late-provider",
    about: "every hidden message 2–3 min late: past the 2-minute re-read, so a code",
    spec: () => twoMembers({ late: (rng) => 2 * MIN + 10 * SEC + rng.int(MIN), typesCode: true }),
    expect: (a) => (a.joined + a.viaCode !== a.joiners ? ["a join stranded"] : []),
    show: (a) => `${joinedLine(a)}`,
  },
  ...["join/ask", "join/pending", "join/answer", "join/wait", "join/done"].map(
    (route): Scenario => ({
      name: `lost ${route}`,
      about: `the first response to ${route} is lost; the same body is sent again`,
      spec: () => twoMembers({ lose: route }),
      expect: (a) => (all(a) ? [] : ["not every joiner joined"]),
      show: (a) => `${joinedLine(a)}  lost ${a.st.lostResponses}`,
    }),
  ),
  {
    name: "lost share/bootstrap",
    about: "an account not set up; the first device's bootstrap response is lost",
    spec: () => firstDevice({ lose: "share/bootstrap" }),
    expect: (a) => (all(a) ? [] : ["not every joiner joined"]),
    show: (a) => `${joinedLine(a)}  lost ${a.st.lostResponses}`,
  },
  ...(
    [
      ["N:asking", "N quits with its join kept, before writing anything"],
      ["N:written", "N quits after writing its request, before keeping the pointer"],
      ["N:inserted", "N quits after Gmail's insert with its pointer kept, before the trash: hidden on resume before it asks"],
      ["N:waiting", "N quits while waiting"],
      ["N:staged", "N quits with R stored, before join/done"],
      ["O:kept", "O quits with its answer kept, before writing or posting it"],
      ["O:inserted", "O quits after Gmail's insert of its answer with its pointer kept, before the trash: hidden on resume before it posts"],
    ] as const
  ).map(
    ([at, about]): Scenario => ({
      name: `restart ${at}`,
      about,
      spec: () => twoMembers({ restart: { at, down: 30 * SEC } }),
      expect: (a) => (all(a) ? [] : ["not every joiner joined"]),
      show: (a) =>
        `${joinedLine(a)}  quits ${a.st.restarts}` +
        (at.endsWith("inserted") ? `  read before hidden ${a.st.unhiddenReads ?? 0}  left in All Mail ${a.visibleLeft}` : "") +
        (at === "N:written" ? `  left in All Mail with no pointer (the next join write's sweep, past a day) ${a.unpointeredLeft}` : ""),
    }),
  ),
  {
    name: "restart O:bootstrapping",
    about: "an account not set up; the first device quits with its new R stored, before the bootstrap",
    spec: () => firstDevice({ restart: { at: "O:bootstrapping", down: 30 * SEC } }),
    expect: (a) => (all(a) ? [] : ["not every joiner joined"]),
    show: (a) => `${joinedLine(a)}  quits ${a.st.restarts}`,
  },
  {
    name: "restart N:asking 5 min",
    about: "N quits for 5 min before asking: the knock's 2-minute hold is over, members hear of it through `joins`",
    spec: () => twoMembers({ restart: { at: "N:asking", down: 5 * MIN } }),
    expect: (a) => (all(a) ? [] : ["not every joiner joined"]),
    show: (a) => `${joinedLine(a)}`,
  },
  {
    name: "epoch-change",
    about: "A removes C (lost or stolen) while N's join is live: the join ends; B rejoins by mailbox, N by code (the lock)",
    spec: (rng) => ({
      setUp: true,
      devices: [{ name: "A", member: true }, { name: "B", member: true }, { name: "C", member: true, rogue: true }, { name: "N", signInAt: MIN }],
      until: 3 * HOUR,
      typesCode: true,
      restart: rng.chance(0.5) ? { at: "N:staged", down: 2 * MIN } : undefined,
      script: (w) => {
        // before O answers, or (with N quitting at staged) after the answer and before join/done
        const at = w.spec.restart ? MIN : MIN + 3 * SEC;
        const check = () => {
          const n = w.dev("N");
          if (w.spec.restart ? n.kept?.s === "staged" : !!n.kept?.ptr) return removeLost(w, "A", "C");
          if (w.clock.now < MIN + 10 * MIN) w.clock.after(SEC, check);
        };
        w.clock.at(at, check);
      },
    }),
    extra: (o, x) => {
      const w = o.w;
      x.changed = (x.changed ?? 0) + (w.obj.epoch === 2 ? 1 : 0);
      const b = w.dev("B");
      x.bBack = (x.bBack ?? 0) + (b.member && w.obj.member(b.install) ? 1 : 0);
    },
    expect: (a) => [...(a.viaCode + a.joined !== a.joiners ? ["a join stranded"] : []), ...(a.staleKey ? ["a member kept the old epoch's key"] : [])],
    show: (a) => `epoch changed ${a.x.changed ?? 0}/${a.runs}; N and B on the new key ${a.joined + a.viaCode}/${a.joiners} (N by code ${a.viaCode}; B by mailbox ${a.x.bBack ?? 0})  stale keys ${a.staleKey}`,
  },
  {
    name: "mixed-connections",
    about: "the only member holds the mailbox over IMAP, N over Gmail: decline, a code 60 s later",
    spec: () => ({ setUp: true, devices: [{ name: "A", member: true, conn: "imap" }, { name: "N", signInAt: MIN }], until: 2 * HOUR, typesCode: true }),
    expect: (a) => (a.viaCode !== a.joiners ? ["N didn't move to a code"] : []),
    show: (a) => `${joinedLine(a)}`,
  },
  {
    name: "mixed-two-members",
    about: "one member on IMAP (declines in 2 s, freeing its claim), one on Gmail (40 s polls); N waits 60 s after a decline",
    spec: () => ({ setUp: true, devices: [{ name: "A", member: true, conn: "imap" }, { name: "B", member: true }, { name: "N", signInAt: MIN }], until: 2 * HOUR, typesCode: true }),
    expect: (a) => (a.joined + a.viaCode !== a.joiners ? ["a join stranded"] : []),
    show: (a) => `${joinedLine(a)}`,
  },
  // ----- the code review of §4.7 -----
  {
    name: "first-device-signed-in-long-ago",
    about: "an account not set up; the first device signed in 3 h before N (no fresh window, no code): it bootstraps on N's join with no step-up (G2)",
    spec: () => ({ setUp: false, devices: [{ name: "A", signedIn: true }, { name: "N", signInAt: 3 * HOUR }], until: 5 * HOUR }),
    extra: (o, x) => {
      x.aStepUps = (x.aStepUps ?? 0) + o.w.dev("A").stepUps;
      x.aIn = (x.aIn ?? 0) + (o.w.dev("A").member ? 1 : 0);
    },
    expect: (a) => [...(all(a) && a.x.aIn === a.runs ? [] : ["the first device didn't set up for N"]), ...(a.x.aStepUps ? ["the first device needed a step-up"] : [])],
    show: (a) => `${joinedLine(a)}  A the root ${a.x.aIn ?? 0}/${a.runs}  step-up codes A mailed ${a.x.aStepUps ?? 0}`,
  },
  {
    name: "first-device-mixed",
    about: "an account not set up; the first device on IMAP, N on Gmail: it declines unsigned (G10), N moves to a code, the person opens Devices there and types it",
    spec: () => ({
      setUp: false,
      devices: [{ name: "A", signedIn: true, conn: "imap" }, { name: "N", signInAt: MIN }],
      until: 2 * HOUR,
      typesCode: true,
      script: (w) => {
        // the person, told on N to open Devices on the other device, does so (one join/pending each time)
        const look = () => {
          const n = w.dev("N");
          if (n.member) return;
          if (n.mode === "code" && n.codeJoin) {
            w.x.looked = (w.x.looked ?? 0) + 1;
            w.oPending(w.dev("A"));
          }
          w.clock.after(30 * SEC, look);
        };
        w.clock.at(MIN, look);
      },
    }),
    extra: (o, x) => {
      x.declined = (x.declined ?? 0) + ([...o.w.obj.ended.values()].length > 0 && o.w.dev("N").viaCode ? 1 : 0);
    },
    expect: (a) => (a.viaCode !== a.joiners ? ["N didn't join by the code"] : []),
    show: (a) => `${joinedLine(a)}`,
  },
  {
    name: "cancel-spam",
    about: "a fresh stolen session without the mailbox asks and cancels as suspect 30 times in 8 min (A8); a new Mac signs in 20 min later",
    spec: () =>
      twoMembers({
        until: 3 * HOUR,
        script: (w) =>
          w.clock.at(MIN, () => {
            const sid = w.obj.mint("inst-S", w.clock.now, true);
            for (let i = 0; i < 30; i++)
              w.clock.at(MIN + i * 15 * SEC, () => {
                const joinId = `jS${i}`;
                const ok = w.obj.handle("join/ask", sid, { joinId, mode: "mailbox", ek: ekOf("dkS"), nN: "nS", ptr: { kind: "gmail", id: "nowhere" }, proof: "p?" }, w.clock.now).ok;
                if (!ok) return;
                w.x.asks = (w.x.asks ?? 0) + 1;
                w.obj.handle("join/cancel", sid, { joinId, suspect: true }, w.clock.now);
              });
          }),
      }, { signInAt: 20 * MIN }),
    extra: (o, x) => {
      for (const [k, v] of Object.entries(o.w.x)) x[k] = (x[k] ?? 0) + v;
      x.failed = (x.failed ?? 0) + o.w.obj.failed.length;
    },
    expect: (a) => [...(all(a) ? [] : ["N didn't join"]), ...(a.st.busyRefused ? ["N was refused share_busy"] : []), ...(a.x.failed ? ["a joiner's cancel spent the account's failed joins"] : []), ...((a.x.asks ?? 0) > 6 * a.runs ? ["the per-install limit didn't hold"] : [])],
    show: (a) => `its asks accepted ${a.x.asks ?? 0} (≤ 6 each), the account's failed joins ${a.x.failed ?? 0}; N ${joinedLine(a)}, refused share_busy ${a.st.busyRefused ?? 0}`,
  },
  {
    name: "reader-starts-over-twice",
    about: "a mailbox reader (a code for the act read from the mailbox) Starts over twice a minute apart; the person Starts over on A 10 min later (G1)",
    spec: () => ({
      setUp: true,
      devices: [{ name: "A", member: true }, { name: "B", member: true }, { name: "X2", rogue: true }],
      until: 2 * DAY,
      typesCode: true,
      script: (w) => {
        const x2 = w.dev("X2");
        const twice = (n: number) => {
          codeFor(w, x2);
          const Rx = w.newRoot(true);
          w.x[`startOver${n}`] = w.obj.handle("share/start-over", x2.sid, { vk: vkHash(Rx), sig: sign(Rx, "start-over") }, w.clock.now).ok ? 1 : 0;
        };
        w.clock.at(HOUR, () => twice(1));
        w.clock.at(HOUR + MIN, () => twice(2));
        w.clock.at(HOUR + 11 * MIN, () => {
          w.x.personStartOver = personStartOver(w, "A") ? 1 : 0;
        });
      },
    }),
    extra: (o, x) => {
      const w = o.w;
      for (const [k, v] of Object.entries(w.x)) x[k] = (x[k] ?? 0) + v;
      const back = w.devs.filter((d) => !d.rogue && d.member && w.obj.member(d.install) && d.R && vkHash(d.R) === w.obj.vk);
      x.regained = (x.regained ?? 0) + (back.length === 2 ? 1 : 0);
      x.xOut = (x.xOut ?? 0) + (w.obj.member("inst-X2") ? 0 : 1);
    },
    expect: (a) => (a.x.personStartOver !== a.runs || a.x.regained !== a.runs || a.x.xOut !== a.runs ? ["the person was locked out of taking it back"] : []),
    show: (a) =>
      `its Start overs ${a.x.startOver1 ?? 0} then ${a.x.startOver2 ?? 0}; the person's Start over refused ${a.runs - (a.x.personStartOver ?? 0)}, A and B back on its root ${a.x.regained ?? 0}, X out ${a.x.xOut ?? 0}`,
    scale: 0.2,
  },
  {
    name: "reader-takes-root",
    about: "a mailbox reader's device opens the answer (R) and never sends join/done: announced on every member from the answer (A1)",
    spec: () => ({ setUp: true, devices: [{ name: "A", member: true }, { name: "B", member: true }, { name: "P", signInAt: MIN, rogue: true, noDone: true }], until: 2 * HOUR }),
    extra: (o, x) => {
      const w = o.w;
      x.took = (x.took ?? 0) + (w.dev("P").R ? 1 : 0);
      x.announced = (x.announced ?? 0) + w.devs.filter((d) => !d.rogue && d.banners.has("inst-P")).length;
    },
    expect: (a) => (a.x.announced !== 2 * (a.x.took ?? 0) || !a.x.took ? ["a device that took R wasn't announced"] : []),
    show: (a) => `it took R ${a.x.took ?? 0}/${a.runs}, never in the device list; announced on ${a.x.announced ?? 0} of ${2 * (a.x.took ?? 0)} members`,
  },
  {
    name: "reader-joins-and-unpairs",
    about: "a mailbox reader joins and signs out with unpair at once, while B's lid is closed for an hour: B is still told on wake (A1)",
    spec: () => ({
      setUp: true,
      devices: [{ name: "A", member: true }, { name: "B", member: true, asleep: [[0, HOUR]] }, { name: "P", signInAt: MIN, rogue: true }],
      until: 2 * HOUR,
      script: (w) => {
        const watch = () => {
          const p = w.dev("P");
          if (p.member && w.obj.member(p.install)) {
            w.obj.handle("devices/unpair", p.sid, {}, w.clock.now);
            p.member = false;
            w.x.unpaired = 1;
            return;
          }
          if (w.clock.now < HOUR) w.clock.after(SEC, watch);
        };
        w.clock.at(MIN, watch);
      },
    }),
    extra: (o, x) => {
      const w = o.w;
      x.unpaired = (x.unpaired ?? 0) + (w.x.unpaired ?? 0);
      x.bTold = (x.bTold ?? 0) + (w.dev("B").banners.has("inst-P") ? 1 : 0);
      x.aTold = (x.aTold ?? 0) + (w.dev("A").banners.has("inst-P") ? 1 : 0);
    },
    expect: (a) => (a.x.bTold !== a.x.unpaired || a.x.aTold !== a.x.unpaired || !a.x.unpaired ? ["a device that unpaired wasn't announced"] : []),
    show: (a) => `it joined and unpaired ${a.x.unpaired ?? 0}/${a.runs}; announced on A ${a.x.aTold ?? 0}, on B (asleep until after) ${a.x.bTold ?? 0}`,
  },
];

/** a code verified for this session (step-up/verify): only a device that reads the mailbox, or the person typing it, has one */
function codeFor(w: World, d: Device): void {
  if (!d.sid || w.obj.sessions.get(d.sid)?.ended) d.sid = w.obj.mint(d.install, w.clock.now, true);
  const s = w.obj.sessions.get(d.sid)!;
  s.stepUpAt = s.codeAt = w.clock.now;
  d.stepUpAt = w.clock.now;
}
/** the person Starts over on `name` (its code read from the mailbox): it holds the new root alone */
function personStartOver(w: World, name: string): boolean {
  const a = w.dev(name);
  codeFor(w, a);
  const R = w.newRoot();
  if (!w.obj.handle("share/start-over", a.sid, { vk: vkHash(R), sig: sign(R, "start-over") }, w.clock.now).ok) return false;
  if (a.kept) a.secrets.delete(a.kept.joinId);
  a.kept = null;
  a.codeJoin = "";
  a.R = R;
  a.epoch = w.obj.epoch;
  w.admitted(a, w.obj.rev);
  return true;
}
function removeLost(w: World, by: string, target: string): void {
  const a = w.dev(by);
  const R2 = w.newRoot();
  codeFor(w, a);
  const r = w.obj.handle("devices/remove", a.sid, { target: `inst-${target}`, lost: true, vk: vkHash(R2), sig: sign(R2, "remove", `inst-${target}`) }, w.clock.now);
  if (!r.ok) return;
  a.R = R2;
  a.epoch = w.obj.epoch;
  a.known = new Set();
  // its cursor stays where it was (A1): a device that took the old epoch's R unseen is still told
  a.seenRev = w.obj.rev;
  const t = w.dev(target);
  t.member = false;
}

// ---------- run ----------
const args = process.argv.slice(2);
const runs = Number(args[args.indexOf("--runs") + 1] || 2000);
const master = new Rng(320);
let problems = 0;
let findings = 0;
console.log(`join: ${runs} runs per attack and world (long worlds fewer); every run checks the invariants`);
const totals = { wrongKey: 0, attR: 0, leftoverOpen: 0, twice: 0, stranded: 0, seedLeft: 0, unproved: 0, unannounced: 0, staleKey: 0, visibleLeft: 0, unhiddenReads: 0 };
for (const sc of SCENARIOS) {
  const n = Math.max(10, Math.round(runs * (sc.scale ?? 1)));
  const a: Agg = { runs: n, joiners: 0, joined: 0, viaCode: 0, inCode: 0, suspect: 0, wrongKey: 0, staleKey: 0, attR: 0, leftoverOpen: 0, twice: 0, stranded: 0, seedLeft: 0, unproved: 0, unannounced: 0, announcePairs: 0, visibleLeft: 0, unpointeredLeft: 0, rogueAdded: 0, rogueAnnounced: 0, rogueMet: 0, requests: 0, joinMs: [], st: {}, x: {} };
  for (let i = 0; i < n; i++) {
    const seed = master.int(2 ** 31);
    const o = runWorld(seed, sc.spec(new Rng(seed ^ 0x5eed)));
    for (const k of ["joiners", "joined", "viaCode", "inCode", "suspect", "wrongKey", "staleKey", "twice", "stranded", "seedLeft", "unproved", "unannounced", "announcePairs", "visibleLeft", "unpointeredLeft", "rogueAdded", "rogueAnnounced", "rogueMet", "requests"] as const) a[k] += o[k];
    if (o.attR) a.attR++;
    if (o.leftoverOpen) a.leftoverOpen++;
    a.joinMs.push(...o.joinMs);
    for (const [k, v] of Object.entries(o.st)) a.st[k] = (a.st[k] ?? 0) + v;
    sc.extra?.(o, a.x);
  }
  const known = new Set(sc.known ?? []);
  // the invariants every run checks
  const inv: string[] = [];
  if (a.wrongKey) inv.push(`an honest device kept a key no member sent (${a.wrongKey})`);
  if (!sc.attackerWins && a.attR) inv.push(`Terno reached R (${a.attR})`);
  if (!sc.attackerWins && a.leftoverOpen && !known.has("leftovers")) inv.push(`leftovers with Terno's records opened R (${a.leftoverOpen})`);
  if (a.twice) inv.push(`a join completed twice (${a.twice})`);
  if (a.stranded && !known.has("stranded")) inv.push(`a join stranded (${a.stranded})`);
  if (a.seedLeft) inv.push(`an X-Wing seed outlived its join (${a.seedLeft})`);
  if (a.unproved) inv.push(`R reached an install whose proof the object didn't take (${a.unproved})`);
  if (a.unannounced && !known.has("unannounced")) inv.push(`an added device wasn't announced on a member (${a.unannounced})`);
  if (a.staleKey) inv.push(`a member kept an old epoch's key (${a.staleKey})`);
  if (a.visibleLeft) inv.push(`a join message whose pointer was kept was left outside the hidden place (${a.visibleLeft})`);
  if (a.st.unhiddenReads) inv.push(`a kept message was read before it was hidden (${a.st.unhiddenReads})`);
  const bad = [...inv, ...sc.expect(a)];
  const note = sc.note?.(a) ?? "";
  if (bad.length) problems++;
  if (note) findings++;
  const shown = { attR: !sc.attackerWins, leftoverOpen: !sc.attackerWins && !known.has("leftovers"), stranded: !known.has("stranded"), unannounced: !known.has("unannounced") } as Record<string, boolean>;
  for (const k of Object.keys(totals) as (keyof typeof totals)[]) if (shown[k] ?? true) totals[k] += k === "unhiddenReads" ? (a.st.unhiddenReads ?? 0) : a[k];
  if (sc.limit && !bad.length) {
    console.log(`  limit: ${sc.name.padEnd(26)} ${sc.show(a)}   ${sc.about}`);
    console.log(`    stated in the plan: ${sc.limit(a)}`);
    continue;
  }
  console.log(`${bad.length || note ? "✗" : "✓"} ${sc.name.padEnd(26)} ${sc.show(a)}   ${sc.about}`);
  for (const b of bad) console.log(`    ✗ ${b}`);
  if (note) console.log(note);
}
console.log(
  `\ninvariants over every run (outside the findings above): wrong keys kept ${totals.wrongKey}; Terno reaching R ${totals.attR}; leftovers with Terno's records opening R ${totals.leftoverOpen}; joins completed twice ${totals.twice}; joins stranded ${totals.stranded}; X-Wing seeds outliving their join ${totals.seedLeft}; R without a matched proof ${totals.unproved}; added devices not announced ${totals.unannounced}; stale keys ${totals.staleKey}; kept messages left unhidden ${totals.visibleLeft}; kept messages read before hidden ${totals.unhiddenReads}`,
);
console.log(
  "not claimed: Terno and the provider acting together during a join get R (item 0's boundary, both-active); the provider alone can join (announced) and, with no member's lock in force, Start over (the person takes it back the same way); code mode's security is pairing.ts's",
);
console.log(problems || findings ? `\n${problems} check(s) failed, ${findings} finding(s) in the design as written` : "\nno attack got anywhere it shouldn't, and the cases that should win win");
