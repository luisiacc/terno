/**
 * Plan 320, the one-code design (A), as the Worker sees it: a new device without the Pro mailbox types one code. With
 * its sign-in code (`POST /v1/auth/code { device }`) it asks a code join of the address's account (made after the mail
 * went, so the answer and its time are the same either way); with its install credential it reaches only that join and
 * that join's pairing (`/v1/auth/device/<route>`); once a member's signed commit admits it, it exchanges the grant that
 * commit left for a session (`POST /v1/auth/device`). End-to-end encryption holds: Terno's server never has the code,
 * and `R` only passes through CPace between the two devices.
 */
import { CODE_TTL_MS, deviceCallRequest, deviceSessionRequest, SESSION_TTL_MS, SHARE_BODY_MAX_BYTES, type DeviceRoute, type SessionResponse } from "@terno/cloud-protocol";
import { requireInstall } from "./auth";
import type { SubscriptionRow } from "./billing";
import { joinHints } from "./codes";
import type { Ctx } from "./context";
import { sha256 } from "./crypto";
import { sandboxTaken } from "./apple/state";
import { choosePro } from "./eligibility";
import { json, readCapped, readJson, Refusal } from "./http";
import type { ShareReply } from "./share/core";
import { endSessions, SHARE_REQUESTS, shareObject } from "./share/routes";

/**
 * The proven account at `email` that has Pro and its share object (null: none of those, and the caller answers as it would
 * for an address with no account at all)
 */
async function sharedAccount(c: Ctx, email: string): Promise<string | null> {
  const db = c.env.DB;
  const [account, subs] = await db.batch([
    db.prepare("SELECT a.id FROM accounts a JOIN share_objects s ON s.account_id = a.id WHERE a.email = ?1").bind(email),
    db.prepare("SELECT * FROM subscriptions WHERE account_id = (SELECT id FROM accounts WHERE email = ?1)").bind(email),
  ]);
  const id = (account!.results[0] as { id: string } | undefined)?.id;
  return id && choosePro(subs!.results as SubscriptionRow[], c.now, { sandbox: sandboxTaken(c.env) }) !== null ? id : null;
}

/**
 * The install sent a sign-in code to `email` lately (the code's life, then a grant's): every install route needs one
 * before it looks the address up at all, so a probe of whether an address has syncing set up costs a send (its limits)
 * and lands in that mailbox (the Codex review, 3: without it, the work done before the answer differed by address)
 */
const DEVICE_WINDOW_MS = CODE_TTL_MS + 10 * 60_000;
async function sentLately(c: Ctx, installId: string, email: string): Promise<boolean> {
  return !!(await c.env.DB.prepare("SELECT 1 FROM email_challenges WHERE install_id = ? AND email = ? AND created_at > ? LIMIT 1").bind(installId, email, c.now - DEVICE_WINDOW_MS).first());
}

/**
 * After a sign-in code with `device` went out (`waitUntil`, after the answer): the account's object asks the pre-session
 * join, bound to that challenge. Nothing for an address without a set-up Pro account; a failure leaves the email code.
 */
export async function preJoinAfterSend(c: Ctx, a: { email: string; installId: string; joinId: string; nN: string; challengeId: string; until: number }): Promise<void> {
  try {
    const accountId = await sharedAccount(c, a.email);
    if (!accountId) return;
    await shareObject(c.env, accountId).preJoin({ installId: a.installId, joinId: a.joinId, nN: a.nN, challengeId: a.challengeId, challengeAt: c.now, until: a.until });
  } catch {
    c.notes.push("pre_join_failed");
  }
}

/** a share answer as a device without a session gets it: the server's time, nothing of the account (the critique of A, 7) */
function blank(body: unknown, time: number): Record<string, unknown> {
  const { gen: _g, seq: _s, epoch: _e, devicesRev: _d, joins: _j, ...rest } = (body ?? {}) as Record<string, unknown>;
  return { ...rest, time: typeof rest.time === "number" ? rest.time : time, gen: 0, seq: 0, epoch: 0 };
}

