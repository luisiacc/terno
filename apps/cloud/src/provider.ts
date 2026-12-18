/**
 * Plan 320 (owner, 2026-12-08: "we are seeing the user who connected his google account, why is a step where we need to
 * check a code or sign in mail even necessary"): Pro from the connected account itself. The app asks for a nonce, puts it
 * in the Google or Microsoft sign-in it opens to connect a mailbox, and hands over that sign-in's ID token. This server
 * checks the provider's own signature and claims (Codex's critique of the design):
 * - the token is the provider's (its published keys, RS256 only), for one of Terno's own desktop clients in this
 *   deployment (`aud`, and Google's `azp`), current (`exp`, `iat` in the last 10 minutes), from this install's sign-in
 *   (its nonce, spent once), so a token copied elsewhere signs nothing in;
 * - its address is one the provider owns the mailbox of: Google's `gmail.com` (or a Workspace domain Google names in
 *   `hd`), Microsoft's personal accounts on Outlook.com, Hotmail, Live or MSN. Any other address (an old account's outside
 *   address, nOAuth) is no proof here: the app falls back to the code.
 * It signs in only where that address has Pro now (its account, or a purchase made for it before it was proven, plan 344)
 * and keeps nothing otherwise: no account, no session, the same `{ pro: false }` for every address without one.
 */
import { SESSION_TTL_MS, providerSignInRequest, type ProviderSignInResponse } from "@terno/cloud-protocol";
import { requireInstall } from "./auth";
import { ADOPTION_ORDER, joinHints } from "./codes";
import type { Ctx } from "./context";
import { randomToken, sha256 } from "./crypto";
import { json, readCapped, readJson, Refusal } from "./http";
import { proFor } from "./pro";
import { networkKey, throttle } from "./throttle";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
export const NONCE_TTL_MS = 15 * 60_000;
/** an ID token older than this is no proof of this sign-in */
export const ID_TOKEN_AGE_MS = 10 * 60_000;
const SKEW_MS = 2 * 60_000;
const GOOGLE_JWKS = "https://www.googleapis.com/oauth2/v3/certs";
const MICROSOFT_JWKS = "https://login.microsoftonline.com/common/discovery/v2.0/keys";
const GOOGLE_ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);
/** personal Microsoft accounts' tenant (Microsoft's documented id) */
export const CONSUMER_TENANT = "9188040d-6c67-4c5b-b112-36a304b66dad";
/**
 * Mailbox domains Microsoft itself hosts for personal accounts: exactly these (the Codex review: a pattern let an
 * outside domain spelled like one pass). Any other address goes through the code.
 */
const MICROSOFT_MAILBOX = new Set([
  "outlook.com", "hotmail.com", "live.com", "msn.com", "passport.com",
  "outlook.es", "outlook.fr", "outlook.de", "outlook.it", "outlook.jp", "outlook.co.uk", "outlook.com.br", "outlook.com.ar", "outlook.cl", "outlook.com.mx",
  "hotmail.es", "hotmail.fr", "hotmail.de", "hotmail.it", "hotmail.co.uk", "hotmail.com.br", "hotmail.com.ar", "hotmail.com.mx", "hotmail.ca", "hotmail.co.jp",
  "live.co.uk", "live.fr", "live.de", "live.it", "live.ca", "live.com.mx", "live.com.ar", "live.cl", "live.nl", "live.com.au",
]);
const GOOGLE_MAILBOX = new Set(["gmail.com", "googlemail.com"]);

type Provider = "google" | "microsoft";
interface Jwk extends JsonWebKey {
  kid?: string;
  /** Microsoft's: the issuer a key signs for (`{tenantid}` as a template) */
  issuer?: string;
}

/** the providers' keys, per isolate: refetched once an hour, or for an unknown key at most every 5 minutes */
const keyCache = new Map<string, { keys: Jwk[]; at: number }>();

async function keysOf(c: Ctx, provider: Provider, kid: string): Promise<Jwk[]> {
  // tests (dev only): the keys given in the environment, never a fetch
  const fixed = c.env.ENVIRONMENT === "dev" ? c.env.PROVIDER_TEST_JWKS : undefined;
  if (fixed) return ((JSON.parse(fixed) as Record<Provider, { keys: Jwk[] }>)[provider]?.keys ?? []);
  const url = provider === "google" ? GOOGLE_JWKS : MICROSOFT_JWKS;
  const cached = keyCache.get(url);
  const fresh = cached && c.now - cached.at < HOUR;
  if (cached && (fresh && cached.keys.some((k) => k.kid === kid))) return cached.keys;
  if (cached && c.now - cached.at < 5 * 60_000) return cached.keys;
  const res = await fetch(url, { cf: { cacheTtl: 3600 } } as RequestInit);
  if (!res.ok) throw new Refusal("unavailable", 503);
  const body = (await res.json()) as { keys?: Jwk[] };
  const keys = Array.isArray(body.keys) ? body.keys.filter((k) => k && k.kty === "RSA" && typeof k.kid === "string") : [];
  keyCache.set(url, { keys, at: c.now });
  return keys;
}

