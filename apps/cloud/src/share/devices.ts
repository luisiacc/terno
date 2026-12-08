/**
 * Plan 320 §4.4: the devices of the current epoch, removing one, and starting a new epoch (Remove with "It was lost or
 * stolen", and Start over). An epoch change deletes every record, seeded mark, answer and open pairing in one
 * transaction and re-keys `homes`; it's idempotent on its verify key, as the bootstrap is. The request that starts one
 * is signed under the key it registers, checked before any of this runs (`AccountShare.verify`, the post-quantum
 * review's A4): a key its sender can't sign with would leave the epoch with no device able to write.
 */
import { DEVICES_MAX } from "@terno/cloud-protocol";
import { Refusal } from "../http";
import { dropLeases } from "./calls";
import { epochOf, initialized, isMember, notMember, ok, requireMember, requireStepUp, stale, type Core, type ShareCall, type ShareReply } from "./core";
import { releaseHomesOf, rekeyHomes } from "./homes";
import { endPairingsOf } from "./pairing";

interface DeviceRow extends Record<string, SqlStorageValue> {
  install_id: string;
  added_at: number;
  seen_at: number | null;
}

/** Members see every device; a non-member with step-up sees only when each was added and last seen. */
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
  if (body.lostOrStolen) return startEpoch(core, call.installId, body.lostOrStolen);
  core.storage.transactionSync(() => {
    core.sql.exec("DELETE FROM devices WHERE install_id = ?", body.installId);
    leave(core, body.installId);
  });
  return ok(core);
}

/** A member, or a non-member with step-up (a stolen session can't get the code): a new epoch with this device alone. */
export function startOver(core: Core, call: ShareCall): ShareReply {
  requireStepUp(call);
  return startEpoch(core, call.installId, call.body as NewEpoch);
}

const repeatOf = (core: Core, installId: string, e: NewEpoch) => e.epoch === epochOf(core) && core.meta.get("verify_key") === e.verifyKey && isMember(core, installId);

function startEpoch(core: Core, installId: string, e: NewEpoch): ShareReply {
  if (repeatOf(core, installId, e)) return ok(core);
  // the device names the epoch it starts (and stored its key under that name before the call)
  if (e.epoch !== epochOf(core) + 1) throw stale();
  const now = core.now();
  core.storage.transactionSync(() => {
    // record ids are keyed by the old `R`: none could be opened or matched again
    core.sql.exec("DELETE FROM records");
    core.sql.exec("DELETE FROM meta WHERE k >= 'seeded:' AND k < 'seeded;'");
    core.sql.exec("DELETE FROM calls");
    core.sql.exec("DELETE FROM pairings");
    core.sql.exec("DELETE FROM devices");
    core.sql.exec("INSERT INTO devices (install_id, epoch, added_at, seen_at) VALUES (?, ?, ?, ?)", installId, e.epoch, now, now);
    rekeyHomes(core, e.homes ?? []);
    for (const [k, v] of [["records", 0], ["record_bytes", 0], ["answer_bytes", 0], ["epoch", e.epoch], ["verify_key", e.verifyKey], ["initialized", 1]] as const) core.meta.set(k, v);
  });
  // whoever waited on an answer or a pairing hears it's gone
  core.answers.wakeAll(null);
  core.pairs.wakeAll(null);
  return ok(core);
}

/** a device leaving: its leases and pairings end (their waiters hear it), its homes stay for take-over */
function leave(core: Core, installId: string): void {
  for (const key of dropLeases(core, installId)) core.answers.wake(key, null);
  endPairingsOf(core, installId);
}

/** Signing out with `unpair`: the device leaves the epoch and releases its homes (no Pro needed). */
export function unpair(core: Core, installId: string): void {
  core.storage.transactionSync(() => {
    core.sql.exec("DELETE FROM devices WHERE install_id = ?", installId);
    releaseHomesOf(core, installId);
    leave(core, installId);
  });
}
