import { ed25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";

/** Plan 320 §4.1: the account key `R` of an epoch, and what's derived from it. */
export const ROOT_BYTES = 32;

/** WebCrypto's key type, named the same way in Node, browsers and workerd */
export type AesKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

export type ShareKeys = {
  /** HMAC key for `holds` and address tokens, record ids and call keys (raw: HMACs run synchronously, by the thousand) */
  kIndex: Uint8Array;
  /** AES-256-GCM, not extractable */
  kSeal: AesKey;
  /** the Ed25519 secret key (its 32-byte seed) that signs destructive writes */
  signingKey: Uint8Array;
  /** its public key, registered with the object for the epoch */
  verifyKey: Uint8Array;
};

const utf8 = new TextEncoder();
/** HKDF-SHA-256 with no salt, 32 bytes */
export const hkdf32 = (ikm: Uint8Array, info: string): Uint8Array => hkdf(sha256, ikm, undefined, utf8.encode(info), 32);

/** A new `R`, made by the device that starts an epoch (and stored before any call names it). */
export function newRoot(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(ROOT_BYTES));
}

export async function deriveShareKeys(root: Uint8Array): Promise<ShareKeys> {
  if (root.length !== ROOT_BYTES) throw new RangeError("the account key is 32 bytes");
  const kIndex = hkdf32(root, "terno/share/v1/index");
  const seal = hkdf32(root, "terno/share/v1/seal");
  const signingKey = hkdf32(root, "terno/share/v1/sign");
  const kSeal = await crypto.subtle.importKey("raw", new Uint8Array(seal), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  seal.fill(0);
  return { kIndex, kSeal, signingKey, verifyKey: ed25519.getPublicKey(signingKey) };
}
