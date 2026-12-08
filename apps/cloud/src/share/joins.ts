/**
 * Plan 320 §4.7: joining by signing in, as the account's object sees it. A join is bound to the install that asked; the
 * object keeps N's `proof` and never sends it back (the design review, A3); it hands each live join to one member at a
 * time for JOIN_CLAIM_MS (G9); it takes one answer, idempotent on its `answerId` (A6), only with that proof; and only
 * the joiner's own `join/done`, signed under the epoch's key, adds it to `devices`, raising `devices_rev`, which every
 * member reads as "a device was added" (A5). The first device's `bootstrap` sets the account up for a mailbox join from
 * another install whose proof it read, and binds that join's answer to itself. The recovery lock (§4.7 item 8) makes
 * joins code-only for a while, except for the previous epoch's members after a lost-or-stolen removal.
 */
import { JOIN_CLAIM_MS, JOIN_TTL_MS, JOINS_MAX, SHARE_BOUNDS, WAIT_MS, type JoinPointerWire, type JoinView } from "@terno/cloud-protocol";
import { Refusal } from "../http";
import { busy, DAY, initialized, isMember, ok, requireEpoch, requireJoinStepUp, requireMember, type Core, type ShareCall, type ShareReply } from "./core";
import { countFailure, endPairingForJoin, failuresToday, pairingForJoin } from "./pairing";

