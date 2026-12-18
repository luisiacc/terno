/**
 * Plan 320 §4.7: joining by signing in, as the account's object sees it. A join is bound to the install that asked; the
 * object keeps N's `proof` and never sends it back (the design review, A3); it hands each live join to one member at a
 * time for JOIN_CLAIM_MS (G9); it takes one answer, idempotent on its `answerId` (A6), only with that proof; and only
 * the joiner's own `join/done`, signed under the epoch's key, adds it to `devices`, raising `devices_rev`, which every
 * member reads as "a device was added" (A5). The first device's `bootstrap` sets the account up for a mailbox join from
 * another install whose proof it read, and binds that join's answer to itself. The recovery lock (§4.7 item 8) makes
 * joins code-only for a while, except for the previous epoch's members after a lost-or-stolen removal.
 */
import { ADDED_EVENTS_MAX, JOIN_CLAIM_MS, JOIN_TTL_MS, JOINS_MAX, SHARE_BOUNDS, WAIT_MS, type JoinPointerWire, type JoinView } from "@terno/cloud-protocol";
import { Refusal } from "../http";
import { busy, DAY, initialized, isMember, ok, requireEpoch, requireJoinStepUp, requireMember, type Core, type ShareCall, type ShareReply } from "./core";
import { countFailure, countPreFailure, endPairingForJoin, failuresToday, pairingForJoin, PRE_FAILED_MAX, preFailuresToday, promotePairingFor } from "./pairing";
import { dropAllGrants, dropGrantsOf } from "./presession";

interface Join {
  installN: string;
  mode: "mailbox" | "code";
  nN: string;
  ek?: string;
  ptr?: JoinPointerWire;
  /** N's proof of reading its request: compared, never sent back */
  proof?: string;
  state: "open" | "answered" | "ended";
  /** ended by a member's "That's not me" or a request it couldn't confirm: kept (till its day ends) so the joiner hears it */
  refused?: true;
  /** when its install last asked or waited on it: a join whose device went away is handed out last */
  seenAt?: number;
  /** the soft claim: one member at a time looks at it */
  claim?: { by: string; until: number };
  declined?: boolean;
  /** the install that set the account up for this join: only it may answer (A3) */
  bootstrapBy?: string;
  /**
   * The one-code design (A): asked with a sign-in code by a device without a session, bound to the challenge that was
   * mailed (its id and `created_at`); it lives as long as that code. A session's ask of it promotes it (`pre` goes).
   */
  pre?: { challengeId: string; challengeAt: number };
  /** when it was asked (the members' prompt says so) */
  askedAt?: number;
  answer?: { answerId: string; installO: string; nO: string; ct: string; ptr: JoinPointerWire; sealed: string; epoch: number };
}
type Stored = { id: string; j: Join; until: number };

const load = (core: Core, id: string): Stored | null => {
  const row = core.sql.exec<{ json: string; until: number }>("SELECT json, until FROM joins WHERE id = ?", id).toArray()[0];
  return row ? { id, j: JSON.parse(row.json) as Join, until: row.until } : null;
};

const save = (core: Core, s: Stored) =>
  core.sql.exec("INSERT INTO joins (id, install_id, json, until) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json, until = excluded.until", s.id, s.j.installN, JSON.stringify(s.j), s.until);

/** the join as it stands now (one past its day has ended) */
function current(core: Core, id: string): Stored | null {
  const s = load(core, id);
  if (s && s.j.state !== "ended" && s.until <= core.now()) {
    s.j.state = "ended";
    save(core, s);
  }
  return s;
}

/**
 * A join whose install asked or waited on it this recently is under way; older, its device went away (quit, closed,
 * gone), and a code-mode one isn't handed out (a member would show its code to no one) until its device waits again.
 * Long past a joiner's 2-minute burst, so a person walking to another Mac for the code still finds it there.
 */
const PRESENT_MS = 10 * 60_000;
/** `seenAt` is written at most this often (a joiner's held waits come every 10 s during its burst) */
const SEEN_STEP_MS = 30_000;

const liveJoins = (core: Core): Stored[] =>
  core.sql
    // oldest first (a join's `until` is its ask plus a day): a second code-mode joiner waits its turn (§4.7 item 5)
    .exec<{ id: string }>("SELECT id FROM joins WHERE until > ? ORDER BY until", core.now())
    .toArray()
    .map((r) => current(core, r.id))
    .filter((s): s is Stored => !!s && s.j.state === "open");

