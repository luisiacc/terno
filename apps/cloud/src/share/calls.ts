/**
 * Plan 320 §2.1: the call cache. Look up, claim (a 110 s lease, never renewed, taken once it lapses), wait (held in
 * memory, registered before the turn yields, so a later put or release wakes it), put (write-once, for the current
 * unexpired lease and generation) and release; Clear AI data. Every transition is synchronous SQL in one turn.
 */
import { ANSWER_MAX_BYTES, ANSWER_TTL_MS, LEASE_MS, SHARE_BOUNDS, WAIT_MS, type CallsClaimResponse } from "@terno/cloud-protocol";
import { randomId } from "../crypto";
import { Refusal } from "../http";
import { b64, blob, busy, epochOf, ok, requireEpoch, requireMember, stale, type Core, type ShareCall, type ShareReply } from "./core";

interface CallRow extends Record<string, SqlStorageValue> {
  state: number;
  lease: string | null;
  holder: string | null;
  attempt: string | null;
  until: number | null;
  at: number;
  epoch: number;
  ct: ArrayBuffer | null;
  n: number | null;
}

const rowOf = (core: Core, key: ArrayBuffer): CallRow | undefined =>
  core.sql.exec<CallRow>("SELECT state, lease, holder, attempt, until, at, epoch, ct, length(ct) AS n FROM calls WHERE key = ?", key).toArray()[0];

/** what a row is now: an answer, a live lease, or nothing (none, lapsed, expired, another epoch's) */
function liveState(core: Core, row: CallRow | undefined, now: number): "stored" | "held" | null {
  if (!row || row.epoch !== epochOf(core)) return null;
  if (row.state === 1) return row.at > now - ANSWER_TTL_MS ? "stored" : null;
  return (row.until ?? 0) > now ? "held" : null;
}

type View = { state: "hit"; ct: string } | { state: "held"; until: number } | { state: "free" };

function viewOf(core: Core, key: ArrayBuffer): View {
  const row = rowOf(core, key);
  const state = liveState(core, row, core.now());
  if (state === "stored") return { state: "hit", ct: b64(row!.ct!) };
  if (state === "held") return { state: "held", until: row!.until! };
  return { state: "free" };
}

type Body<K extends string> = Record<K, string>;

export function lookup(core: Core, call: ShareCall): ShareReply {
  requireMember(core, call.installId);
  core.limits.calls.take(core.now());
  const view = viewOf(core, blob((call.body as Body<"key">).key));
  return ok(core, view.state === "free" ? { state: "miss" } : view);
}

export function claim(core: Core, call: ShareCall): ShareReply {
  requireMember(core, call.installId);
  const now = core.now();
  core.limits.calls.take(now);
  const { key: k, attempt } = call.body as Body<"key" | "attempt">;
  const key = blob(k);
  const row = rowOf(core, key);
  const state = liveState(core, row, now);
  if (state === "stored") return ok(core, { state: "hit", ct: b64(row!.ct!) } satisfies Partial<CallsClaimResponse>);
  if (state === "held") {
    // a resend whose first answer was lost gets its own grant back, never `held` on itself
    if (row!.holder === call.installId && row!.attempt === attempt) return ok(core, { state: "granted", lease: row!.lease! });
    return ok(core, { state: "held", until: row!.until! });
  }
  const lease = randomId("lse");
  core.storage.transactionSync(() => {
    // an expired answer, or one from another epoch, makes room for the lease
    if (row?.state === 1 && row.n) core.meta.set("answer_bytes", Math.max(0, core.meta.num("answer_bytes") - row.n));
    core.sql.exec(
      `INSERT INTO calls (key, state, lease, holder, attempt, until, at, epoch, ct) VALUES (?1, 0, ?2, ?3, ?4, ?5, ?6, ?7, NULL)
       ON CONFLICT(key) DO UPDATE SET state = 0, lease = ?2, holder = ?3, attempt = ?4, until = ?5, at = ?6, epoch = ?7, ct = NULL`,
      key,
      lease,
      call.installId,
      attempt,
      now + LEASE_MS,
      now,
      epochOf(core),
    );
  });
  core.armAlarm();
  return ok(core, { state: "granted", lease });
}

