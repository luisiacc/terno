/**
 * Plan 320 §3.4: the Worker's side of `/v1/share/*`. One D1 round trip reads the session (its account and install,
 * never the body's), its step-up, the account's subscriptions (Pro from the rows as stored, as the relay reads them,
 * never Creem) and its `share_objects` row; a request for an account with no object but the bootstrap is answered
 * `410 share_gone` without waking one. The object checks membership, step-up and signatures itself.
 */
import {
  alertRequest,
  bootstrapRequest,
  callsClaimRequest,
  callsLookupRequest,
  callsPutRequest,
  callsReleaseRequest,
  callsWaitRequest,
  devicesListRequest,
  devicesRemoveRequest,
  homesSetRequest,
  joinAnswerRequest,
  joinAskRequest,
  joinCancelRequest,
  joinDeclineRequest,
  joinDoneRequest,
  joinPendingRequest,
  joinWaitRequest,
  KNOCK_WINDOW_MS,
  pairCancelRequest,
  pairCodeRequest,
  pairCommitRequest,
  pairJoinRequest,
  pairMsgRequest,
  pairOpenRequest,
  pairWaitRequest,
  PUSH_MAX_BYTES,
  recordsPullRequest,
  recordsPushRequest,
  sendsClaimRequest,
  sendsReportRequest,
  sendsSetRequest,
  sendsStatusRequest,
  SEED_PUSH_MAX_BYTES,
  SHARE_BODY_MAX_BYTES,
  SHARE_NEW_KEY_ROUTES,
  SHARE_SIG_HEADER,
  SHARE_SIGNED_ROUTES,
  shareClearRequest,
  startOverRequest,
  STEP_UP_MS,
  type ShareRoute,
} from "@terno/cloud-protocol";
import { LIVE_SESSION, sessionHash, slide, unauthorized } from "../auth";
import type { SubscriptionRow } from "../billing";
import type { Ctx } from "../context";
import { sandboxTaken } from "../apple/state";
import { choosePro } from "../eligibility";
import type { Env } from "../env";
import { json, readCapped, Refusal } from "../http";
import { DAY, type ShareCall, type ShareReply } from "./core";

interface Schema {
  safeParse(value: unknown): { success: true; data: unknown } | { success: false };
}

export const SHARE_REQUESTS: Readonly<Record<ShareRoute, Schema>> = {
  "calls/lookup": callsLookupRequest,
  "calls/claim": callsClaimRequest,
  "calls/wait": callsWaitRequest,
  "calls/put": callsPutRequest,
  "calls/release": callsReleaseRequest,
  clear: shareClearRequest,
  "records/pull": recordsPullRequest,
  "records/push": recordsPushRequest,
  "homes/set": homesSetRequest,
  "devices/list": devicesListRequest,
  "devices/remove": devicesRemoveRequest,
  "start-over": startOverRequest,
  "pair/open": pairOpenRequest,
  "pair/join": pairJoinRequest,
  "pair/msg": pairMsgRequest,
  "pair/wait": pairWaitRequest,
  "pair/commit": pairCommitRequest,
  "pair/cancel": pairCancelRequest,
  "pair/code": pairCodeRequest,
  "join/ask": joinAskRequest,
  "join/pending": joinPendingRequest,
  "join/wait": joinWaitRequest,
  "join/answer": joinAnswerRequest,
  "join/decline": joinDeclineRequest,
  "join/done": joinDoneRequest,
  "join/cancel": joinCancelRequest,
  bootstrap: bootstrapRequest,
  "sends/set": sendsSetRequest,
  "sends/claim": sendsClaimRequest,
  "sends/report": sendsReportRequest,
  "sends/status": sendsStatusRequest,
  alert: alertRequest,
};

/**
 * §3.4's table: the routes that work without Pro (reading, releasing, clearing, leaving, cancelling), and a forward home
 * confirming or letting go (plan 321 §5: a Pro lapse changes nothing for forwards, the home keeps its hour; taking or
 * moving one stays Pro's). Plan 371 (revision 1): a shared send's report and status, and its cancel, so a lapse between a
 * claim and its report never strands a send that went, and a device going back to sending alone can cancel first.
 */
