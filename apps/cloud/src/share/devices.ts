/**
 * Plan 320 §4.4: the devices of the current epoch, removing one, and starting a new epoch (Remove with "It was lost or
 * stolen", and Start over). An epoch change deletes every record, seeded mark, answer and open pairing in one
 * transaction and re-keys `homes`; it's idempotent on its verify key, as the bootstrap is. The request that starts one
 * is signed under the key it registers, checked before any of this runs (`AccountShare.verify`, the post-quantum
 * review's A4): a key its sender can't sign with would leave the epoch with no device able to write.
 */
import { DEVICES_MAX, RECOVERY_LOCK_MS } from "@terno/cloud-protocol";
import { Refusal } from "../http";
import { dropLeases } from "./calls";
import { epochOf, initialized, isMember, multipleDevices, notMember, ok, requireMember, requireStepUp, stale, type Core, type ShareCall, type ShareReply } from "./core";
import { releaseHomesOf, rekeyHomes } from "./homes";
import { addedSince, endAllJoins, endJoinsOf, noteAdded } from "./joins";
import { endPairingsOf } from "./pairing";

interface DeviceRow extends Record<string, SqlStorageValue> {
  install_id: string;
  added_at: number;
  seen_at: number | null;
}

/**
 * Members see every device and the added events after their `since` (§4.7 item 7, A1); a non-member with step-up sees
 * only when each was added and last seen.
 */
export function listDevices(core: Core, call: ShareCall): ShareReply {
  if (!initialized(core)) return ok(core, { member: false, initialized: false, devices: [] });
  const member = isMember(core, call.installId);
  if (member) requireMember(core, call.installId);
  else if (!call.stepUp) throw notMember(core);
  const rows = core.sql.exec<DeviceRow>("SELECT install_id, added_at, seen_at FROM devices WHERE epoch = ? ORDER BY added_at LIMIT ?", epochOf(core), DEVICES_MAX).toArray();
  return ok(core, {
    member,
    initialized: true,
    devices: rows.map((r) => ({ ...(member ? { installId: r.install_id } : {}), addedAt: r.added_at, seenAt: r.seen_at })),
    ...(member ? { added: addedSince(core, (call.body as { since?: number }).since ?? 0) } : {}),
  });
}

type NewEpoch = { epoch: number; verifyKey: string; homes?: { from: string; to: string }[] };

/** A member with step-up. Plain removal keeps the epoch (the server refuses the device from now on); `lostOrStolen` changes the key. */
export function removeDevice(core: Core, call: ShareCall): ShareReply {
  const body = call.body as { installId: string; lostOrStolen?: NewEpoch };
  requireStepUp(call);
  // a repeat of a lost-or-stolen removal: the remover is the new epoch's only member, the other already gone
  if (body.lostOrStolen && repeatOf(core, call.installId, body.lostOrStolen)) return ok(core);
  requireMember(core, call.installId);
  if (body.installId === call.installId) throw new Refusal("bad_request", 400);
  if (body.lostOrStolen) return startEpoch(core, call.installId, body.lostOrStolen, { removed: body.installId });
  core.storage.transactionSync(() => {
    core.sql.exec("DELETE FROM devices WHERE install_id = ?", body.installId);
    // a member removed it: it's no longer one of the replaced epoch's devices the lock lets back in (G1)
    for (const k of ["prev_members", "prev_epoch"]) core.meta.set(k, JSON.stringify(listOf(core, k).filter((id) => id !== body.installId)));
    leave(core, body.installId);
  });
  return ok(core);
}

const listOf = (core: Core, k: string): string[] => JSON.parse(core.meta.get(k) ?? "[]") as string[];

/**
 * A member, or a non-member with step-up (a stolen session can't get the code): a new epoch with this device alone. Not
 * a non-member while the recovery lock holds (§4.7 item 8, the design review's A2): a removed Mac that still reads the
 * mailbox can't take the next root and have honest devices rejoin under it. The Worker ends every other session.
 */
export function startOver(core: Core, call: ShareCall): ShareReply {
  requireStepUp(call);
  const e = call.body as NewEpoch;
  const lock = core.meta.num("lock_until");
  // a lock a member set (its lost-or-stolen removal or its own Start over); one a non-member's Start over set doesn't
  // hold the next non-member back, so a mailbox reader that started over can't lock the person out (the simulation)
  // nor a device of the epoch it replaced (not removed): a mailbox reader that joined and then started over as a member
  // can't lock the person's own devices out of taking it back (the join simulation's last finding)
  const before = listOf(core, "prev_epoch");
  if (!repeatOf(core, call.installId, e) && !isMember(core, call.installId) && !before.includes(call.installId) && lock > core.now() && core.meta.get("lock_by_member") === "1") throw new Refusal("locked", 403, lock);
  return startEpoch(core, call.installId, e, null);
}

