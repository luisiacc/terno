import { z } from "zod";
import { fromBase64Url, toBase64Url } from "./base64url";

/**
 * Plan 298 §2 (plan 50 §3.4): Pro, as Terno's server signed it, verified offline by the app. The token is
 * `base64url(JSON payload).base64url(Ed25519 signature over the first part)`; the keys the app trusts ship with the build,
 * by `keyId`, so they can rotate.
 */
export const entitlementPayload = z.object({
  v: z.literal(1),
  keyId: z.string().min(1).max(64),
  accountId: z.string().min(1).max(64),
  /** every paid tier is "pro" here: an app reads it as Pro's access whatever the tier (plan 308) */
  plan: z.literal("pro"),
  /**
   * Plan 308: the tier, from Terno's catalog (absent: Pro). Apps from before plan 308 drop it (their schema isn't
   * strict), so a new tier never takes Pro away from an installed app.
   */
  tierId: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/).optional(),
  /** plan 308: how a paid subscription is billed (absent: a grant, or a server from before it): an upgrade keeps it */
  interval: z.enum(["month", "year"]).optional(),
  /**
   * Plan 372 revision 8: where a paid subscription was bought, `web` (terno.app) or `apple` (the App Store), so it's
   * managed there. Any short word passes the schema and the app reads one it doesn't know as unknown (checked in code,
   * like `tierId`), so a store added later never makes an installed app refuse the token. Absent: a grant, or a server
   * from before plan 372 (`interval` then says it was bought on terno.app).
   */
  store: z.string().regex(/^[a-z]{1,16}$/).optional(),
  /** Creem's subscription status, as reconciled (plan 50 revision 6) */
  status: z.enum(["active", "trialing", "past_due", "scheduled_cancel"]),
  /** when the paid period ends (ms) */
  periodEnd: z.number().int().nonnegative(),
  /** Pro holds offline until then (periodEnd plus a grace) */
  graceUntil: z.number().int().nonnegative(),
  /** it renews at periodEnd (false once cancelled: "Pro until …") */
  renews: z.boolean(),
  issuedAt: z.number().int().nonnegative(),
});
export type EntitlementPayload = z.infer<typeof entitlementPayload>;

/** A public key the app trusts: raw Ed25519 (32 bytes), base64url. */
export interface TrustedKey {
  keyId: string;
  publicKey: string;
}

export type EntitlementCheck =
  | { ok: true; payload: EntitlementPayload }
  | { ok: false; reason: "malformed" | "unknownKey" | "badSignature" | "fromTheFuture" | "expired" };

/** a token issued more than this ahead of the app's clock is refused (plan 50 §3.4) */
export const CLOCK_SKEW_MS = 24 * 60 * 60 * 1000;

const encoder = new TextEncoder();

/** WebCrypto wants bytes on an ArrayBuffer of their own (never a shared one) */
const bytes = (u: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(u);

function importPublic(raw: Uint8Array) {
  return crypto.subtle.importKey("raw", bytes(raw), { name: "Ed25519" }, false, ["verify"]);
}

/** Verifies a token against the trusted keys at `now`: the payload, or why it can't be trusted. */
export async function verifyEntitlement(token: string, keys: readonly TrustedKey[], now: number): Promise<EntitlementCheck> {
  const parts = token.split(".");
  if (parts.length !== 2 || token.length > 4096) return { ok: false, reason: "malformed" };
  const [body, sig] = parts as [string, string];
  const bodyBytes = fromBase64Url(body);
  const sigBytes = fromBase64Url(sig);
  if (!bodyBytes || !sigBytes || sigBytes.length !== 64) return { ok: false, reason: "malformed" };
  let parsed: EntitlementPayload;
  try {
    const result = entitlementPayload.safeParse(JSON.parse(new TextDecoder().decode(bodyBytes)));
    if (!result.success) return { ok: false, reason: "malformed" };
    parsed = result.data;
  } catch {
    return { ok: false, reason: "malformed" };
  }
  const key = keys.find((k) => k.keyId === parsed.keyId);
  const raw = key && fromBase64Url(key.publicKey);
  if (!raw || raw.length !== 32) return { ok: false, reason: "unknownKey" };
  const valid = await crypto.subtle.verify({ name: "Ed25519" }, await importPublic(raw), bytes(sigBytes), bytes(encoder.encode(body)));
  if (!valid) return { ok: false, reason: "badSignature" };
  if (parsed.issuedAt > now + CLOCK_SKEW_MS) return { ok: false, reason: "fromTheFuture" };
  if (now >= parsed.graceUntil) return { ok: false, reason: "expired" };
  return { ok: true, payload: parsed };
}

/** The server's side: signs a payload with a private Ed25519 key (PKCS#8, base64url). */
export async function signEntitlement(payload: EntitlementPayload, privateKeyPkcs8: string): Promise<string> {
  const der = fromBase64Url(privateKeyPkcs8);
  if (!der) throw new Error("The signing key isn't base64url");
  const key = await crypto.subtle.importKey("pkcs8", bytes(der), { name: "Ed25519" }, false, ["sign"]);
  const body = toBase64Url(encoder.encode(JSON.stringify(entitlementPayload.parse(payload))));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key, bytes(encoder.encode(body))));
  return `${body}.${toBase64Url(sig)}`;
}

/** A new signing key pair: the private key (PKCS#8) for the server, the public key (raw) for the app. */
export async function newSigningKey(): Promise<{ privateKey: string; publicKey: string }> {
  // Ed25519 always makes a pair (the typings' overloads don't know the algorithm's name)
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as unknown as { privateKey: Parameters<typeof crypto.subtle.exportKey>[1]; publicKey: Parameters<typeof crypto.subtle.exportKey>[1] };
  // pkcs8 and raw export bytes (Workers' typings also allow a JWK from exportKey)
  const privateKey = toBase64Url(new Uint8Array((await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer));
  const publicKey = toBase64Url(new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer));
  return { privateKey, publicKey };
}
