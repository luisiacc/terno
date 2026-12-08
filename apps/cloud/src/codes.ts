import { CODE_TTL_MS, SESSION_TTL_MS, STEP_UP_MS, codeRequest, codeVerifyRequest, signOutOthersResponse, signOutRequest, stepUpVerifyRequest, stepUpVerifyResponse, type CodeSent, type SessionResponse } from "@terno/cloud-protocol";
import type { z } from "zod";
import { requireInstall, requireSession } from "./auth";
import type { Ctx } from "./context";
import { hmacHex, randomId, randomToken, sameText, sha256, sixDigits } from "./crypto";
import { json, readCapped, readJson, Refusal } from "./http";
import { codeMail, languageOf } from "./copy";
import { MailError, mayMailCode } from "./mail";
import { preJoinAfterSend } from "./device";
import { endSessions, shareObject } from "./share/routes";
import { networkKey, throttle } from "./throttle";

const HOUR = 60 * 60_000;
/** revision 4's limits: tries per code, codes per address an hour (any install), codes per install a day */
export const CODE_TRIES = 5;
export const CODES_PER_ADDRESS_HOUR = 5;
/** plan 340: sign-in codes asked for from one network in an hour (an office behind one address included) */
export const CODES_PER_NETWORK_HOUR = 30;
export const CODES_PER_INSTALL_DAY = 20;

/** The code's HMAC binds it to the challenge's install and address under a server secret. */
const codeHash = (c: Ctx, installId: string, email: string, code: string) => hmacHex(c.env.CODE_HMAC_SECRET, `code\n${installId}\n${email}\n${code}`);

/** When the limit that refused a code lets the next one through. */
async function retryAt(c: Ctx, email: string, installId: string): Promise<number> {
  const db = c.env.DB;
  const recent = async (column: "email" | "install_id", value: string, windowMs: number, limit: number) => {
    // the address's limit counts only codes no one used (as `sendCode` does)
    const unused = column === "email" ? " AND used_by IS NULL" : "";
    const rows = (await db.prepare(`SELECT created_at FROM email_challenges WHERE ${column} = ? AND created_at > ?${unused} ORDER BY created_at DESC LIMIT ?`).bind(value, c.now - windowMs, limit).all<{ created_at: number }>()).results;
    return rows.length >= limit ? rows[rows.length - 1]!.created_at + windowMs : 0;
  };
  const until = Math.max(await recent("email", email, HOUR, CODES_PER_ADDRESS_HOUR), await recent("install_id", installId, 24 * HOUR, CODES_PER_INSTALL_DAY));
  return until || c.now + HOUR;
}

/**
 * Plan 320 §4.7 items 1–2: `others`, how many other installs of the account hold a live session (none: the device is
 * alone and joins nothing), and `codeFrom`, the address codes are mailed from where they're mailed at all, so every
 * device recognises the sign-in mail that knocks without having asked for a code itself (the design review, G3).
 */
export async function joinHints(c: Ctx, accountId: string, installId: string): Promise<{ others: number; codeFrom?: string }> {
  const row = await c.env.DB.prepare("SELECT COUNT(DISTINCT install_id) AS n FROM sessions WHERE account_id = ? AND install_id != ? AND revoked_at IS NULL AND expires_at > ?")
    .bind(accountId, installId, c.now)
    .first<{ n: number }>();
  return { others: row?.n ?? 0, ...codeFromOf(c) };
}

export const codeFromOf = (c: Ctx): { codeFrom?: string } => ((c.env.ENVIRONMENT === "staging" || c.env.ENVIRONMENT === "production") && c.env.MAIL_FROM ? { codeFrom: c.env.MAIL_FROM } : {});

/** plan 349: no code goes to, or is taken for, an address under `.invalid` (an unproven account's stand-in, RFC 2606) */
export const isStandIn = (email: string) => email.endsWith(".invalid");

/**
 * Plan 349 (Gemini's review): which unproven account a code adopts among those that claimed its address: one still
 * giving Pro before one whose purchase ended (an older cancelled purchase would otherwise strand the live one), then
 * the oldest. Over `accounts`, with `?1` the time now.
 */
export const ADOPTION_ORDER = "EXISTS (SELECT 1 FROM subscriptions s WHERE s.account_id = accounts.id AND s.eligible_until > ?1) DESC, created_at, id";