/** Holds up to min(WAIT_MS, until − now): `hit` the moment the answer is stored, else `held` or `free`. */
export function wait(core: Core, call: ShareCall): ShareReply | Promise<ShareReply> {
  requireMember(core, call.installId);
  const k = (call.body as Body<"key">).key;
  const key = blob(k);
  const view = viewOf(core, key);
  if (view.state !== "held") return ok(core, view);
  if (core.waiting.n >= SHARE_BOUNDS.waiters) throw busy(core.now() + WAIT_MS);
  const holdMs = Math.max(0, Math.min(WAIT_MS, view.until - core.now()));
  return new Promise<ShareReply>((resolve) => {
    // registered before this turn yields; the timer is cleared whenever the wait ends early, so none is left behind
    const done = (hit: { ct: string } | null) => {
      clearTimeout(timer);
      remove();
      resolve(ok(core, hit ? { state: "hit", ct: hit.ct } : viewOf(core, key)));
    };
    const remove = core.answers.add(k, done);
    const timer = setTimeout(() => done(null), holdMs);
  });
}

/** Signed. Write-once, for the current unexpired lease and generation; a retry of the same put answers as it did. */
export function put(core: Core, call: ShareCall): ShareReply {
  const body = call.body as { epoch: number; key: string; lease: string; gen: number; ct: string };
  requireMember(core, call.installId);
  requireEpoch(core, body.epoch);
  const now = core.now();
  const key = blob(body.key);
  const row = rowOf(core, key);
  if (row?.state === 1 && row.lease === body.lease && liveState(core, row, now) === "stored") return ok(core);
  if (body.gen !== core.meta.num("gen") || !row || row.state !== 0 || row.lease !== body.lease || liveState(core, row, now) !== "held") throw stale();
  const ct = blob(body.ct);
  if (ct.byteLength > ANSWER_MAX_BYTES) throw new Refusal("too_large", 413);
  core.limits.puts.take(now);
  core.storage.transactionSync(() => {
    core.sql.exec("UPDATE calls SET state = 1, ct = ?, at = ?, until = NULL, attempt = NULL WHERE key = ?", ct, now, key);
    evictAnswers(core, core.meta.num("answer_bytes") + ct.byteLength);
  });
  core.answers.wake(body.key, { ct: body.ct });
  return ok(core);
}

/** §3.3: answers ≤ 64 MB per account; past it the oldest go first (an index scan on calls_stored_at) */
function evictAnswers(core: Core, total: number): void {
  while (total > SHARE_BOUNDS.answerBytes) {
    const oldest = core.sql.exec<{ key: ArrayBuffer; n: number }>("SELECT key, length(ct) AS n FROM calls WHERE state = 1 ORDER BY at LIMIT 64").toArray();
    if (oldest.length === 0) break;
    for (const r of oldest) {
      core.sql.exec("DELETE FROM calls WHERE key = ?", r.key);
      total -= r.n;
      if (total <= SHARE_BOUNDS.answerBytes) break;
    }
  }
  core.meta.set("answer_bytes", Math.max(0, total));
}

/** On any failure, only for the current lease; wakes waiters as `free`. */
export function release(core: Core, call: ShareCall): ShareReply {
  requireMember(core, call.installId);
  const { key: k, lease } = call.body as Body<"key" | "lease">;
  const key = blob(k);
  const row = rowOf(core, key);
  if (!row || row.state !== 0 || row.lease !== lease) throw stale();
  core.sql.exec("DELETE FROM calls WHERE key = ?", key);
  core.answers.wake(k, null);
  return ok(core);
}

/**
 * Signed. Clear AI data: every call goes (the answers and the leases held, whose puts the new generation refuses anyway)
 * and the generation advances in one transaction, against the one the device saw; whoever waits hears `free`.
 */
export function clear(core: Core, call: ShareCall): ShareReply {
  const body = call.body as { epoch: number; gen: number };
  requireMember(core, call.installId);
  requireEpoch(core, body.epoch);
  if (body.gen !== core.meta.num("gen")) throw stale();
  core.storage.transactionSync(() => {
    core.sql.exec("DELETE FROM calls");
    core.meta.set("answer_bytes", 0);
    core.meta.set("gen", body.gen + 1);
  });
  core.answers.wakeAll(null);
  return ok(core);
}

/** a device that leaves (removed, signed out): its leases go, and whoever waits on them claims again */
export function dropLeases(core: Core, installId: string): string[] {
  // live leases are few: a range on calls_held_until, never a scan of the answers
  const keys = core.sql.exec<{ key: ArrayBuffer }>("SELECT key FROM calls WHERE state = 0 AND until > ? AND holder = ?", core.now(), installId).toArray();
  for (const r of keys) core.sql.exec("DELETE FROM calls WHERE key = ?", r.key);
  return keys.map((r) => b64(r.key));
}