const repeatOf = (core: Core, installId: string, e: NewEpoch) => e.epoch === epochOf(core) && core.meta.get("verify_key") === e.verifyKey && isMember(core, installId);

/**
 * `lostOrStolen` (the device removed): the previous epoch's other members rejoin through the mailbox during the lock;
 * null (Start over): no one is exempt (§4.7 item 8).
 */
function startEpoch(core: Core, installId: string, e: NewEpoch, lostOrStolen: { removed: string } | null): ShareReply {
  if (repeatOf(core, installId, e)) return ok(core);
  // the device names the epoch it starts (and stored its key under that name before the call)
  if (e.epoch !== epochOf(core) + 1) throw stale();
  const now = core.now();
  const byMember = isMember(core, installId);
  // the replaced epoch's other devices (the removed one never): they may start over again during the lock; only after a
  // lost-or-stolen removal do they also rejoin through the mailbox without a code
  const replaced = core.sql.exec<{ install_id: string }>("SELECT install_id FROM devices WHERE epoch = ? AND install_id NOT IN (?, ?) LIMIT ?", epochOf(core), installId, lostOrStolen?.removed ?? "", DEVICES_MAX).toArray().map((r) => r.install_id);
  const previous = lostOrStolen ? replaced : [];
  // a lock in force (the code review, G1): a second Start over keeps the epochs the first replaced (a mailbox reader
  // starting over twice, the second time as the sole member, would otherwise lock out the devices it replaced first),
  // and a sole member replacing itself never turns a non-member's lock into a member's
  const lockHeld = core.meta.num("lock_until") > now;
  const sole = byMember && replaced.length === 0;
  const epochs = lockHeld ? [...new Set([...listOf(core, "prev_epoch"), ...replaced])].filter((id) => id !== installId && id !== lostOrStolen?.removed).slice(0, DEVICES_MAX) : replaced;
  const lockByMember = lockHeld && sole ? core.meta.get("lock_by_member") === "1" : byMember;
  core.storage.transactionSync(() => {
    // record ids are keyed by the old `R`: none could be opened or matched again
    core.sql.exec("DELETE FROM records");
    core.sql.exec("DELETE FROM meta WHERE k >= 'seeded:' AND k < 'seeded;'");
    core.sql.exec("DELETE FROM calls");
    core.sql.exec("DELETE FROM pairings");
    core.sql.exec("DELETE FROM phones");
    core.sql.exec("DELETE FROM mail_events");
    core.meta.del("mail_renew");
    core.sql.exec("DELETE FROM devices");
    core.sql.exec("INSERT INTO devices (install_id, epoch, added_at, seen_at) VALUES (?, ?, ?, ?)", installId, e.epoch, now, now);
    rekeyHomes(core, e.homes ?? []);
    endAllJoins(core);
    for (const [k, v] of [["records", 0], ["record_bytes", 0], ["cal_records", 0], ["cal_bytes", 0], ["answer_bytes", 0], ["epoch", e.epoch], ["verify_key", e.verifyKey], ["initialized", 1], ["lock_until", now + RECOVERY_LOCK_MS], ["lock_by_member", lockByMember ? 1 : 0], ["prev_members", JSON.stringify(previous)], ["prev_epoch", JSON.stringify(epochs)]] as const) core.meta.set(k, v);
    // the starter holds the new root: its own event (its baseline when it next lists)
    noteAdded(core, installId, now);
  });
  // whoever waited on an answer or a pairing hears it's gone
  core.answers.wakeAll(null);
  core.pairs.wakeAll(null);
  return ok(core);
}

/** a device leaving: its leases, pairings and joins end (their waiters hear it), its homes stay for take-over */
function leave(core: Core, installId: string): void {
  if (multipleDevices(core)) core.sql.exec("DELETE FROM phones WHERE install = ?", installId);
  else core.sql.exec("DELETE FROM phones");
  core.membershipChanged();
  for (const key of dropLeases(core, installId)) core.answers.wake(key, null);
  endPairingsOf(core, installId);
  endJoinsOf(core, installId);
}

/** Signing out with `unpair`: the device leaves the epoch and releases its homes (no Pro needed). */
export function unpair(core: Core, installId: string): void {
  core.storage.transactionSync(() => {
    core.sql.exec("DELETE FROM devices WHERE install_id = ?", installId);
    releaseHomesOf(core, installId);
    leave(core, installId);
  });
}