/** `POST /v1/auth/code` (install): a 6-digit code to the address, 10 minutes; a new one replaces the install's earlier one. */
export async function sendCode(c: Ctx): Promise<Response> {
  const { installId } = await requireInstall(c);
  const { email, device } = await readJson(c.req, codeRequest);
  // plan 344: an unproven account's stand-in address is no one's
  if (!mayMailCode(c.env, email) || isStandIn(email)) throw new Refusal("bad_request", 400);
  const db = c.env.DB;
  const code = sixDigits();
  const id = randomId("chl");
  const expiresAt = c.now + CODE_TTL_MS;
  // stored only within the limits, in one statement, so parallel sends can't slip past them. Review 2026-11-28 (Fable
  // #10): an install that has signed in as this address before isn't held by the address's hourly limit (a stranger's
  // install could otherwise use it up and lock its owner out); it keeps the same limit for itself
  // Plan 320's staging run: a code that checked out (`used_by`) gives its place back, so a recovery (a removal's
  // step-up, then a sign-in on each device) isn't held for an hour; the limit is for codes no one used (mail bombing,
  // guessing), and each code still has its own five tries
  const withinLimits = `((SELECT COUNT(*) FROM email_challenges WHERE email = ?1 AND created_at > ?3 - ?4 AND used_by IS NULL) < ?5
      OR (EXISTS (SELECT 1 FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE a.email = ?1 AND s.install_id = ?2)
        AND (SELECT COUNT(*) FROM email_challenges WHERE email = ?1 AND install_id = ?2 AND created_at > ?3 - ?4 AND used_by IS NULL) < ?5))
    AND (SELECT COUNT(*) FROM email_challenges WHERE install_id = ?2 AND created_at > ?3 - ?6) < ?7`;
  const limits = [email, installId, c.now, HOUR, CODES_PER_ADDRESS_HOUR, 24 * HOUR, CODES_PER_INSTALL_DAY] as const;
  const made = await db
    .prepare(`INSERT INTO email_challenges (id, email, install_id, code_hash, created_at, expires_at) SELECT ?8, ?1, ?2, ?9, ?3, ?10 WHERE ${withinLimits}`)
    .bind(...limits, id, await codeHash(c, installId, email, code), expiresAt)
    .run();
  if (made.meta.changes !== 1) throw new Refusal("too_many_tries", 429, await retryAt(c, email, installId));
  // plan 340 (Codex's critique, 6; code review, 8): installs are free to make, so the per-install and per-address limits
  // alone let one network mail many addresses. A code admitted above counts for its network too, and stays counted when
  // the provider then fails; one refused by those limits never does, so retries can't use a shared network's quota up.
  // An install that has signed in as this address before is a returning person: never held by its network
  const returning = await db.prepare("SELECT 1 FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE a.email = ? AND s.install_id = ? LIMIT 1").bind(email, installId).first();
  if (!returning) {
    try {
      await throttle(db, `codes:${await networkKey(c)}`, CODES_PER_NETWORK_HOUR, HOUR, c.now);
    } catch (error) {
      await db.prepare("DELETE FROM email_challenges WHERE id = ?").bind(id).run();
      throw error;
    }
  }
  await db.batch([
    db.prepare("DELETE FROM email_challenges WHERE created_at <= ?").bind(c.now - 24 * HOUR),
    // plan 302 review #6: the outbox's codes go after an hour whether or not anything else is written to it
    db.prepare("DELETE FROM dev_outbox WHERE created_at < ?").bind(c.now - HOUR),
  ]);
  let sent: { from: string | null };
  try {
    sent = await c.mail.send({ to: email, ...codeMail(code, languageOf(c.req)) });
  } catch (error) {
    // plan 302: the provider refused or failed. Review #5: this code never existed (it doesn't count against the limits)
    // and the one sent before stays good; the app says the service is unavailable and the user can try again
    if (!(error instanceof MailError)) throw error;
    await db.prepare("DELETE FROM email_challenges WHERE id = ?").bind(id).run();
    c.notes.push("mail_failed");
    throw new Refusal("unavailable", 503);
  }
  // sent: the install's earlier codes for the address retire, so parallel sends leave exactly one open (the newest)
  await db
    .prepare("UPDATE email_challenges SET used_at = ?1 WHERE install_id = ?2 AND email = ?3 AND used_at IS NULL AND (created_at < ?4 OR (created_at = ?4 AND id < ?5))")
    .bind(c.now, installId, email, c.now, id)
    .run();
  // plan 320, the one-code design (A): the device's join for the address's account, bound to this challenge, asked after the
  // answer (its time says nothing about the address either way)
  if (device) c.exec.waitUntil(preJoinAfterSend(c, { email, installId, joinId: device.joinId, nN: device.nN, challengeId: id, until: expiresAt }));
  // plan 304: the sender it went out as, so the app can find it in the owner's inbox; none when only kept (the outbox)
  return json({ expiresAt, ...(sent.from ? { from: sent.from } : {}) } satisfies CodeSent);
}

