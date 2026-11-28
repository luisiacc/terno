import { SESSION_TTL_MS } from "@terno/cloud-protocol";
import type { Ctx } from "./context";
import { sameText, sha256 } from "./crypto";
import { credential, Refusal } from "./http";

const unauthorized = () => new Refusal("unauthorized", 401);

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

/** `Authorization: Session <token>`: a live session (90 days, sliding, revocable), or 401. */
export async function requireSession(c: Ctx): Promise<Session> {
  const token = credential(c.req, "Session");
  if (!token) throw unauthorized();
  const tokenHash = await sha256(token);
  const row = await c.env.DB.prepare("SELECT account_id, install_id, used_at FROM sessions WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ?")
    .bind(tokenHash, c.now)
    .first<{ account_id: string; install_id: string; used_at: number }>();
  if (!row) throw unauthorized();
  if (c.now - row.used_at > SLIDE_EVERY_MS) {
    await c.env.DB.prepare("UPDATE sessions SET used_at = ?1, expires_at = ?2 WHERE token_hash = ?3 AND revoked_at IS NULL").bind(c.now, c.now + SESSION_TTL_MS, tokenHash).run();
  }
  return { tokenHash, accountId: row.account_id, installId: row.install_id };
}