/** live joins no member has answered (every share response's `joins`) */
export const openJoins = (core: Core): number => core.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM joins WHERE until > ? AND json ->> '$.state' = 'open'", core.now()).one().n;

/**
 * A join's end: whoever waits on it hears. `counted`: it spends the account's failed pairings (a member's verified
 * suspicion, or one answered that lapsed); a joiner's own end never does (the code review, A8).
 */
function end(core: Core, s: Stored, counted: boolean, refused = false): void {
  if (s.j.state === "ended") return;
  // a pre-session join's are its own budget's, never the account's (the critique of A, 4)
  if (counted) (s.j.pre ? countPreFailure : countFailure)(core);
  s.j.state = "ended";
  if (refused) s.j.refused = true;
  save(core, s);
  core.joinWaiters.wake(s.id, null);
}

const lockUntil = (core: Core): number => core.meta.num("lock_until");
const locked = (core: Core): boolean => lockUntil(core) > core.now();
/** §4.7 item 8: a member of the previous epoch that wasn't removed, after a lost-or-stolen removal */
export const previousMember = (core: Core, installId: string): boolean => (JSON.parse(core.meta.get("prev_members") ?? "[]") as string[]).includes(installId);

/** a joiner's own cancellations today, per install (the code review, A8), in `meta` under `jcancel:<install>` */
const cancelKey = (installId: string) => `jcancel:${installId}`;
function cancelsToday(core: Core, installId: string, now: number): { start: number; count: number } {
  const [start, count] = (core.meta.get(cancelKey(installId)) ?? "0:0").split(":").map(Number) as [number, number];
  return now - start >= DAY ? { start: now, count: 0 } : { start, count };
}

/**
 * §4.7 item 7 (the code review, A1): the root was handed to `installId` (an answer posted, a commit, an admission):
 * `devices_rev` rises and the event is kept, past that install leaving again, so every member announces it once.
 */
export function noteAdded(core: Core, installId: string, now: number): void {
  const rev = core.meta.num("devices_rev") + 1;
  core.meta.set("devices_rev", rev);
  core.sql.exec("INSERT INTO added (rev, install_id, at) VALUES (?, ?, ?)", rev, installId, now);
  core.sql.exec("DELETE FROM added WHERE rev <= ?", rev - ADDED_EVENTS_MAX);
}

/** a member's added events after `since` (oldest first) */
export const addedSince = (core: Core, since: number): { rev: number; installId: string; at: number }[] =>
  core.sql
    .exec<{ rev: number; install_id: string; at: number }>("SELECT rev, install_id, at FROM added WHERE rev > ? ORDER BY rev LIMIT ?", since, ADDED_EVENTS_MAX)
    .toArray()
    .map((r) => ({ rev: r.rev, installId: r.install_id, at: r.at }));

/**
 * `join/ask`: step-up (any install: a member without its key repairs this way, A8), or a previous member. Mailbox mode
 * is refused while the recovery lock holds, but for those previous members. Idempotent on `joinId`.
 */