const b64url = (s: string): Uint8Array => {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "="));
  return Uint8Array.from(b, (ch) => ch.charCodeAt(0));
};
const invalid = () => new Refusal("bad_request", 400);

/** the token's claims once its signature checks out under the provider's key for its `kid` (RS256 only) */
async function verified(c: Ctx, provider: Provider, token: string): Promise<{ claims: Record<string, unknown>; key: Jwk }> {
  const parts = token.split(".");
  if (parts.length !== 3) throw invalid();
  let header: { alg?: unknown; kid?: unknown };
  let claims: Record<string, unknown>;
  try {
    header = JSON.parse(new TextDecoder().decode(b64url(parts[0]!)));
    claims = JSON.parse(new TextDecoder().decode(b64url(parts[1]!)));
  } catch {
    throw invalid();
  }
  if (header.alg !== "RS256" || typeof header.kid !== "string" || !claims || typeof claims !== "object") throw invalid();
  const jwk = (await keysOf(c, provider, header.kid)).find((k) => k.kid === header.kid);
  if (!jwk) throw invalid();
  const { kid: _k, issuer: _i, ...plain } = jwk;
  const key = await crypto.subtle.importKey("jwk", { ...plain, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64url(parts[2]!), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!ok) throw invalid();
  return { claims, key: jwk };
}

const audiencesOf = (raw: string | undefined) => new Set((raw ?? "").split(",").map((s) => s.trim()).filter(Boolean));

/**
 * The address the token proves the person holds the mailbox of, or null (a token that checks out but names an address
 * its provider doesn't host: no proof here, the app falls back to the code). Throws for a token that isn't valid.
 */
export function provenAddress(provider: Provider, claims: Record<string, unknown>, key: Jwk, o: { audiences: Set<string>; now: number }): string | null {
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v * 1000 : null);
  const exp = num(claims.exp), iat = num(claims.iat);
  if (exp === null || iat === null || exp <= o.now - SKEW_MS || iat < o.now - ID_TOKEN_AGE_MS - SKEW_MS || iat > o.now + SKEW_MS) throw invalid();
  // one audience, Terno's own client in this deployment (and the client that asked for it, when Google says)
  if (typeof claims.aud !== "string" || !o.audiences.has(claims.aud)) throw invalid();
  if (claims.azp !== undefined && claims.azp !== claims.aud) throw invalid();
  if (typeof claims.nonce !== "string" || !claims.nonce) throw invalid();
  const email = typeof claims.email === "string" ? claims.email.trim().toLowerCase() : "";
  const domain = email.slice(email.lastIndexOf("@") + 1);
  if (!email.includes("@") || email.length > 320) return null;
  if (provider === "google") {
    if (typeof claims.iss !== "string" || !GOOGLE_ISSUERS.has(claims.iss)) throw invalid();
    if (claims.email_verified !== true) return null;
    // Google hosts gmail.com's mailboxes; a Workspace address only where Google names its domain (`hd`)
    return GOOGLE_MAILBOX.has(domain) || (typeof claims.hd === "string" && claims.hd.toLowerCase() === domain) ? email : null;
  }
  const tid = typeof claims.tid === "string" ? claims.tid : "";
  if (claims.iss !== `https://login.microsoftonline.com/${tid}/v2.0`) throw invalid();
  // a common key's issuer, with the tenant in it: it signs only for that tenant's tokens
  if (key.issuer && key.issuer.replace("{tenantid}", tid) !== claims.iss) throw invalid();
  // personal accounts only, on a mailbox Microsoft hosts (a work account's `email`, or an outside address, proves nothing)
  return tid === CONSUMER_TENANT && MICROSOFT_MAILBOX.has(domain) ? email : null;
}