const FREE: ReadonlySet<ShareRoute> = new Set(["calls/lookup", "calls/release", "clear", "records/pull", "devices/list", "devices/remove", "start-over", "pair/cancel", "join/cancel", "sends/report", "sends/status"]);
const FREE_HOME_OPS: ReadonlySet<string> = new Set(["confirm", "release"]);
const needsPro = (route: ShareRoute, body: unknown) =>
  !FREE.has(route) && !(route === "homes/set" && FREE_HOME_OPS.has((body as { op: string }).op)) && !(route === "sends/set" && ((body as { op: string }).op === "cancel" || (body as { op: string }).op === "local"));

/** the routes whose body bytes and signature header go to the object (always signed, or signed when they start an epoch) */
const SIGNED: ReadonlySet<string> = new Set([...SHARE_SIGNED_ROUTES, ...SHARE_NEW_KEY_ROUTES]);

/** the account's object, by the session's account id */
export const shareObject = (env: Env, accountId: string) => env.SHARE.get(env.SHARE.idFromName(accountId));

interface ShareSession {
  tokenHash: string;
  accountId: string;
  installId: string;
  stepUp: boolean;
  /** minted by a sign-in in the last STEP_UP_MS: step-up for joining only (§4.7 item 2) */
  fresh: boolean;
  pro: boolean;
  /** the `share_objects` row's last Pro use, or null: no object */
  proSeenAt: number | null;
}

/** The session, its step-up, Pro and the account's object row, in one D1 round trip. */
export async function shareSession(c: Ctx): Promise<ShareSession> {
  const tokenHash = await sessionHash(c);
  const db = c.env.DB;
  const [who, subs, share] = await db.batch([
    db.prepare("SELECT account_id, install_id, used_at, step_up_at, created_at FROM sessions WHERE token_hash = ?1 AND revoked_at IS NULL AND expires_at > ?2").bind(tokenHash, c.now),
    db.prepare(`SELECT * FROM subscriptions WHERE account_id = (${LIVE_SESSION})`).bind(tokenHash, c.now),
    db.prepare(`SELECT pro_seen_at FROM share_objects WHERE account_id = (${LIVE_SESSION})`).bind(tokenHash, c.now),
  ]);
  const row = who!.results[0] as { account_id: string; install_id: string; used_at: number; step_up_at: number | null; created_at: number } | undefined;
  if (!row) throw unauthorized();
  await slide(c, tokenHash, row.used_at);
  return {
    tokenHash,
    accountId: row.account_id,
    installId: row.install_id,
    stepUp: row.step_up_at !== null && c.now - row.step_up_at < STEP_UP_MS,
    fresh: c.now - row.created_at < STEP_UP_MS,
    pro: choosePro(subs!.results as SubscriptionRow[], c.now, { sandbox: sandboxTaken(c.env) }) !== null,
    proSeenAt: (share!.results[0] as { pro_seen_at: number } | undefined)?.pro_seen_at ?? null,
  };
}

/** a route's body: its exact bytes (a signature covers them) and its validated value */
async function readBody(c: Ctx, route: ShareRoute): Promise<{ raw: Uint8Array; body: unknown }> {
  const raw = await readCapped(c.req, route === "records/push" ? SEED_PUSH_MAX_BYTES : SHARE_BODY_MAX_BYTES);
  const text = new TextDecoder().decode(raw);
  let value: unknown = {};
  if (text.trim()) {
    try {
      value = JSON.parse(text);
    } catch {
      throw new Refusal("bad_request", 400);
    }
  }
  const parsed = SHARE_REQUESTS[route].safeParse(value);
  if (!parsed.success) throw new Refusal("bad_request", 400);
  // only a family's seed may be that large
  if (route === "records/push" && raw.byteLength > PUSH_MAX_BYTES && (parsed.data as { seedFamily?: string }).seedFamily === undefined) throw new Refusal("too_large", 413);
  return { raw, body: parsed.data };
}

