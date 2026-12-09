/**
 * Plan 320 §4.3, pairing as the relay sees it: one open pairing per account for PAIR_TTL_MS; the opener (a member, or
 * the bootstrap) opens it, one joiner binds it, CPace's messages pass in order between those two installs only (anyone
 * else: 404), and the opener's signed commit alone adds the joiner. The object can't check CPace; it only keeps the
 * order. ≤ 10 failed pairings (joined, never committed) a day.
 */
import { PAIR_STEP_SENDER, PAIR_STEPS, PAIR_TTL_MS, SHARE_BOUNDS, WAIT_MS, type PairMsg, type PairStep } from "@terno/cloud-protocol";
import { Refusal } from "../http";
import { busy, DAY, initialized, ok, pairingGone, requireEpoch, requireMember, type Core, type ShareCall, type ShareReply } from "./core";
import { admit, codeJoin, joinCommitted, outlive, preJoinRecord } from "./joins";
import { GRANT_MS, saveGrant } from "./presession";

interface Pairing {
  opener: string;
  nO: string;
  joiner?: string;
  nN?: string;
  msgs: PairMsg[];
  state: "open" | "joined" | "committed" | "ended";
  commit?: { epoch: number; sealed: string };
  /** §4.7 item 5: the code-mode join it serves (only that join's install may join it) */
  joinId?: string;
  /** §4.7 item 4: the account's first device's key, registered only at the commit */
  boot?: string;
  /** the code, sealed by the opener under the epoch's key, for every other member to show (the owner, 2026-12-08) */
  sealedCode?: string;
  /** the one-code design (A): for a pre-session join; its failures are that budget's, and a verified open replaces it */
  pre?: true;
}
type Stored = { id: string; p: Pairing; until: number };

const load = (core: Core, id: string): Stored | null => {
  const row = core.sql.exec<{ json: string; until: number }>("SELECT json, until FROM pairings WHERE id = ?", id).toArray()[0];
  return row ? { id, p: JSON.parse(row.json) as Pairing, until: row.until } : null;
};

const save = (core: Core, s: Stored) =>
  core.sql.exec("INSERT INTO pairings (id, json, until) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json, until = excluded.until", s.id, JSON.stringify(s.p), s.until);

const live = (p: Pairing) => p.state === "open" || p.state === "joined";

/** a day's failed pairings and joins, in `meta` (they must outlast the object's sleep) */
export function failuresToday(core: Core, now: number): { start: number; count: number } {
  const [start, count] = (core.meta.get("pair_failed") ?? "0:0").split(":").map(Number) as [number, number];
  return now - start >= DAY ? { start: now, count: 0 } : { start, count };
}

export function countFailure(core: Core): void {
  const f = failuresToday(core, core.now());
  core.meta.set("pair_failed", `${f.start}:${f.count + 1}`);
}

/**
 * The one-code design (A): pre-session joins' own day of failures (a pairing bound and never committed, a member's That's
 * not me), so requests no one verified never spend the account's (the critique of A, 4); past it, none is made that day.
 */
export const PRE_FAILED_MAX = 5;
export function preFailuresToday(core: Core, now: number): { start: number; count: number } {
  const [start, count] = (core.meta.get("pre_failed") ?? "0:0").split(":").map(Number) as [number, number];
  return now - start >= DAY ? { start: now, count: 0 } : { start, count };
}
export function countPreFailure(core: Core): void {
  const f = preFailuresToday(core, core.now());
  core.meta.set("pre_failed", `${f.start}:${f.count + 1}`);
}

/**
 * Ends a pairing; one a joiner had bound counts as a failed try (`quiet`: not, a verified join taking a pre-session one's
 * place). Wakes both sides. True when it counted.
 */
function end(core: Core, s: Stored, quiet = false): boolean {
  if (!live(s.p)) return false;
  const counted = s.p.joiner !== undefined && !quiet;
  if (counted) (s.p.pre ? countPreFailure : countFailure)(core);
  s.p.state = "ended";
  save(core, s);
  core.pairs.wake(s.id, null);
  return counted;
}

/** read with its expiry applied: past PAIR_TTL_MS an open or joined pairing has ended */
function current(core: Core, id: string): Stored | null {
  const s = load(core, id);
  if (s && live(s.p) && s.until <= core.now()) end(core, s);
  return s;
}

