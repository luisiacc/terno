/**
 * Plan 320, the one-code design (A): a device without a session joins with the code a member shows, and that commit signs
 * it in. Its join is asked with the sign-in code it was mailed (`preJoin`, from the Worker once the mail went), bound to
 * that challenge; with its install credential it reaches only that join and that join's pairing (`preCall`); the
 * member's signed commit leaves a grant, bound to the install, pairing, epoch and challenge, which the device exchanges
 * once for a session (`grantSession`). Nothing here hands anything over: `R` still only passes through CPace.
 */
import type { DeviceRoute } from "@terno/cloud-protocol";
import { Refusal } from "../http";
import { epochOf, initialized, isMember, ok, pairingGone, type Core, type ShareCall, type ShareReply } from "./core";
import { askPre, cancelPre, preJoinRecord } from "./joins";
import * as pairing from "./pairing";

/** a grant lives this long after the commit: the device's exchange, retried after a lost answer or a restart */
export const GRANT_MS = 10 * 60_000;

interface Grant {
  installN: string;
  pairingId: string;
  epoch: number;
  challengeId: string;
  until: number;
  /** the session's hash, fixed by the first exchange: only that one again succeeds */
  tokenHash?: string;
}

const grantKey = (joinId: string) => `grant:${joinId}`;
/** meta keys between these are grants */
const GRANTS = ["grant:", "grant;"] as const;

export function saveGrant(core: Core, joinId: string, g: Grant): void {
  core.meta.set(grantKey(joinId), JSON.stringify(g));
  core.armAlarm();
}

function grantOf(core: Core, joinId: string): Grant | null {
  const raw = core.meta.get(grantKey(joinId));
  const g = raw ? (JSON.parse(raw) as Grant) : null;
  return g && g.until > core.now() ? g : null;
}

function grants(core: Core): { k: string; g: Grant }[] {
  return core.sql
    .exec<{ k: string; v: string }>("SELECT k, v FROM meta WHERE k >= ? AND k < ?", ...GRANTS)
    .toArray()
    .map((r) => ({ k: r.k, g: JSON.parse(r.v) as Grant }));
}

/** a device leaving (removed, unpaired): a grant it never exchanged goes with it */
export function dropGrantsOf(core: Core, installId: string): void {
  for (const { k, g } of grants(core)) if (g.installN === installId) core.meta.del(k);
}

/** a new epoch: every grant was for the old one */
export function dropAllGrants(core: Core): void {
  core.sql.exec("DELETE FROM meta WHERE k >= ? AND k < ?", ...GRANTS);
}

/** the alarm's sweep (true: some are still live) */
export function sweepGrants(core: Core, now: number): boolean {
  let left = false;
  for (const { k, g } of grants(core)) {
    if (g.until <= now) core.meta.del(k);
    else left = true;
  }
  return left;
}

export interface PreJoinArgs {
  installId: string;
  joinId: string;
  nN: string;
  challengeId: string;
  /** the challenge's `created_at`: with its id, the order of the install's sends */
  challengeAt: number;
  /** the code's expiry: the join lives as long */
  until: number;
}

/** `preJoin` (the Worker, after a sign-in code with `device` went out): nothing unless the account is set up */
export function preJoin(core: Core, a: PreJoinArgs): void {
  if (!initialized(core) || a.until <= core.now()) return;
  askPre(core, a);
}

/** the routes a device without a session reaches, for its own pre-session join only (the critique of A, 4, 7) */
export function preCall(core: Core, call: ShareCall & { pre: { joinId: string } }): ShareReply | Promise<ShareReply> {
  const joinId = call.pre.joinId;
  const body = call.body as { joinId?: string; pairingId?: string; nN?: string };
  switch (call.route as DeviceRoute) {
    case "join/cancel":
      // the same answer whatever there was to cancel (the critique of A, 2): it tells nothing about the address
      if (body.joinId === joinId) cancelPre(core, call.installId, joinId);
      return ok(core);
    case "pair/join": {
      // only the join this device asked, with the nonce it asked with (the critique of A, 6)
      const j = preJoinRecord(core, joinId);
      if (body.joinId !== joinId || !j || j.installN !== call.installId || j.nN !== body.nN) throw pairingGone();
      return pairing.join(core, call);
    }
    case "pair/msg":
    case "pair/wait":
    case "pair/cancel": {
      // that join's pairing only; after the commit, its grant still lets the device read it (the sealed root)
      const p = body.pairingId !== undefined ? pairing.joinOfPairing(core, body.pairingId) : null;
      const bound = preJoinRecord(core, joinId)?.installN === call.installId || grantOf(core, joinId)?.installN === call.installId;
      if (!p || p.joinId !== joinId || !p.pre || !bound) throw pairingGone();
      return call.route === "pair/msg" ? pairing.message(core, call) : call.route === "pair/wait" ? pairing.wait(core, call) : pairing.cancel(core, call);
    }
  }
  throw new Refusal("bad_request", 400);
}

/**
 * `grantSession` (the Worker's `/v1/auth/device`): the device's grant, while it's still a device of this epoch. The
 * first exchange fixes the session's hash; only that one again succeeds. The challenge the join was bound to, for the
 * Worker's one winner.
 */
export function grantSession(core: Core, a: { installId: string; joinId: string; tokenHash: string }): { challengeId: string } {
  const g = grantOf(core, a.joinId);
  if (!g || g.installN !== a.installId || g.epoch !== epochOf(core) || !isMember(core, a.installId)) throw new Refusal("code_invalid", 400);
  if (g.tokenHash !== undefined && g.tokenHash !== a.tokenHash) throw new Refusal("code_invalid", 400);
  if (g.tokenHash === undefined) saveGrant(core, a.joinId, { ...g, tokenHash: a.tokenHash });
  return { challengeId: g.challengeId };
}

/**
 * After the Worker inserted the exchange's session: the grant and the device still stand. A removal (or a new epoch)
 * that ran between the grant's check and the insert has dropped it, and its own session revocation may have finished
 * before the insert, so the Worker revokes the session it just made (the Codex review, 2).
 */
export function grantStands(core: Core, a: { installId: string; joinId: string; tokenHash: string }): boolean {
  const g = grantOf(core, a.joinId);
  return !!g && g.installN === a.installId && g.tokenHash === a.tokenHash && g.epoch === epochOf(core) && isMember(core, a.installId);
}