/** `POST /v1/auth/provider/nonce` (install): a nonce for the sign-in this install is about to open */
export async function providerNonce(c: Ctx): Promise<Response> {
  const { installId } = await requireInstall(c);
  await readCapped(c.req, 1024);
  const db = c.env.DB;
  await throttle(db, `pnonce:${installId}`, 40, DAY, c.now);
  const nonce = randomToken();
  await db.batch([
    db.prepare("DELETE FROM provider_nonces WHERE expires_at <= ?").bind(c.now),
    db.prepare("INSERT INTO provider_nonces (nonce_hash, install_id, expires_at) VALUES (?, ?, ?)").bind(await sha256(nonce), installId, c.now + NONCE_TTL_MS),
  ]);
  return json({ nonce });
}

/** `POST /v1/auth/provider` (install): that sign-in's ID token; a session only where its address has Pro */
export async function providerSignIn(c: Ctx): Promise<Response> {
  const { installId } = await requireInstall(c);
  const { provider, idToken } = await readJson(c.req, providerSignInRequest);
  const db = c.env.DB;
  // before any key is fetched or token read: per install, and per network for fresh installs
  await throttle(db, `pauth:${installId}`, 20, DAY, c.now);
  await throttle(db, `pauth:${await networkKey(c)}`, 60, HOUR, c.now);
  const audiences = audiencesOf(provider === "google" ? c.env.GOOGLE_AUDIENCES : c.env.MICROSOFT_AUDIENCES);
  if (!audiences.size) throw new Refusal("unavailable", 503);
  const { claims, key } = await verified(c, provider, idToken);
  const email = provenAddress(provider, claims, key, { audiences, now: c.now });
  // this install's own sign-in: its nonce, spent once (whatever the answer)
  const spent = await db.prepare("UPDATE provider_nonces SET used_at = ?1 WHERE nonce_hash = ?2 AND install_id = ?3 AND used_at IS NULL AND expires_at > ?1").bind(c.now, await sha256(String(claims.nonce)), installId).run();
  if (spent.meta.changes !== 1) throw invalid();
  const none = () => json({ pro: false } satisfies ProviderSignInResponse);
  if (!email) return none();
  // its account, if it has Pro now; else a purchase made for this address before it was proven that gives Pro now (plan 344)
  let accountId = (await db.prepare("SELECT id FROM accounts WHERE email = ?").bind(email).first<{ id: string }>())?.id ?? null;
  if (accountId) {
    if (!(await proFor(c, accountId))) return none();
  } else {
    const candidates = (await db.prepare(`SELECT id FROM accounts WHERE claimed_email = ?2 AND started_by IS NOT NULL AND adopted_at IS NULL ORDER BY ${ADOPTION_ORDER} LIMIT 5`).bind(c.now, email).all<{ id: string }>()).results;
    for (const row of candidates) if (await proFor(c, row.id)) {
      accountId = row.id;
      break;
    }
    if (!accountId) return none();
    const adopted = await db.prepare("UPDATE accounts SET email = ?1, adopted_at = ?2 WHERE id = ?3 AND adopted_at IS NULL AND NOT EXISTS (SELECT 1 FROM accounts WHERE email = ?1)").bind(email, c.now, accountId).run();
    if (adopted.meta.changes !== 1) {
      // another install adopted it a moment before (the Codex review): this address's account now, if it has Pro
      accountId = (await db.prepare("SELECT id FROM accounts WHERE email = ?").bind(email).first<{ id: string }>())?.id ?? null;
      if (!accountId || !(await proFor(c, accountId))) return none();
    }
  }
  const session = randomToken();
  await db.prepare("INSERT INTO sessions (token_hash, account_id, install_id, created_at, used_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)").bind(await sha256(session), accountId, installId, c.now, c.now, c.now + SESSION_TTL_MS).run();
  return json({ pro: true, session, accountId, email, ...(await joinHints(c, accountId, installId)) } satisfies ProviderSignInResponse);
}


/** Pub/Sub signs as the configured Google service account, never as a person's Google sign-in. */
export async function verifyPubSub(c: Ctx, audience: string) {
  const token = /^Bearer ([^ ]{1,8192})$/i.exec(c.req.headers.get("authorization") ?? "")?.[1];
  if (!token || !c.env.PUBSUB_PUSH_IDENTITY) throw invalid();
  const { claims } = await verified(c, "google", token);
  const now = c.now / 1000;
  if (typeof claims.iss !== "string" || !GOOGLE_ISSUERS.has(claims.iss) || claims.aud !== audience ||
      claims.email_verified !== true || claims.email !== c.env.PUBSUB_PUSH_IDENTITY ||
      typeof claims.exp !== "number" || claims.exp <= now || typeof claims.iat !== "number" || claims.iat > now + 60 || claims.iat < now - 3660) throw invalid();
}