/** the one pairing that's open or joined now, if any (the table holds a handful of rows) */
function active(core: Core): Stored | null {
  for (const { id } of core.sql.exec<{ id: string }>("SELECT id FROM pairings").toArray()) {
    const s = current(core, id);
    if (s && live(s.p)) return s;
  }
  return null;
}

const roleOf = (p: Pairing, installId: string): "opener" | "joiner" | null => (p.opener === installId ? "opener" : p.joiner === installId ? "joiner" : null);

/**
 * Signed. A member opens a pairing, for a code-mode join (`joinId`, §4.7 item 5) or, as before, for none. One opener per
 * join (the design review, A9): another member's open for a join that has one is `409 pairing_busy` naming the opener,
 * unless `takeOver` ("Show code here"), which ends that one; while a pairing for another join is live, a join waits its
 * turn (`pairing_busy`). The first time (`bootstrap`, with step-up, signed by its own key) the account is set up only at
 * the commit (§4.7 item 4), so a stolen session racing to open first gets nothing but the one pairing until it expires.
 */
export function open(core: Core, call: ShareCall): ShareReply {
  const body = call.body as { epoch?: number; bootstrap?: true; verifyKey?: string; pairingId: string; nO: string; joinId?: string; takeOver?: true };
  const now = core.now();
  if (body.bootstrap) {
    // no step-up of its own (the code review, G2): nothing is set up before the commit, which needs N to type the code
    if (initialized(core)) throw new Refusal("already_initialized", 409);
  } else {
    requireMember(core, call.installId);
    requireEpoch(core, body.epoch!);
  }
  const forJoin = body.joinId !== undefined ? codeJoin(core, body.joinId) : null;
  if (body.joinId !== undefined && !forJoin) throw new Refusal("join_gone", 404);
  if (forJoin && forJoin.installN === call.installId) throw new Refusal("bad_request", 400);
  const pre = !!forJoin?.pre;
  const same = current(core, body.pairingId);
  if (same) {
    // a resend whose answer was lost
    if (same.p.opener === call.installId && live(same.p)) return ok(core, { until: same.until });
    throw pairingGone(409);
  }
  const f = failuresToday(core, now);
  if (f.count >= SHARE_BOUNDS.failedPairingsPerDay) throw busy(f.start + DAY);
  const last = active(core);
  // its own opener opening again (a new code after its own flow ended) replaces it, as a take-over does; a verified
  // join's open takes a pre-session pairing's place rather than waiting behind it (the critique of A, 4)
  const yields = !!last?.p.pre && !pre && last.p.joinId !== body.joinId;
  if (last && body.joinId !== undefined && !yields && !(last.p.joinId === body.joinId && (last.p.opener === call.installId || body.takeOver))) {
    throw new Refusal("pairing_busy", 409, last.until, undefined, undefined, { opener: last.p.opener });
  }
  const until = now + PAIR_TTL_MS;
  core.storage.transactionSync(() => {
    // one open pairing per account: a new one ends the last (a pre-session one a verified join replaces, uncounted)
    if (last) end(core, last, yields);
    core.sql.exec("DELETE FROM pairings WHERE until <= ? OR json ->> '$.state' = 'ended'", now);
    const p: Pairing = { opener: call.installId, nO: body.nO, msgs: [], state: "open", ...(body.joinId !== undefined ? { joinId: body.joinId } : {}), ...(body.bootstrap ? { boot: body.verifyKey! } : {}), ...(pre ? { pre: true as const } : {}) };
    save(core, { id: body.pairingId, p, until });
    if (pre) outlive(core, body.joinId!, until);
  });
  core.armAlarm();
  core.joinWaiters.wake(body.joinId ?? "", null);
  return ok(core, { until });
}

/**
 * `pair/code` (a member): the opener leaves its code sealed for the pairing it opened; any other member reads it for a
 * code-mode join while that pairing lives (nothing otherwise). Sealed under the epoch's key: the object can't read it.
 */
export function code(core: Core, call: ShareCall): ShareReply {
  requireMember(core, call.installId);
  const body = call.body as { pairingId: string; sealed: string } | { joinId: string };
  const s = active(core);
  if ("sealed" in body) {
    if (!s || s.id !== body.pairingId || s.p.opener !== call.installId) throw pairingGone(404);
    s.p.sealedCode = body.sealed;
    save(core, s);
    return ok(core);
  }
  if (!s || s.p.joinId !== body.joinId || !s.p.sealedCode || s.p.opener === call.installId) return ok(core);
  return ok(core, { sealed: s.p.sealedCode, pairingId: s.id, opener: s.p.opener, until: s.until });
}