export function ask(core: Core, call: ShareCall): ShareReply {
  const body = call.body as { mode: "mailbox" | "code"; joinId: string; nN: string; ek?: string; ptr?: JoinPointerWire; proof?: string };
  const prev = initialized(core) && previousMember(core, call.installId);
  // a mailbox join needs no fresh sign-in or code (the owner, the real-mailbox run: "why, if it's already the Pro
  // account?"): nothing comes of it without the proof only reading the mailbox gives, and whoever reads the mailbox
  // could read a step-up code there too. A code join still does: a member shows its code to the person by itself
  if (!prev && body.mode === "code") requireJoinStepUp(call);
  const same = current(core, body.joinId);
  if (same) {
    const j = same.j;
    // the same ask again (a lost response): the same success, a refused one too, so its wait hears the refusal rather
    // than a join gone, which would start another (the Codex review)
    if (j.installN === call.installId && j.mode === body.mode && j.nN === body.nN && j.ek === body.ek && j.proof === body.proof && JSON.stringify(j.ptr) === JSON.stringify(body.ptr) && (j.state !== "ended" || j.refused)) {
      // the one-code design (A): the device signed in with the email code asks the join it asked before it had a session:
      // it's a verified code join from now (a day's life, the install routes closed), any pairing for it kept
      if (j.pre && j.state === "open") {
        // a verified join's place, when there's one (the Codex review, 6): else it waits, kept, pairing and all
        const verified = liveJoins(core).filter((s) => !s.j.pre);
        if (verified.length >= JOINS_MAX) throw busy(Math.min(...verified.map((s) => s.until)));
        delete j.pre;
        same.until = core.now() + JOIN_TTL_MS;
        core.storage.transactionSync(() => {
          save(core, same);
          // its pairing, a code showing perhaps, is a verified join's from now too (the Codex review, 8)
          promotePairingFor(core, same.id);
        });
      }
      return ok(core, { until: same.until });
    }
    throw new Refusal("join_gone", 409);
  }
  if (body.mode === "mailbox" && locked(core) && !prev) throw new Refusal("code_only", 403, lockUntil(core));
  const now = core.now();
  const f = failuresToday(core, now);
  if (f.count >= SHARE_BOUNDS.failedPairingsPerDay) throw busy(f.start + DAY);
  // an install that keeps ending its own joins waits for its day to pass, alone (A8)
  const mine = cancelsToday(core, call.installId, now);
  if (mine.count >= SHARE_BOUNDS.joinCancelsPerInstallPerDay) throw busy(mine.start + DAY);
  // a pre-session join never takes a verified one's place (the critique of A, 4)
  const verified = liveJoins(core).filter((s) => !s.j.pre);
  if (verified.length >= JOINS_MAX) throw busy(Math.min(...verified.map((s) => s.until)));
  const until = now + JOIN_TTL_MS;
  const j: Join = { installN: call.installId, mode: body.mode, nN: body.nN, state: "open", seenAt: now, askedAt: now, ...(body.mode === "mailbox" ? { ek: body.ek!, ptr: body.ptr!, proof: body.proof! } : {}) };
  core.storage.transactionSync(() => {
    // a refused join stays till its day ends, so its joiner hears the refusal rather than a join gone (it starts no other)
    core.sql.exec("DELETE FROM joins WHERE until <= ? OR (json ->> '$.state' = 'ended' AND json ->> '$.refused' IS NULL)", now);
    core.sql.exec("DELETE FROM meta WHERE k >= 'jcancel:' AND k < 'jcancel;' AND CAST(substr(v, 1, instr(v, ':') - 1) AS INTEGER) <= ?", now - DAY);
    save(core, { id: body.joinId, j, until });
  });
  core.armAlarm();
  core.joinWaiters.wake(PENDING, null);
  return ok(core, { until });
}

/** the waiters' key for "a join was asked" */
const PENDING = "~pending";

const view = (s: Stored): JoinView => ({ joinId: s.id, installN: s.j.installN, mode: s.j.mode, nN: s.j.nN, ...(s.j.ek ? { ek: s.j.ek, ptr: s.j.ptr! } : {}), until: s.until, ...(s.j.pre ? { pre: true as const } : {}), ...(s.j.askedAt !== undefined ? { askedAt: s.j.askedAt } : {}) });

/** the live joins this caller may look at now, each mailbox one claimed for it for JOIN_CLAIM_MS (another's claim hides it) */
function pendingFor(core: Core, installId: string): JoinView[] {
  const now = core.now();
  const out: JoinView[] = [];
  // those whose device is still waiting first, oldest first; a code join whose device went away isn't handed out at all,
  // so the sign-in mail's knock, heard before the new device asks, never opens a code for it (the staging run, the
  // Codex review). A mailbox join is answered with no one watching, so it still goes, last
  const present = (s: Stored) => (s.j.seenAt ?? 0) > now - PRESENT_MS;
  const joins = liveJoins(core);
  // verified joins before the pre-session one (the critique of A, 4)
  const order = [...joins.filter((s) => present(s) && !s.j.pre), ...joins.filter((s) => present(s) && s.j.pre), ...joins.filter((s) => !present(s) && s.j.mode === "mailbox")];
  for (const s of order) {
    if (s.j.installN === installId || (s.j.bootstrapBy && s.j.bootstrapBy !== installId)) continue;
    if (s.j.mode === "mailbox") {
      if (s.j.claim && s.j.claim.by !== installId && s.j.claim.until > now) continue;
      s.j.claim = { by: installId, until: now + JOIN_CLAIM_MS };
      save(core, s);
    }
    out.push(view(s));
  }
  return out;
}

