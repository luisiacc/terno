/**
 * Plan 371 §2: the at-most-once claim on a shared scheduled send. One small row per send, keyed by its random id, that
 * only moves forward: scheduled ─claim→ claimed(install, attempt) ─report→ sent | given back; cancelled from scheduled
 * alone. A claim is granted at or after the send's time on the object's clock, for its revision, to a member, once; the
 * same install and attempt is granted again while it holds the claim (a lost answer). A claim with no report for
 * SEND_CLAIM_LAPSE_MS reads as unknown and is never granted again; its holder may still report (revision 4). The rows
 * survive a new epoch (revision 2) and are swept SENDS_KEEP_MS after their time, claim or outcome. The object never sees
 * the message: only the times and the state, and the outcome sealed under the epoch's key (revision 7).
 *
 * Astra's review: `local` is its scheduling device taking it back to send alone, from scheduled alone, so a cancel made
 * on another device is never undone by it (4); and a first put SENDS_KEEP_MS after the send's id was minted is answered
 * `expired`, never kept, since a row swept by then can't be told from one never put (1).
 */
import { SEND_CLAIM_LAPSE_MS, SENDS_KEEP_MS, type SendState, type SendView } from "@terno/cloud-protocol";
import { Refusal } from "../http";
import { b64, blob, ok, requireEpoch, requireMember, stale, type Core, type ShareCall, type ShareReply } from "./core";

const SCHEDULED = 0;
const CLAIMED = 1;
const SENT = 2;
const GIVEN_BACK = 3;
const CANCELLED = 4;
const LOCAL = 5;

interface SendRow extends Record<string, SqlStorageValue> {
  id: string;
  revision: number;
  send_at: number;
  state: number;
  holder: string | null;
  attempt: string | null;
  claimed_at: number | null;
  sealed: ArrayBuffer | null;
  sweep_at: number;
}

const COLUMNS = "id, revision, send_at, state, holder, attempt, claimed_at, sealed, sweep_at";

const rowOf = (core: Core, id: string): SendRow | undefined => core.sql.exec<SendRow>(`SELECT ${COLUMNS} FROM sends WHERE id = ?`, id).toArray()[0];

/** the state a device reads: a claim past its lapse is `unknown` */
function stateOf(row: SendRow, now: number): SendState {
  switch (row.state) {
    case SCHEDULED:
      return "scheduled";
    case CLAIMED:
      return now - (row.claimed_at ?? 0) >= SEND_CLAIM_LAPSE_MS ? "unknown" : "claimed";
    case SENT:
      return "sent";
    case GIVEN_BACK:
      return "givenBack";
    case LOCAL:
      return "local";
    default:
      return "cancelled";
  }
}

const viewOf = (row: SendRow, now: number): SendView => ({
  sendId: row.id,
  revision: row.revision,
  sendAt: row.send_at,
  state: stateOf(row, now),
  holder: row.holder,
  ...(row.state === CLAIMED && row.claimed_at !== null ? { claimedAt: row.claimed_at } : {}),
  ...(row.sealed ? { sealed: b64(row.sealed) } : {}),
});

/**
 * Signed. A put while scheduled and not older (a first one only within SENDS_KEEP_MS of its id); a cancel from scheduled
 * (kept before any put, so a late put can't revive it); its scheduling device's `local` from scheduled.
 */