interface Join {
  installN: string;
  mode: "mailbox" | "code";
  nN: string;
  ek?: string;
  ptr?: JoinPointerWire;
  /** N's proof of reading its request: compared, never sent back */
  proof?: string;
  state: "open" | "answered" | "ended";
  /** the soft claim: one member at a time looks at it */
  claim?: { by: string; until: number };
  declined?: boolean;
  /** the install that set the account up for this join: only it may answer (A3) */
  bootstrapBy?: string;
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

const liveJoins = (core: Core): Stored[] =>
  core.sql
    .exec<{ id: string }>("SELECT id FROM joins WHERE until > ?", core.now())
    .toArray()
    .map((r) => current(core, r.id))
    .filter((s): s is Stored => !!s && s.j.state === "open");

/** live joins no member has answered (every share response's `joins`) */
export const openJoins = (core: Core): number => core.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM joins WHERE until > ? AND json ->> '$.state' = 'open'", core.now()).one().n;

/** a join's end: whoever waits on it hears; one answered or suspect counts as a failed join */
function end(core: Core, s: Stored, failed: boolean): void {
  if (s.j.state === "ended") return;
  if (failed || s.j.state === "answered") countFailure(core);
  s.j.state = "ended";
  save(core, s);
  core.joinWaiters.wake(s.id, null);
}

const lockUntil = (core: Core): number => core.meta.num("lock_until");
const locked = (core: Core): boolean => lockUntil(core) > core.now();
/** §4.7 item 8: a member of the previous epoch that wasn't removed, after a lost-or-stolen removal */
export const previousMember = (core: Core, installId: string): boolean => (JSON.parse(core.meta.get("prev_members") ?? "[]") as string[]).includes(installId);

/**
 * `join/ask`: step-up (any install: a member without its key repairs this way, A8), or a previous member. Mailbox mode
 * is refused while the recovery lock holds, but for those previous members. Idempotent on `joinId`.
 */
export function ask(core: Core, call: ShareCall): ShareReply {
  const body = call.body as { mode: "mailbox" | "code"; joinId: string; nN: string; ek?: string; ptr?: JoinPointerWire; proof?: string };
  const prev = initialized(core) && previousMember(core, call.installId);
  if (!prev) requireJoinStepUp(call);
  const same = current(core, body.joinId);
  if (same) {
    const j = same.j;
    if (j.installN === call.installId && j.mode === body.mode && j.nN === body.nN && j.ek === body.ek && j.proof === body.proof && JSON.stringify(j.ptr) === JSON.stringify(body.ptr) && j.state !== "ended") return ok(core, { until: same.until });
    throw new Refusal("join_gone", 409);
  }
  if (body.mode === "mailbox" && locked(core) && !prev) throw new Refusal("code_only", 403, lockUntil(core));
  const now = core.now();
  const f = failuresToday(core, now);
  if (f.count >= SHARE_BOUNDS.failedPairingsPerDay) throw busy(f.start + DAY);
  if (liveJoins(core).length >= JOINS_MAX) throw busy(Math.min(...liveJoins(core).map((s) => s.until)));
  const until = now + JOIN_TTL_MS;
  const j: Join = { installN: call.installId, mode: body.mode, nN: body.nN, state: "open", ...(body.mode === "mailbox" ? { ek: body.ek!, ptr: body.ptr!, proof: body.proof! } : {}) };
  core.storage.transactionSync(() => {
    core.sql.exec("DELETE FROM joins WHERE until <= ? OR json ->> '$.state' = 'ended'", now);
    save(core, { id: body.joinId, j, until });
  });
  core.armAlarm();
  core.joinWaiters.wake(PENDING, null);
  return ok(core, { until });
}

/** the waiters' key for "a join was asked" */
const PENDING = "~pending";

const view = (s: Stored): JoinView => ({ joinId: s.id, installN: s.j.installN, mode: s.j.mode, nN: s.j.nN, ...(s.j.ek ? { ek: s.j.ek, ptr: s.j.ptr! } : {}), until: s.until });

/** the live joins this caller may look at now, each mailbox one claimed for it for JOIN_CLAIM_MS (another's claim hides it) */
function pendingFor(core: Core, installId: string): JoinView[] {
  const now = core.now();
  const out: JoinView[] = [];
  for (const s of liveJoins(core)) {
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
  const base = { until: s.until, ...(s.j.declined ? { declined: true } : {}), ...(s.j.mode === "code" && pairingForJoin(core, s.id) ? { pairing: true } : {}) };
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
  save(core, s);
  core.joinWaiters.wake(s.id, null);
  return ok(core, { won: true });
}

/** `join/decline`, signed by a member that can't read the request (another kind of connection): N moves to a code */
export function decline(core: Core, call: ShareCall): ShareReply {
  const body = call.body as { epoch: number; joinId: string };
  requireMember(core, call.installId);
  requireEpoch(core, body.epoch);
  const s = current(core, body.joinId);
  if (!s || s.j.state === "ended") throw new Refusal("join_gone", 404);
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
  core.meta.set("devices_rev", core.meta.num("devices_rev") + 1);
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
 * `join/cancel`: the joiner, its own (unsigned); a member, signed (the object checked it): "That's not me", or a binding
 * that failed (`suspect`, counted).
 */
export function cancel(core: Core, call: ShareCall): ShareReply {
  const body = call.body as { joinId: string; suspect?: boolean };
  const s = current(core, body.joinId);
  if (!s) throw new Refusal("join_gone", 404);
  if (s.j.installN !== call.installId) requireMember(core, call.installId);
  core.storage.transactionSync(() => {
    end(core, s, body.suspect === true);
    endPairingForJoin(core, s.id);
    // nothing is left to hear about it: its wait answers `join_gone`, which the joiner reads as the end
    core.sql.exec("DELETE FROM joins WHERE id = ?", s.id);
  });
  return ok(core);
}

/** the signer of `join/cancel`: none for the joiner's own (null), the epoch's key for a member */
export const cancelIsOwn = (core: Core, call: ShareCall): boolean => load(core, (call.body as { joinId: string }).joinId)?.j.installN === call.installId;

/** a code-mode join for a member's `pair/open` (null: none live) and whether the bootstrap may use it */
export function codeJoin(core: Core, joinId: string): { installN: string } | null {
  const s = current(core, joinId);
  return s && s.j.state === "open" && s.j.mode === "code" ? { installN: s.j.installN } : null;
}

/** a code-mode join's pairing was committed: N is in, its join is done */
export function joinCommitted(core: Core, joinId: string): void {
  core.sql.exec("DELETE FROM joins WHERE id = ?", joinId);
  core.joinWaiters.wake(joinId, null);
}

/**
 * `bootstrap` (§4.7 item 4), its signature under the key it registers already checked: an account not set up, step-up,
 * a live mailbox join from another install whose proof this caller read. One transaction: epoch 1, the verify key, this
 * install the only member, the join's answer bound to it, its own joins gone. A repeat with the same key is a success.
 */
export function bootstrap(core: Core, call: ShareCall): ShareReply {
  const body = call.body as { joinId: string; proof: string; verifyKey: string };
  requireJoinStepUp(call);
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

/** an epoch change ends every join (each was for the old epoch's key) */
export function endAllJoins(core: Core): void {
  for (const { id } of core.sql.exec<{ id: string }>("SELECT id FROM joins").toArray()) core.joinWaiters.wake(id, null);
  core.sql.exec("DELETE FROM joins");
}

/** the alarm's sweep: joins past their day go (an answered one counts as a failure) */
export function sweepJoins(core: Core, now: number): void {
  for (const { id } of core.sql.exec<{ id: string }>("SELECT id FROM joins WHERE until <= ?", now).toArray()) {
    const s = load(core, id);
    if (s) end(core, s, false);
    core.sql.exec("DELETE FROM joins WHERE id = ?", id);
  }
}