/**
 * `join/pending`: a member, or any session of an account not set up yet (the first device). `wait`: with nothing to
 * hand over, held up to WAIT_MS while the Worker says a code just went out or was used (`knockUntil`).
 */
export function pending(core: Core, call: ShareCall & { knockUntil?: number }): ShareReply | Promise<ShareReply> {
  if (initialized(core)) requireMember(core, call.installId);
  const { wait } = call.body as { wait?: boolean };
  const extra = (pending: JoinView[]) => ({ pending, ...(call.knockUntil && call.knockUntil > core.now() ? { until: call.knockUntil } : {}) });
  const now = pendingFor(core, call.installId);
  if (now.length || !wait || !call.knockUntil || call.knockUntil <= core.now()) return ok(core, extra(now));
  if (core.waiting.n >= SHARE_BOUNDS.waiters) throw busy(core.now() + WAIT_MS);
  const holdMs = Math.max(0, Math.min(WAIT_MS, call.knockUntil - core.now()));
  return new Promise<ShareReply>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      remove();
      resolve(ok(core, extra(pendingFor(core, call.installId))));
    };
    const remove = core.joinWaiters.add(PENDING, done);
    const timer = setTimeout(done, holdMs);
  });
}

/** what the joiner hears: the answer (with the epoch's verify key), a decline, an open pairing for it, or the end */
function waitView(core: Core, s: Stored) {
  const base = { until: s.until, ...(s.j.declined ? { declined: true } : {}), ...(s.j.mode === "code" && pairingForJoin(core, s.id) ? { pairing: true } : {}), ...(s.j.refused ? { refused: true } : {}) };
  if (s.j.state === "answered" && s.j.answer) {
    const a = s.j.answer;
    return { state: "answered" as const, ...base, answer: { installO: a.installO, nO: a.nO, ct: a.ct, ptr: a.ptr, sealed: a.sealed, epoch: a.epoch, verifyKey: core.meta.get("verify_key")! } };
  }
  return { state: s.j.state === "ended" ? ("ended" as const) : ("waiting" as const), ...base };
}

/** `join/wait`: the join's install only; held up to WAIT_MS for a change */
export function wait(core: Core, call: ShareCall): ShareReply | Promise<ShareReply> {
  const { joinId, knows } = call.body as { joinId: string; knows?: { declined: boolean; pairing: boolean } };
  const s = current(core, joinId);
  if (!s || s.j.installN !== call.installId) throw new Refusal("join_gone", 404);
  if (s.j.state === "open" && (s.j.seenAt ?? 0) <= core.now() - SEEN_STEP_MS) {
    const back = (s.j.seenAt ?? 0) <= core.now() - PRESENT_MS;
    s.j.seenAt = core.now();
    save(core, s);
    // a join whose device went away is under way again: a member waiting on a knock hears it
    if (back) core.joinWaiters.wake(PENDING, null);
  }
  const news = s.j.state !== "open" || (s.j.declined ?? false) !== (knows?.declined ?? false) || (s.j.mode === "code" && pairingForJoin(core, s.id) !== (knows?.pairing ?? false));
  if (news) return ok(core, waitView(core, s));
  if (core.waiting.n >= SHARE_BOUNDS.waiters) throw busy(core.now() + WAIT_MS);
  const holdMs = Math.max(0, Math.min(WAIT_MS, s.until - core.now()));
  return new Promise<ShareReply>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      remove();
      const now = current(core, joinId);
      resolve(now ? ok(core, waitView(core, now)) : ok(core, { state: "ended", until: s.until }));
    };
    const remove = core.joinWaiters.add(joinId, done);
    const timer = setTimeout(done, holdMs);
  });
}

/**
 * `join/answer`, signed (checked by the object before this) by a member: N's proof, a live mailbox join, once. The same
 * `answerId` again is the same success; another once one stands is `won: false`. A wrong proof is refused and counted,
 * and the join stays live (a hostile member can't end it that way).
 */