/** a join promoted from pre-session (its device signed in by email): its live pairing is a verified one's too */
export function promotePairingFor(core: Core, joinId: string): void {
  const s = active(core);
  if (s && s.p.joinId === joinId && s.p.pre) {
    delete s.p.pre;
    save(core, s);
  }
}

/** a pairing's join and whether it's a pre-session one (null: no such pairing) */
export function joinOfPairing(core: Core, pairingId: string): { joinId?: string; pre: boolean } | null {
  const s = load(core, pairingId);
  return s ? { ...(s.p.joinId !== undefined ? { joinId: s.p.joinId } : {}), pre: !!s.p.pre } : null;
}

/** the key a bootstrap pairing's commit is signed under (null: not one) */
export function bootKeyOf(core: Core, pairingId: string): string | null {
  return load(core, pairingId)?.p.boot ?? null;
}

/** whether a code-mode join has a pairing open for it now */
export function pairingForJoin(core: Core, joinId: string): boolean {
  const s = active(core);
  return !!s && s.p.joinId === joinId;
}

/** a code-mode join ended: its pairing ends too (true: that counted as a failed try; `quiet`: never counted) */
export function endPairingForJoin(core: Core, joinId: string, quiet = false): boolean {
  const s = active(core);
  return !!s && s.p.joinId === joinId && end(core, s, quiet);
}

/** Any signed-in install of the account joins the one open pairing, which binds it to that install (one joiner per code). */
export function join(core: Core, call: ShareCall): ShareReply {
  const { nN, joinId } = call.body as { nN: string; joinId?: string };
  const s = active(core);
  if (!s || s.p.opener === call.installId) throw pairingGone();
  // a device without a session binds only the pre-session pairing opened for its own join (the Codex review, 4)
  if (call.pre && (!s.p.pre || s.p.joinId !== call.pre.joinId)) throw pairingGone();
  // a code-mode join's pairing takes only that join's install (§4.7 item 5)
  if (s.p.joinId !== undefined && (s.p.joinId !== joinId || codeJoin(core, s.p.joinId)?.installN !== call.installId)) throw pairingGone();
  if (s.p.joiner !== undefined && (s.p.joiner !== call.installId || s.p.nN !== nN)) throw pairingGone();
  if (s.p.joiner === undefined) {
    s.p = { ...s.p, joiner: call.installId, nN, state: "joined" };
    save(core, s);
    core.pairs.wake(s.id, null);
  }
  return ok(core, { pairingId: s.id, nO: s.p.nO, installO: s.p.opener, until: s.until });
}

/** A CPace message, only as the next step from its sender; anything out of order ends the pairing. */
export function message(core: Core, call: ShareCall): ShareReply {
  const body = call.body as { pairingId: string; step: PairStep; data: string };
  const s = current(core, body.pairingId);
  const role = s && roleOf(s.p, call.installId);
  if (!s || !role) throw pairingGone();
  const sent = s.p.msgs.find((m) => m.step === body.step);
  // the same message again (its answer was lost)
  if (sent && sent.data === body.data && PAIR_STEP_SENDER[body.step] === role && s.p.state !== "ended") return ok(core);
  if (s.p.state !== "joined") throw pairingGone(409);
  if (PAIR_STEPS[s.p.msgs.length] !== body.step || PAIR_STEP_SENDER[body.step] !== role) {
    end(core, s);
    throw pairingGone(409);
  }
  s.p.msgs.push({ step: body.step, data: body.data });
  save(core, s);
  core.pairs.wake(s.id, null);
  return ok(core);
}

function view(core: Core, s: Stored, after: number) {
  return {
    state: s.p.state,
    ...(s.p.joiner !== undefined ? { installN: s.p.joiner, nN: s.p.nN } : {}),
    msgs: s.p.msgs.slice(after),
    // with the verify key the epoch registered, which N checks against `R` before keeping it (A13, G9)
    ...(s.p.commit ? { commit: { ...s.p.commit, verifyKey: core.meta.get("verify_key")! } } : {}),
    until: s.until,
  };
}