/**
 * The install's latest open code for the address, right: each try is counted before the code is compared (5 a code).
 * The caller marks it used in the batch its use writes.
 */
async function checkCode(c: Ctx, installId: string, email: string, code: string): Promise<{ id: string }> {
  const db = c.env.DB;
  const challenge = await db
    .prepare("SELECT id, code_hash, expires_at FROM email_challenges WHERE install_id = ? AND email = ? AND used_at IS NULL ORDER BY created_at DESC LIMIT 1")
    .bind(installId, email)
    .first<{ id: string; code_hash: string; expires_at: number }>();
  if (!challenge) throw new Refusal("code_invalid", 400);
  if (challenge.expires_at <= c.now) throw new Refusal("code_expired", 400);
  const counted = await db.prepare("UPDATE email_challenges SET attempts = attempts + 1 WHERE id = ? AND attempts < ? AND used_at IS NULL RETURNING attempts").bind(challenge.id, CODE_TRIES).first();
  if (!counted) throw new Refusal("too_many_tries", 429);
  if (!sameText(challenge.code_hash, await codeHash(c, installId, email, code))) throw new Refusal("code_invalid", 400);
  return { id: challenge.id };
}

/**
 * `POST /v1/auth/code/verify` (install): the install's latest open code for the address. Each try is counted before
 * the code is compared (5 a code), and a right code is used once; then the account (one per address) and a session.
 */
export async function verifyCode(c: Ctx): Promise<Response> {
  const { installId } = await requireInstall(c);
  const { email, code } = await readJson(c.req, codeVerifyRequest);
  if (isStandIn(email)) throw new Refusal("code_invalid", 400);
  const db = c.env.DB;
  const challenge = await checkCode(c, installId, email, code);
  // review 2026-11-28 #9: the code's use, the account and the session in one transaction, so a failure between them
  // never spends a right code without a session (a retry of the same code then works). Plan 344 (Codex critique #6):
  // the use is marked with this request's own token, and every write after it is gated on that mark
  const session = randomToken();
  const mark = randomToken();
  const ours = "EXISTS (SELECT 1 FROM email_challenges WHERE id = ?2 AND used_by = ?3)";
  const [used, , , made] = await db.batch([
    db.prepare("UPDATE email_challenges SET used_at = ?1, used_by = ?3 WHERE id = ?2 AND used_at IS NULL").bind(c.now, challenge.id, mark),
    // plan 344: an address no account has yet adopts an account a purchase made for it (Pro restored on another Mac):
    // plan 349, one still giving Pro first, then the oldest. Its other Macs stay signed in: Pro is on every device at once (the owner, 2026-12-06)
    db
      .prepare(
        `UPDATE accounts SET email = ?4, adopted_at = ?1
         WHERE id = (SELECT id FROM accounts WHERE claimed_email = ?4 AND started_by IS NOT NULL AND adopted_at IS NULL ORDER BY ${ADOPTION_ORDER} LIMIT 1)
           AND NOT EXISTS (SELECT 1 FROM accounts WHERE email = ?4) AND ${ours}`,
      )
      .bind(c.now, challenge.id, mark, email),
    db.prepare(`INSERT INTO accounts (id, email, created_at) SELECT ?5, ?4, ?1 WHERE ${ours} ON CONFLICT(email) DO NOTHING`).bind(c.now, challenge.id, mark, email, randomId("acct")),
    db
      .prepare(
        `INSERT INTO sessions (token_hash, account_id, install_id, created_at, used_at, expires_at)
         SELECT ?5, a.id, ?6, ?1, ?1, ?7 FROM accounts a
         WHERE a.email = ?4 AND ${ours}
         RETURNING account_id`,
      )
      .bind(c.now, challenge.id, mark, email, await sha256(session), installId, c.now + SESSION_TTL_MS),
  ]);
  if (used?.meta.changes !== 1) throw new Refusal("code_invalid", 400);
  const accountId = (made?.results[0] as { account_id?: string } | undefined)?.account_id;
  if (!accountId) throw new Error("session missing after sign-in");
  return json({ session, accountId, email, ...(await joinHints(c, accountId, installId)) } satisfies SessionResponse);
}