export function answer(core: Core, call: ShareCall): ShareReply {
  const body = call.body as { epoch: number; joinId: string; answerId: string; nO: string; ct: string; ptr: JoinPointerWire; proof: string; sealed: string };
  requireMember(core, call.installId);
  requireEpoch(core, body.epoch);
  const s = current(core, body.joinId);
  if (!s || s.j.mode !== "mailbox" || s.j.installN === call.installId || (s.j.bootstrapBy && s.j.bootstrapBy !== call.installId)) throw new Refusal("join_gone", 404);
  if (s.j.answer) return ok(core, { won: s.j.answer.answerId === body.answerId && s.j.answer.installO === call.installId });
  if (s.j.state !== "open") throw new Refusal("join_gone", 409);
  // not counted against the day's failures (the simulation: a stolen session could spend them), and the join stays live
  if (s.j.proof !== body.proof) throw new Refusal("bad_proof", 403);
  s.j.answer = { answerId: body.answerId, installO: call.installId, nO: body.nO, ct: body.ct, ptr: body.ptr, sealed: body.sealed, epoch: body.epoch };
  s.j.state = "answered";
  core.storage.transactionSync(() => {
    save(core, s);
    // the root is N's to open now: announced whether or not N ever says it's done (A1)
    noteAdded(core, s.j.installN, core.now());
  });
  core.joinWaiters.wake(s.id, null);
  return ok(core, { won: true });
}

/**
 * `join/decline` by one that can't read the request (another kind of connection, or not the mailbox at all): N moves to
 * a code. A member's is signed; before the account is set up, another signed-in install's, unsigned (the first device
 * has no key yet, the code review's G10): it only moves N to a code after the grace, never hands anything over.
 */
export function decline(core: Core, call: ShareCall): ShareReply {
  const body = call.body as { epoch?: number; joinId: string };
  if (initialized(core) || body.epoch !== undefined) {
    requireMember(core, call.installId);
    requireEpoch(core, body.epoch ?? -1);
  }
  const s = current(core, body.joinId);
  if (!s || s.j.state === "ended" || s.j.installN === call.installId) throw new Refusal("join_gone", 404);
  if (!s.j.declined || s.j.claim?.by === call.installId) {
    s.j.declined = true;
    // its claim goes, so a member that can read the request gets the join at once (the simulation's finding)
    if (s.j.claim?.by === call.installId) delete s.j.claim;
    save(core, s);
    core.joinWaiters.wake(s.id, null);
  }
  return ok(core);
}

/** a device admitted: its row (kept if it was a member without its key) and `devices_rev`, which members read as "added" */
export function admit(core: Core, installId: string, epoch: number, now: number): void {
  core.sql.exec(
    "INSERT INTO devices (install_id, epoch, added_at, seen_at) VALUES (?, ?, ?, ?) ON CONFLICT(install_id) DO UPDATE SET epoch = excluded.epoch, added_at = excluded.added_at, seen_at = excluded.seen_at",
    installId,
    epoch,
    now,
    now,
  );
  noteAdded(core, installId, now);
  core.membershipChanged();
  // its other joins have nothing left to do (G9)
  for (const { id } of core.sql.exec<{ id: string }>("SELECT id FROM joins WHERE install_id = ?", installId).toArray()) core.joinWaiters.wake(id, null);
  core.sql.exec("DELETE FROM joins WHERE install_id = ?", installId);
}

/**
 * `join/done`, signed by the joiner under the epoch's key (it holds `R`): the only thing that adds it. Idempotent: a
 * repeat once it's in (its join gone) is the same success.
 */
export function done(core: Core, call: ShareCall): ShareReply {
  const body = call.body as { epoch: number; joinId: string };
  requireEpoch(core, body.epoch);
  const s = current(core, body.joinId);
  if (!s) {
    if (isMember(core, call.installId)) return ok(core);
    throw new Refusal("join_gone", 404);
  }
  if (s.j.installN !== call.installId || s.j.state !== "answered" || s.j.answer?.epoch !== body.epoch) throw new Refusal("join_gone", 409);
  core.storage.transactionSync(() => admit(core, call.installId, body.epoch, core.now()));
  return ok(core);
}

/**
 * `join/cancel`: the joiner, its own (unsigned), counted against that install alone, never the account's failed
 * pairings (A8: a fresh session without the mailbox could otherwise spend them and hold the person's devices back); a
 * member, signed (the object checked it): "That's not me", or a request whose binding it saw fail (`suspect`: evidence
 * a member verified, counted).
 */