/** Holds up to WAIT_MS (and the pairing's life) for anything past the first `after` messages, a join, a commit or an end. */
export function wait(core: Core, call: ShareCall): ShareReply | Promise<ShareReply> {
  const { pairingId, after } = call.body as { pairingId: string; after: number };
  const s = current(core, pairingId);
  if (!s || !roleOf(s.p, call.installId)) throw pairingGone();
  if (s.p.msgs.length > after || !live(s.p)) return ok(core, view(core, s, after));
  if (core.waiting.n >= SHARE_BOUNDS.waiters) throw busy(core.now() + WAIT_MS);
  const holdMs = Math.max(0, Math.min(WAIT_MS, s.until - core.now()));
  return new Promise<ShareReply>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      remove();
      const now = current(core, pairingId);
      resolve(now ? ok(core, view(core, now, after)) : ok(core, { state: "ended", msgs: [], until: s.until }));
    };
    const remove = core.pairs.add(pairingId, done);
    const timer = setTimeout(done, holdMs);
  });
}

/** Signed, by the opener, after N's confirmation: adds N to the epoch's devices (an upsert) and keeps the sealed key for it. */
export function commit(core: Core, call: ShareCall): ShareReply {
  const body = call.body as { epoch: number; pairingId: string; installN: string; sealed: string };
  const s = current(core, body.pairingId);
  if (!s || s.p.opener !== call.installId) throw pairingGone();
  if (s.p.state === "committed" && s.p.joiner === body.installN && s.p.commit?.sealed === body.sealed) return ok(core);
  // the bootstrap's commit (signed under the key it registers, §4.7 item 4) sets the account up; another's needs a member
  if (s.p.boot) {
    if (body.epoch !== 1) throw new Refusal("bad_signature", 403);
    if (initialized(core)) throw new Refusal("already_initialized", 409);
  } else {
    requireMember(core, call.installId);
    requireEpoch(core, body.epoch);
  }
  if (s.p.state !== "joined" || s.p.msgs.length !== PAIR_STEPS.length || s.p.joiner !== body.installN) throw pairingGone(409);
  const now = core.now();
  // the one-code design (A): a pre-session join's, read before admission deletes it, becomes its device's grant to a session
  const pre = s.p.joinId !== undefined ? preJoinRecord(core, s.p.joinId) : null;
  core.storage.transactionSync(() => {
    if (pre && pre.installN === body.installN) saveGrant(core, s.p.joinId!, { installN: body.installN, pairingId: s.id, epoch: body.epoch, challengeId: pre.pre.challengeId, until: now + GRANT_MS });
    if (s.p.boot) {
      for (const [k, v] of [["initialized", 1], ["epoch", 1], ["verify_key", s.p.boot]] as const) core.meta.set(k, v);
      admit(core, call.installId, 1, now);
    }
    admit(core, body.installN, body.epoch, now);
    // a brand-new device hasn't been seen at work yet
    core.sql.exec("UPDATE devices SET seen_at = NULL WHERE install_id = ?", body.installN);
    if (s.p.joinId !== undefined) joinCommitted(core, s.p.joinId);
    s.p.state = "committed";
    s.p.commit = { epoch: body.epoch, sealed: body.sealed };
    save(core, s);
  });
  core.pairs.wake(s.id, null);
  return ok(core);
}

/**
 * Cancel, by the opener or the bound joiner: the pairing ends at once and the other side's wait hears it. A failed try
 * only once a joiner was bound (`end`); one already ended or committed answers the same.
 */
export function cancel(core: Core, call: ShareCall): ShareReply {
  const { pairingId } = call.body as { pairingId: string };
  const s = current(core, pairingId);
  if (!s || !roleOf(s.p, call.installId)) throw pairingGone();
  end(core, s);
  return ok(core);
}

/** a device leaving ends the pairings it's in */
export function endPairingsOf(core: Core, installId: string): void {
  for (const { id } of core.sql.exec<{ id: string }>("SELECT id FROM pairings").toArray()) {
    const s = load(core, id);
    if (s && roleOf(s.p, installId)) end(core, s);
  }
}

/** the alarm's sweep: expired pairings end (a bound one counts as a failure) and go */
export function sweepPairings(core: Core, now: number): void {
  for (const { id } of core.sql.exec<{ id: string }>("SELECT id FROM pairings WHERE until <= ?", now).toArray()) {
    const s = load(core, id);
    if (s) end(core, s);
    core.sql.exec("DELETE FROM pairings WHERE id = ?", id);
  }
}