/**
 * `POST /v1/auth/signout` (session): this session ends, and the AI credentials it issued with it. Plan 320: with
 * `unpair`, the account's share object also removes the device and releases its forward homes (no Pro needed); a
 * session that merely ends keeps the pairing. The session ends even if the object can't be reached.
 */
export async function signOut(c: Ctx): Promise<Response> {
  const session = await requireSession(c);
  const { unpair } = await readJson(c.req, signOutRequest);
  const db = c.env.DB;
  if (unpair) {
    const share = await db.prepare("SELECT 1 FROM share_objects WHERE account_id = ?").bind(session.accountId).first();
    if (share) {
      try {
        await shareObject(c.env, session.accountId).unpair(session.installId);
      } catch {
        c.notes.push("share_unpair_failed");
      }
    }
  }
  await db.batch([
    db.prepare("UPDATE sessions SET revoked_at = ? WHERE token_hash = ?").bind(c.now, session.tokenHash),
    db.prepare("DELETE FROM ai_credentials WHERE session_hash = ?").bind(session.tokenHash),
  ]);
  return json({ ok: true });
}

/**
 * Plan 320 §3.4, `POST /v1/auth/step-up/verify` (session): a sign-in code this session's install asked for, for the
 * account's own address, verified for this session: step-up for STEP_UP_MS. No session is minted or rotated, so the
 * app's token and its AI work carry on.
 */
export async function stepUpVerify(c: Ctx): Promise<Response> {
  const session = await requireSession(c);
  const { code } = await readJson(c.req, stepUpVerifyRequest);
  const db = c.env.DB;
  const account = await db.prepare("SELECT email FROM accounts WHERE id = ?").bind(session.accountId).first<{ email: string }>();
  // an unproven account's stand-in address gets no code
  if (!account || isStandIn(account.email)) throw new Refusal("code_invalid", 400);
  const challenge = await checkCode(c, session.installId, account.email, code);
  const mark = randomToken();
  const [used] = await db.batch([
    db.prepare("UPDATE email_challenges SET used_at = ?1, used_by = ?3 WHERE id = ?2 AND used_at IS NULL").bind(c.now, challenge.id, mark),
    db.prepare("UPDATE sessions SET step_up_at = ?1 WHERE token_hash = ?2 AND EXISTS (SELECT 1 FROM email_challenges WHERE id = ?3 AND used_by = ?4)").bind(c.now, session.tokenHash, challenge.id, mark),
  ]);
  if (used?.meta.changes !== 1) throw new Refusal("code_invalid", 400);
  return json({ until: c.now + STEP_UP_MS, ...(await joinHints(c, session.accountId, session.installId)) } satisfies z.infer<typeof stepUpVerifyResponse>);
}

/** Plan 320 §3.4, `POST /v1/auth/signout-others` (session, step-up): every other session of the account ends, with its AI credentials. */
export async function signOutOthers(c: Ctx): Promise<Response> {
  const session = await requireSession(c);
  await readCapped(c.req, 16_384);
  const row = await c.env.DB.prepare("SELECT step_up_at FROM sessions WHERE token_hash = ?").bind(session.tokenHash).first<{ step_up_at: number | null }>();
  if (row?.step_up_at == null || c.now - row.step_up_at >= STEP_UP_MS) throw new Refusal("step_up_required", 403);
  const ended = await endSessions(c.env.DB, session.accountId, { except: session.tokenHash }, c.now);
  return json({ ended } satisfies z.infer<typeof signOutOthersResponse>);
}