export function cancel(core: Core, call: ShareCall): ShareReply {
  const body = call.body as { joinId: string; suspect?: boolean };
  const s = current(core, body.joinId);
  if (!s) throw new Refusal("join_gone", 404);
  const own = s.j.installN === call.installId;
  if (!own) requireMember(core, call.installId);
  core.storage.transactionSync(() => {
    if (own) {
      const now = core.now();
      const mine = cancelsToday(core, call.installId, now);
      core.meta.set(cancelKey(call.installId), `${mine.start}:${mine.count + 1}`);
    }
    const refused = !own && body.suspect === true;
    // a pre-session join's refusal is counted once: by its pairing when a device had bound it, else here
    const pairingCounted = s.j.pre ? endPairingForJoin(core, s.id) : false;
    end(core, s, refused && !pairingCounted, refused);
    endPairingForJoin(core, s.id);
    // nothing is left to hear about its own end (its wait answers `join_gone`, which the joiner reads as the end); a
    // member's refusal is kept for the joiner's next wait (the staging run: it restarted, prompting the members again)
    if (!refused) core.sql.exec("DELETE FROM joins WHERE id = ?", s.id);
  });
  return ok(core);
}

/** the signer of `join/cancel`: none for the joiner's own (null), the epoch's key for a member */
export const cancelIsOwn = (core: Core, call: ShareCall): boolean => load(core, (call.body as { joinId: string }).joinId)?.j.installN === call.installId;

/** a live code-mode join (null: none): its install, its nonce, and its challenge when it's a pre-session one */
export function codeJoin(core: Core, joinId: string): { installN: string; nN: string; pre?: { challengeId: string; challengeAt: number } } | null {
  const s = current(core, joinId);
  return s && s.j.state === "open" && s.j.mode === "code" ? { installN: s.j.installN, nN: s.j.nN, ...(s.j.pre ? { pre: s.j.pre } : {}) } : null;
}

/** a live pre-session join's binding (null: none, or no longer pre-session) */
export function preJoinRecord(core: Core, joinId: string): { installN: string; nN: string; pre: { challengeId: string; challengeAt: number } } | null {
  const s = current(core, joinId);
  return s?.j.pre && s.j.state === "open" ? { installN: s.j.installN, nN: s.j.nN, pre: s.j.pre } : null;
}

/** a pairing opened for a pre-session join: the join outlives it, so its commit still finds the binding */
export function outlive(core: Core, joinId: string, until: number): void {
  const s = current(core, joinId);
  if (s?.j.pre && s.j.state === "open" && s.until < until) save(core, { ...s, until });
}

/** a code-mode join's pairing was committed: N is in, its join is done */
export function joinCommitted(core: Core, joinId: string): void {
  core.sql.exec("DELETE FROM joins WHERE id = ?", joinId);
  core.joinWaiters.wake(joinId, null);
}

/**
 * `bootstrap` (§4.7 item 4), its signature under the key it registers already checked: an account not set up, a live
 * mailbox join from another install whose proof this caller read. No step-up of its own (the code review, G2): N's live
 * join, asked with its own fresh sign-in or step-up, and the proof only its mailbox gives are the authorization, so a
 * first device signed in hours ago answers with nothing typed. One transaction: epoch 1, the verify key, this install
 * the only member, the join's answer bound to it, its own joins gone. A repeat with the same key is a success.
 */
export function bootstrap(core: Core, call: ShareCall): ShareReply {
  const body = call.body as { joinId: string; proof: string; verifyKey: string };
  if (initialized(core)) {
    if (core.meta.get("verify_key") === body.verifyKey && isMember(core, call.installId)) return ok(core);
    throw new Refusal("already_initialized", 409);
  }
  const s = current(core, body.joinId);
  if (!s || s.j.state !== "open" || s.j.mode !== "mailbox" || s.j.installN === call.installId) throw new Refusal("join_gone", 404);
  if (s.j.proof !== body.proof) throw new Refusal("bad_proof", 403);
  const now = core.now();
  core.storage.transactionSync(() => {
    for (const [k, v] of [["initialized", 1], ["epoch", 1], ["verify_key", body.verifyKey]] as const) core.meta.set(k, v);
    admit(core, call.installId, 1, now);
    s.j.bootstrapBy = call.installId;
    s.j.claim = { by: call.installId, until: now + JOIN_CLAIM_MS };
    save(core, s);
  });
  return ok(core);
}

/**
 * The one-code design (A): a code join asked with a sign-in code by a device without a session, bound to that challenge.
 * One per account: the same install's newer send replaces its own; an older one (a deferred call arriving late) is
 * dropped; another install's while one lives isn't made. Never counted against the verified joins' JOINS_MAX, and none is
 * made once the day's pre-session failures are spent (the critique of A, 3, 4).
 */