/** `POST /v1/share/<route>` (session) */
export async function share(c: Ctx, route: ShareRoute): Promise<Response> {
  const s = await shareSession(c);
  const { raw, body } = await readBody(c, route);
  if (needsPro(route, body) && !s.pro) throw new Refusal("not_pro", 403);
  // the calls that may make the account's object: a bootstrap, and a join (§4.7: `join/ask` creates the row)
  const makes = (route === "pair/open" && (body as { bootstrap?: boolean }).bootstrap === true) || route === "bootstrap" || route === "join/ask";
  const db = c.env.DB;
  const knockUntil = route === "join/pending" ? await knockUntilOf(db, s.accountId, c.now) : undefined;
  if (s.proSeenAt === null) {
    // nothing set up yet (or deleted after Pro ended): Devices hears so, anything else is gone, and no object wakes
    if (route === "devices/list") return json({ time: c.now, gen: 0, seq: 0, epoch: 0, member: false, initialized: false, devices: [] });
    // §4.7 item 1 (the design review, A7): a knock before any join made the object: nothing yet, ask again till `until`
    if (route === "join/pending") return json({ time: c.now, gen: 0, seq: 0, epoch: 0, pending: [], ...(knockUntil ? { until: knockUntil } : {}) });
    if (!makes) throw new Refusal("share_gone", 410);
    // a mailbox join needs none (its proof is the authorization, as in `joins.ask`; the Codex review: the first join of
    // an account was still held here); anything else that makes the object does
    const mailboxJoin = route === "join/ask" && (body as { mode?: string }).mode === "mailbox";
    if (!s.stepUp && !s.fresh && !mailboxJoin) throw new Refusal("step_up_required", 403);
    // the row first: an object without one would never be cleaned up
    await db.prepare("INSERT INTO share_objects (account_id, created_at, pro_seen_at) VALUES (?1, ?2, ?2) ON CONFLICT(account_id) DO NOTHING").bind(s.accountId, c.now).run();
  } else if (s.pro && c.now - s.proSeenAt >= DAY) {
    // the last use under Pro, at most daily; records are kept 180 days past it
    c.exec.waitUntil(db.prepare("UPDATE share_objects SET pro_seen_at = ? WHERE account_id = ?").bind(c.now, s.accountId).run());
  }
  const call: ShareCall = { route, pro: s.pro, installId: s.installId, stepUp: s.stepUp, fresh: s.fresh, body, ...(SIGNED.has(route) ? { raw, sig: c.req.headers.get(SHARE_SIG_HEADER) } : {}), ...(knockUntil ? { knockUntil } : {}) };
  const reply = (await shareObject(c.env, s.accountId).call(call)) as ShareReply;
  // Remove another device also ends that install's sessions of this account and their AI credentials
  if (route === "devices/remove" && reply.status === 200) await endSessions(db, s.accountId, { installId: (body as { installId: string }).installId });
  // §4.7 item 8 (the design review, G2): Start over ends every other session of the account
  if (route === "start-over" && reply.status === 200) await endSessions(db, s.accountId, { except: s.tokenHash });
  return json(reply.body, reply.status);
}

/**
 * §4.7 item 1: until when a knock's `join/pending` may hold: a sign-in or step-up code for the account's address (its
 * claimed one while unproven, the design review's G3) still outstanding, or used in the last KNOCK_WINDOW_MS. 0: none.
 */
async function knockUntilOf(db: D1Database, accountId: string, now: number): Promise<number> {
  const row = await db
    .prepare(
      `SELECT MAX(CASE WHEN used_at IS NULL THEN expires_at ELSE used_at + ?3 END) AS until FROM email_challenges
       WHERE email = (SELECT CASE WHEN started_by IS NOT NULL AND adopted_at IS NULL THEN claimed_email ELSE email END FROM accounts WHERE id = ?1)
         AND ((used_at IS NULL AND expires_at > ?2) OR used_at > ?2 - ?3)`,
    )
    .bind(accountId, now, KNOCK_WINDOW_MS)
    .first<{ until: number | null }>();
  return row?.until && row.until > now ? row.until : 0;
}

/** Ends an account's sessions (an install's, or every one but this) and deletes their AI credentials; how many ended. */
export async function endSessions(db: D1Database, accountId: string, which: { installId: string } | { except: string }, now = Date.now()): Promise<number> {
  const match = "installId" in which ? "install_id = ?2" : "token_hash != ?2";
  const value = "installId" in which ? which.installId : which.except;
  const [, ended] = await db.batch([
    db.prepare(`DELETE FROM ai_credentials WHERE session_hash IN (SELECT token_hash FROM sessions WHERE account_id = ?1 AND ${match} AND revoked_at IS NULL)`).bind(accountId, value),
    db.prepare(`UPDATE sessions SET revoked_at = ?3 WHERE account_id = ?1 AND ${match} AND revoked_at IS NULL`).bind(accountId, value, now),
  ]);
  return ended!.meta.changes;
}
