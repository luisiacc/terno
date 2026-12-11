import { SESSION_TTL_MS } from "@terno/cloud-protocol";
import type { Ctx } from "./context";
import { sameText, sha256 } from "./crypto";
import { credential, Refusal } from "./http";

export const unauthorized = () => new Refusal("unauthorized", 401);

/** `Authorization: Install <id>:<secret>`: the install, or 401. */
export async function requireInstall(c: Ctx): Promise<{ installId: string }> {
  const value = credential(c.req, "Install");
  const colon = value?.indexOf(":") ?? -1;
  if (!value || colon < 1) throw unauthorized();
  const installId = value.slice(0, colon);
  const secret = value.slice(colon + 1);
  const row = await c.env.DB.prepare("SELECT secret_hash FROM installs WHERE id = ?").bind(installId).first<{ secret_hash: string }>();
  if (!row || !sameText(row.secret_hash, await sha256(secret))) throw unauthorized();
  return { installId };
}

export interface Session {
  tokenHash: string;
  accountId: string;
  installId: string;
}

/** a session's expiry moves forward at most this often (one write a day, not one per request) */
const SLIDE_EVERY_MS = 24 * 60 * 60_000;

/** the live session for `?1` (its token's hash) at `?2`; other reads of it in a batch name it as a subquery */
export const LIVE_SESSION = "SELECT account_id FROM sessions WHERE token_hash = ?1 AND revoked_at IS NULL AND expires_at > ?2";

/** the session's `Authorization`, hashed, or 401 */
export async function sessionHash(c: Ctx): Promise<string> {
  const token = credential(c.req, "Session");
  if (!token) throw unauthorized();
  return sha256(token);
}

/** a session's sliding life: its expiry moves forward at most daily */
export async function slide(c: Ctx, tokenHash: string, usedAt: number): Promise<void> {
  if (c.now - usedAt <= SLIDE_EVERY_MS) return;
  await c.env.DB.prepare("UPDATE sessions SET used_at = ?1, expires_at = ?2 WHERE token_hash = ?3 AND revoked_at IS NULL").bind(c.now, c.now + SESSION_TTL_MS, tokenHash).run();
}

/**
 * Plan 372 (Astra's review, 4): the account a session held by this install is for, when the request carries one beside
 * the install's credential: live, and this install's own (null otherwise: a session from elsewhere proves nothing here).
 * Never inferred from the sessions the install had before.
 */
export async function heldSession(c: Ctx, installId: string, token: string | undefined): Promise<string | null> {
  if (!token) return null;
  const row = await c.env.DB.prepare("SELECT account_id FROM sessions WHERE token_hash = ? AND install_id = ? AND revoked_at IS NULL AND expires_at > ?")
    .bind(await sha256(token), installId, c.now)
    .first<{ account_id: string }>();
  return row?.account_id ?? null;
}

/** `Authorization: Session <token>`: a live session (90 days, sliding, revocable), or 401. */
export async function requireSession(c: Ctx): Promise<Session> {
  const tokenHash = await sessionHash(c);
  const row = await c.env.DB.prepare("SELECT account_id, install_id, used_at FROM sessions WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ?")
    .bind(tokenHash, c.now)
    .first<{ account_id: string; install_id: string; used_at: number }>();
  if (!row) throw unauthorized();
  await slide(c, tokenHash, row.used_at);
  return { tokenHash, accountId: row.account_id, installId: row.install_id };
}

