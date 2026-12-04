/**
 * Plan 301 revisions 9 and 10: who may use the admin. Only where `ADMIN_TOKEN` is set (32+ characters) on the dev
 * environment. `pnpm --filter @terno/cloud admin` opens `/admin/login?code=…` with a one-time code (an HMAC of a
 * minute-long expiry under the token); the login trades it, once, for a host-only cookie (an HMAC of a 12-hour expiry).
 * A POST also needs an Origin of the configured loopback address.
 */
import type { Ctx } from "../context";
import type { Env } from "../env";
import { hmacHex, sameText, sha256 } from "../crypto";

/** cookies don't keep ports apart: each local server's sign-in has its own name (review #2) */
const cookieName = (c: Ctx) => `terno_admin_${new URL(c.env.PUBLIC_ORIGIN).port || "80"}`;
const COOKIE_MS = 12 * 60 * 60_000;
/** a login code lives at most this long (the launcher makes it valid for a minute) */
const CODE_MAX_MS = 2 * 60_000;

export function adminEnabled(env: Pick<Env, "ENVIRONMENT"> & { ADMIN_TOKEN?: string }): boolean {
  return env.ENVIRONMENT === "dev" && typeof env.ADMIN_TOKEN === "string" && env.ADMIN_TOKEN.length >= 32;
}

const token = (c: Ctx) => c.env.ADMIN_TOKEN ?? "";

/** `<expiry>.<mac>`, as the launcher and the cookie both write it */
async function signed(c: Ctx, purpose: string, expiry: number): Promise<string> {
  return `${expiry}.${await hmacHex(token(c), `${purpose}:${expiry}`)}`;
}

async function valid(c: Ctx, purpose: string, value: string, maxAhead: number): Promise<boolean> {
  const dot = value.indexOf(".");
  const expiry = Number(value.slice(0, dot));
  if (dot < 1 || !Number.isSafeInteger(expiry) || expiry <= c.now || expiry > c.now + maxAhead) return false;
  return sameText(value, await signed(c, purpose, expiry));
}

/** A login code, used once: a valid one marks itself used in the same statement that checks it. */
export async function acceptLoginCode(c: Ctx, code: string): Promise<boolean> {
  if (code.length > 200 || !(await valid(c, "admin-login", code, CODE_MAX_MS))) return false;
  const used = await c.env.DB.prepare("INSERT INTO admin_logins (code_hash, used_at) VALUES (?, ?) ON CONFLICT DO NOTHING").bind(await sha256(code), c.now).run();
  await c.env.DB.prepare("DELETE FROM admin_logins WHERE used_at < ?").bind(c.now - 24 * 60 * 60_000).run();
  return used.meta.changes === 1;
}

/** The Set-Cookie for a signed-in admin: host-only, script can't read it, never sent from another site. */
export async function sessionCookie(c: Ctx): Promise<string> {
  return `${cookieName(c)}=${await signed(c, "admin-cookie", c.now + COOKIE_MS)}; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=${COOKIE_MS / 1000}`;
}

function cookieValue(c: Ctx): string | null {
  const wanted = cookieName(c);
  for (const part of (c.req.headers.get("cookie") ?? "").split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === wanted) return rest.join("=");
  }
  return null;
}

export async function signedIn(c: Ctx): Promise<boolean> {
  const value = cookieValue(c);
  return value !== null && value.length <= 200 && (await valid(c, "admin-cookie", value, COOKIE_MS));
}

/** The origins a form may be posted from: the configured address, and the same port on 127.0.0.1. */
export function allowedOrigins(env: Pick<Env, "PUBLIC_ORIGIN">): string[] {
  const configured = new URL(env.PUBLIC_ORIGIN);
  return [configured.origin, `http://127.0.0.1:${configured.port || "80"}`];
}

export function sameOrigin(c: Ctx): boolean {
  const origin = c.req.headers.get("origin");
  return origin !== null && allowedOrigins(c.env).includes(origin);
}