export function askPre(core: Core, a: { installId: string; joinId: string; nN: string; challengeId: string; challengeAt: number; until: number }): void {
  const now = core.now();
  if (preFailuresToday(core, now).count >= PRE_FAILED_MAX || current(core, a.joinId)) return;
  // the install's latest send, kept apart from any join (the Codex review, 11): one older than it, arriving late, is
  // dropped even when the newer one's join has gone (cancelled, refused, promoted, committed)
  const last = core.meta.get(lastSendKey(a.installId));
  if (last) {
    const [at, id] = [Number(last.slice(0, last.indexOf(":"))), last.slice(last.indexOf(":") + 1)];
    if (at > a.challengeAt || (at === a.challengeAt && id >= a.challengeId)) return;
  }
  const live = liveJoins(core).filter((s) => s.j.pre);
  if (live.some((s) => s.j.installN !== a.installId)) return;
  const j: Join = { installN: a.installId, mode: "code", nN: a.nN, state: "open", seenAt: now, askedAt: now, pre: { challengeId: a.challengeId, challengeAt: a.challengeAt } };
  core.storage.transactionSync(() => {
    core.meta.set(lastSendKey(a.installId), `${a.challengeAt}:${a.challengeId}`);
    // others' marks past a day: a send that old can't come back (its code lived 10 minutes)
    core.sql.exec("DELETE FROM meta WHERE k >= 'presend:' AND k < 'presend;' AND CAST(substr(v, 1, instr(v, ':') - 1) AS INTEGER) <= ?", now - DAY);
    // the device's own earlier one: replaced, uncounted (it sent a new code)
    for (const s of live) {
      endPairingForJoin(core, s.id, true);
      core.sql.exec("DELETE FROM joins WHERE id = ?", s.id);
    }
    save(core, { id: a.joinId, j, until: a.until });
  });
  for (const s of live) core.joinWaiters.wake(s.id, null);
  core.armAlarm();
  core.joinWaiters.wake(PENDING, null);
}

/** the install's latest send that asked a pre-session join, as `<created_at>:<challenge id>` */
const lastSendKey = (installId: string) => `presend:${installId}`;

/**
 * the device's own cancel of its pre-session join (nothing if there's none: the answer is the same either way); a
 * member's refusal stands till it expires (the Codex review, 12)
 */
export function cancelPre(core: Core, installId: string, joinId: string): void {
  const s = current(core, joinId);
  if (!s || !s.j.pre || s.j.installN !== installId || s.j.state !== "open") return;
  core.storage.transactionSync(() => {
    const now = core.now();
    const mine = cancelsToday(core, installId, now);
    core.meta.set(cancelKey(installId), `${mine.start}:${mine.count + 1}`);
    end(core, s, false);
    endPairingForJoin(core, s.id);
    core.sql.exec("DELETE FROM joins WHERE id = ?", s.id);
  });
}

/** a device leaving (removed, unpaired): its own joins end with it, so no member shows a code for one (the staging run) */
export function endJoinsOf(core: Core, installId: string): void {
  dropGrantsOf(core, installId);
  const ids = core.sql.exec<{ id: string }>("SELECT id FROM joins WHERE install_id = ?", installId).toArray().map((r) => r.id);
  for (const id of ids) endPairingForJoin(core, id);
  core.sql.exec("DELETE FROM joins WHERE install_id = ?", installId);
  // woken once they're gone: a held wait rereads its row and hears the end (the Codex review)
  for (const id of ids) core.joinWaiters.wake(id, null);
}

/** an epoch change ends every join (each was for the old epoch's key) */
export function endAllJoins(core: Core): void {
  dropAllGrants(core);
  for (const { id } of core.sql.exec<{ id: string }>("SELECT id FROM joins").toArray()) core.joinWaiters.wake(id, null);
  core.sql.exec("DELETE FROM joins");
}

/** the alarm's sweep: joins past their day go (an answered one counts as a failure) */
export function sweepJoins(core: Core, now: number): void {
  for (const { id } of core.sql.exec<{ id: string }>("SELECT id FROM joins WHERE until <= ?", now).toArray()) {
    const s = load(core, id);
    // one answered and never done lapsed: counted (it may have been a device that took the root and stopped)
    if (s) end(core, s, s.j.state === "answered");
    core.sql.exec("DELETE FROM joins WHERE id = ?", id);
  }
}