export function setSend(core: Core, call: ShareCall): ShareReply {
  const body = call.body as { op: "put"; epoch: number; sendId: string; revision: number; sendAt: number; mintedAt: number } | { op: "local"; epoch: number; sendId: string; mintedAt: number } | { op: "cancel"; epoch: number; sendId: string };
  requireMember(core, call.installId);
  requireEpoch(core, body.epoch);
  const now = core.now();
  const row = rowOf(core, body.sendId);
  // its row may have been swept by now: never made again (the device reads it as unsure)
  if (!row && body.op !== "cancel" && now - body.mintedAt >= SENDS_KEEP_MS) {
    return ok(core, { send: { sendId: body.sendId, revision: body.op === "put" ? body.revision : 0, sendAt: body.op === "put" ? body.sendAt : now, state: "expired", holder: null }, applied: false });
  }
  let applied = false;
  if (body.op === "put") {
    if (!row) {
      core.sql.exec(`INSERT INTO sends (${COLUMNS}) VALUES (?, ?, ?, ${SCHEDULED}, NULL, NULL, NULL, NULL, ?)`, body.sendId, body.revision, body.sendAt, Math.max(now, body.sendAt) + SENDS_KEEP_MS);
      applied = true;
    } else if (row.state === SCHEDULED && body.revision > row.revision) {
      core.sql.exec("UPDATE sends SET revision = ?, send_at = ?, sweep_at = ? WHERE id = ?", body.revision, body.sendAt, Math.max(now, body.sendAt) + SENDS_KEEP_MS, body.sendId);
      applied = true;
    } else applied = row.state === SCHEDULED && body.revision === row.revision && body.sendAt === row.send_at;
  } else if (body.op === "local") {
    // never put: nobody else can claim it, and a cancel coming later finds it taken
    if (!row) core.sql.exec(`INSERT INTO sends (${COLUMNS}) VALUES (?, 0, ?, ${LOCAL}, ?, NULL, NULL, NULL, ?)`, body.sendId, now, call.installId, now + SENDS_KEEP_MS);
    else if (row.state === SCHEDULED) core.sql.exec(`UPDATE sends SET state = ${LOCAL}, holder = ?, sweep_at = ? WHERE id = ?`, call.installId, Math.max(now, row.send_at) + SENDS_KEEP_MS, body.sendId);
    applied = !row || row.state === SCHEDULED || (row.state === LOCAL && row.holder === call.installId);
  } else if (!row) {
    core.sql.exec(`INSERT INTO sends (${COLUMNS}) VALUES (?, 0, ?, ${CANCELLED}, NULL, NULL, NULL, NULL, ?)`, body.sendId, now, now + SENDS_KEEP_MS);
    applied = true;
  } else if (row.state === SCHEDULED) {
    core.sql.exec(`UPDATE sends SET state = ${CANCELLED}, sweep_at = ? WHERE id = ?`, now + SENDS_KEEP_MS, body.sendId);
    applied = true;
  } else applied = row.state === CANCELLED;
  if (applied) core.armAlarm();
  return ok(core, { send: viewOf(rowOf(core, body.sendId)!, now), applied });
}

/** Signed. At most once: granted from scheduled alone, at or after its time, for its revision; the holder's own repeat again. */
export function claimSend(core: Core, call: ShareCall): ShareReply {
  const body = call.body as { epoch: number; sendId: string; revision: number; attempt: string };
  requireMember(core, call.installId);
  requireEpoch(core, body.epoch);
  const now = core.now();
  const row = rowOf(core, body.sendId);
  if (!row) return ok(core, { result: "gone" });
  if (row.state === CLAIMED && row.holder === call.installId && row.attempt === body.attempt) return ok(core, { result: "granted" });
  if (row.state !== SCHEDULED || row.revision !== body.revision) return ok(core, { result: "refused", send: viewOf(row, now) });
  if (now < row.send_at) return ok(core, { result: "early", sendAt: row.send_at });
  core.sql.exec(`UPDATE sends SET state = ${CLAIMED}, holder = ?, attempt = ?, claimed_at = ?, sweep_at = ? WHERE id = ?`, call.installId, body.attempt, now, now + SENDS_KEEP_MS, body.sendId);
  core.armAlarm();
  return ok(core, { result: "granted" });
}

/** Signed, free. The holder's outcome, from claimed or unknown; the same outcome again is the same success. */
export function reportSend(core: Core, call: ShareCall): ShareReply {
  const body = call.body as { epoch: number; sendId: string; attempt: string; outcome: "sent" | "givenBack"; sealed: string };
  requireMember(core, call.installId);
  requireEpoch(core, body.epoch);
  const now = core.now();
  const row = rowOf(core, body.sendId);
  if (!row) throw new Refusal("not_found", 404);
  if (row.holder !== call.installId || row.attempt !== body.attempt) throw stale();
  const state = body.outcome === "sent" ? SENT : GIVEN_BACK;
  if (row.state === CLAIMED) core.sql.exec("UPDATE sends SET state = ?, sealed = ?, sweep_at = ? WHERE id = ?", state, blob(body.sealed), now + SENDS_KEEP_MS, body.sendId);
  else if (row.state !== state) throw stale();
  return ok(core, { send: viewOf(rowOf(core, body.sendId)!, now) });
}

/** Signed, free: the sends named, as kept (each a primary-key read). */
export function sendStatus(core: Core, call: ShareCall): ShareReply {
  const body = call.body as { epoch: number; sendIds: string[] };
  requireMember(core, call.installId);
  requireEpoch(core, body.epoch);
  const now = core.now();
  const sends = [...new Set(body.sendIds)].flatMap((id) => {
    const row = rowOf(core, id);
    return row ? [viewOf(row, now)] : [];
  });
  return ok(core, { sends });
}

/** the alarm's page: rows past their keeping (each finished, lapsed or long past its time); how many went */
export function sweepSends(core: Core, now: number, page: number): number {
  return core.sql.exec("DELETE FROM sends WHERE id IN (SELECT id FROM sends WHERE sweep_at <= ? ORDER BY sweep_at LIMIT ?) RETURNING 1 AS n", now, page).toArray().length;
}
