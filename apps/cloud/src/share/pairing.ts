/**
 * Plan 320 §4.3, pairing as the relay sees it: one open pairing per account for PAIR_TTL_MS; the opener (a member, or
 * the bootstrap) opens it, one joiner binds it, CPace's messages pass in order between those two installs only (anyone
 * else: 404), and the opener's signed commit alone adds the joiner. The object can't check CPace; it only keeps the
 * order. ≤ 10 failed pairings (joined, never committed) a day.
 */
import { PAIR_STEP_SENDER, PAIR_STEPS, PAIR_TTL_MS, SHARE_BOUNDS, WAIT_MS, type PairMsg, type PairStep } from "@terno/cloud-protocol";
import { Refusal } from "../http";
import { busy, DAY, initialized, isMember, ok, pairingGone, requireEpoch, requireMember, requireStepUp, type Core, type ShareCall, type ShareReply } from "./core";

interface Pairing {
  opener: string;
  nO: string;
  joiner?: string;
  nN?: string;
  msgs: PairMsg[];
  state: "open" | "joined" | "committed" | "ended";
  commit?: { epoch: number; sealed: string };
}
type Stored = { id: string; p: Pairing; until: number };

const load = (core: Core, id: string): Stored | null => {
  const row = core.sql.exec<{ json: string; until: number }>("SELECT json, until FROM pairings WHERE id = ?", id).toArray()[0];
  return row ? { id, p: JSON.parse(row.json) as Pairing, until: row.until } : null;
};

const save = (core: Core, s: Stored) =>
  core.sql.exec("INSERT INTO pairings (id, json, until) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json, until = excluded.until", s.id, JSON.stringify(s.p), s.until);

const live = (p: Pairing) => p.state === "open" || p.state === "joined";

/** a day's failed pairings, in `meta` (they must outlast the object's sleep) */
function failures(core: Core, now: number): { start: number; count: number } {
  const [start, count] = (core.meta.get("pair_failed") ?? "0:0").split(":").map(Number) as [number, number];
  return now - start >= DAY ? { start: now, count: 0 } : { start, count };
}

/** Ends a pairing; one a joiner had bound counts as a failed try. Wakes both sides. */
function end(core: Core, s: Stored): void {
  if (!live(s.p)) return;
  if (s.p.joiner !== undefined) {
    const f = failures(core, core.now());
    core.meta.set("pair_failed", `${f.start}:${f.count + 1}`);
  }
  s.p.state = "ended";
  save(core, s);
  core.pairs.wake(s.id, null);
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
 * Signed. A member opens a pairing; the first time (`bootstrap`, with step-up, signed by its own key) the same call sets
 * the account up at epoch 1 with this device its only member. A repeat with the same key succeeds; another is refused.
 */
export function open(core: Core, call: ShareCall): ShareReply {
  const body = call.body as { epoch?: number; bootstrap?: true; verifyKey?: string; pairingId: string; nO: string };
  const now = core.now();
  if (body.bootstrap) {
    requireStepUp(call);
    if (!initialized(core)) {
      core.storage.transactionSync(() => {
        for (const [k, v] of [["initialized", 1], ["epoch", 1], ["verify_key", body.verifyKey!]] as const) core.meta.set(k, v);
        core.sql.exec("INSERT INTO devices (install_id, epoch, added_at, seen_at) VALUES (?, 1, ?, ?) ON CONFLICT(install_id) DO UPDATE SET epoch = 1", call.installId, now, now);
      });
    } else if (core.meta.get("verify_key") !== body.verifyKey || !isMember(core, call.installId)) throw new Refusal("already_initialized", 409);
  } else {
    requireMember(core, call.installId);
    requireEpoch(core, body.epoch!);
  }
  const same = current(core, body.pairingId);
  if (same) {
    // a resend whose answer was lost
    if (same.p.opener === call.installId && live(same.p)) return ok(core, { until: same.until });
    throw pairingGone(409);
  }
  const f = failures(core, now);
  if (f.count >= SHARE_BOUNDS.failedPairingsPerDay) throw busy(f.start + DAY);
  const until = now + PAIR_TTL_MS;
  core.storage.transactionSync(() => {
    // one open pairing per account: a new one ends the last
    const last = active(core);
    if (last) end(core, last);
    core.sql.exec("DELETE FROM pairings WHERE until <= ? OR json ->> '$.state' = 'ended'", now);
    save(core, { id: body.pairingId, p: { opener: call.installId, nO: body.nO, msgs: [], state: "open" }, until });
  });
  core.armAlarm();
  return ok(core, { until });
}

/** Any signed-in install of the account joins the one open pairing, which binds it to that install (one joiner per code). */
export function join(core: Core, call: ShareCall): ShareReply {
  const { nN } = call.body as { nN: string };
  const s = active(core);
  if (!s || s.p.opener === call.installId) throw pairingGone();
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

function view(s: Stored, after: number) {
  return {
    state: s.p.state,
    ...(s.p.joiner !== undefined ? { installN: s.p.joiner, nN: s.p.nN } : {}),
    msgs: s.p.msgs.slice(after),
    ...(s.p.commit ? { commit: s.p.commit } : {}),
    until: s.until,
  };
}

/** Holds up to WAIT_MS (and the pairing's life) for anything past the first `after` messages, a join, a commit or an end. */
export function wait(core: Core, call: ShareCall): ShareReply | Promise<ShareReply> {
  const { pairingId, after } = call.body as { pairingId: string; after: number };
  const s = current(core, pairingId);
  if (!s || !roleOf(s.p, call.installId)) throw pairingGone();
  if (s.p.msgs.length > after || !live(s.p)) return ok(core, view(s, after));
  if (core.waiting.n >= SHARE_BOUNDS.waiters) throw busy(core.now() + WAIT_MS);
  const holdMs = Math.max(0, Math.min(WAIT_MS, s.until - core.now()));
  return new Promise<ShareReply>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      remove();
      const now = current(core, pairingId);
      resolve(now ? ok(core, view(now, after)) : ok(core, { state: "ended", msgs: [], until: s.until }));
    };
    const remove = core.pairs.add(pairingId, done);
    const timer = setTimeout(done, holdMs);
  });
}

/** Signed, by the opener, after N's confirmation: adds N to the epoch's devices (an upsert) and keeps the sealed key for it. */
export function commit(core: Core, call: ShareCall): ShareReply {
  const body = call.body as { epoch: number; pairingId: string; installN: string; sealed: string };
  requireMember(core, call.installId);
  requireEpoch(core, body.epoch);
  const s = current(core, body.pairingId);
  if (!s || s.p.opener !== call.installId) throw pairingGone();
  if (s.p.state === "committed" && s.p.joiner === body.installN && s.p.commit?.sealed === body.sealed) return ok(core);
  if (s.p.state !== "joined" || s.p.msgs.length !== PAIR_STEPS.length || s.p.joiner !== body.installN) throw pairingGone(409);
  const now = core.now();
  core.storage.transactionSync(() => {
    core.sql.exec(
      "INSERT INTO devices (install_id, epoch, added_at, seen_at) VALUES (?, ?, ?, NULL) ON CONFLICT(install_id) DO UPDATE SET epoch = excluded.epoch, added_at = excluded.added_at, seen_at = NULL",
      body.installN,
      body.epoch,
      now,
    );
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