/** `POST /v1/auth/device/<route>` (install): `{ email, joinId, body }`, for the pre-session join `joinId` only */
export async function deviceCall(c: Ctx, route: DeviceRoute): Promise<Response> {
  const { installId } = await requireInstall(c);
  const raw = new TextDecoder().decode(await readCapped(c.req, SHARE_BODY_MAX_BYTES));
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Refusal("bad_request", 400);
  }
  const outer = deviceCallRequest.safeParse(value);
  if (!outer.success) throw new Refusal("bad_request", 400);
  const inner = SHARE_REQUESTS[route].safeParse(outer.data.body);
  if (!inner.success) throw new Refusal("bad_request", 400);
  const accountId = (await sentLately(c, installId, outer.data.email)) ? await sharedAccount(c, outer.data.email) : null;
  // the device's own cancel answers the same whatever there was (the critique of A, 2)
  if (route === "join/cancel") {
    if (accountId) await shareObject(c.env, accountId).call({ route, installId, stepUp: false, body: inner.data, pre: { joinId: outer.data.joinId } });
    return json(blank({}, c.now));
  }
  // an address with no set-up Pro account answers as a code that ran out
  if (!accountId) throw new Refusal("pairing_gone", 404);
  const reply = (await shareObject(c.env, accountId).call({ route, installId, stepUp: false, body: inner.data, pre: { joinId: outer.data.joinId } })) as ShareReply;
  if (reply.status !== 200) return json(reply.body, reply.status);
  // CPace binds the account: the device learns its id once a member shows it a code (the critique of A, 6)
  return json({ ...blank(reply.body, c.now), ...(route === "pair/join" ? { accountId } : {}) });
}

/**
 * `POST /v1/auth/device` (install): the grant a member's commit left, for a session. The session is the device's own
 * token, kept by it before asking; only its hash is stored. One winner (the critique of A, 9): the challenge the join was
 * bound to is marked used by this device's token in the batch that inserts the session, under that mark; the same token
 * again is the same success while its session lives; an email code that won first refuses it (the device has that
 * session already). Every refusal is `code_invalid`.
 */
export async function deviceSession(c: Ctx): Promise<Response> {
  const { installId } = await requireInstall(c);
  const { email, joinId, token } = await readJson(c.req, deviceSessionRequest);
  const accountId = (await sentLately(c, installId, email)) ? await sharedAccount(c, email) : null;
  if (!accountId) throw new Refusal("code_invalid", 400);
  const tokenHash = await sha256(token);
  const grant = (await shareObject(c.env, accountId).grantSession({ installId, joinId, tokenHash })) as { challengeId: string } | { refused: string };
  if ("refused" in grant) throw new Refusal("code_invalid", 400);
  const db = c.env.DB;
  const mark = `device:${tokenHash}`;
  const ours = "EXISTS (SELECT 1 FROM email_challenges WHERE id = ?2 AND used_by = ?3)";
  const [, , live] = await db.batch([
    db.prepare("UPDATE email_challenges SET used_at = ?1, used_by = ?3 WHERE id = ?2 AND install_id = ?4 AND email = ?5 AND used_at IS NULL").bind(c.now, grant.challengeId, mark, installId, email),
    db
      .prepare(`INSERT INTO sessions (token_hash, account_id, install_id, created_at, used_at, expires_at) SELECT ?4, ?5, ?6, ?1, ?1, ?7 WHERE ${ours} ON CONFLICT(token_hash) DO NOTHING`)
      .bind(c.now, grant.challengeId, mark, tokenHash, accountId, installId, c.now + SESSION_TTL_MS),
    db.prepare(`SELECT account_id, install_id FROM sessions WHERE token_hash = ?4 AND revoked_at IS NULL AND expires_at > ?1 AND ${ours}`).bind(c.now, grant.challengeId, mark, tokenHash),
  ]);
  const row = live!.results[0] as { account_id: string; install_id: string } | undefined;
  if (!row || row.account_id !== accountId || row.install_id !== installId) throw new Refusal("code_invalid", 400);
  // a removal between the grant's check and the insert: its revocation may have run first, so this one goes now
  if (!(await shareObject(c.env, accountId).grantStands({ installId, joinId, tokenHash }))) {
    await endSessions(db, accountId, { installId }, c.now);
    throw new Refusal("code_invalid", 400);
  }
  return json({ session: token, accountId, email, ...(await joinHints(c, accountId, installId)) } satisfies SessionResponse);
}
