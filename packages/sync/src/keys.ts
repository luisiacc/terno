import { ed25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

/** Plan 320 §4.1: the account key `R` of an epoch, and what's derived from it. */
export const ROOT_BYTES = 32;

/** WebCrypto's key type, named the same way in Node, browsers and workerd */
export type WebCryptoKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;
export type AesKey = WebCryptoKey;

/**
 * The epoch's hybrid signing key (§4.2): Ed25519's 32-byte seed, and ML-DSA-65's (FIPS 204) as a WebCrypto key where the
 * platform has one (Node 24 and Electron's: it signs off the event loop in well under a millisecond) or noble's expanded
 * secret key where it hasn't (a browser's backend worker, where a signature takes ~10 ms and, rarely, several times that).
 */
export type SigningKey = { ed25519: Uint8Array; mlDsa: { webCrypto: WebCryptoKey } | { noble: Uint8Array } };

export type ShareKeys = {
  /** HMAC key for `holds` and address tokens, record ids and call keys (raw: HMACs run synchronously, by the thousand) */
  kIndex: Uint8Array;
  /** AES-256-GCM, not extractable */
  kSeal: AesKey;
  /** signs destructive writes */
  signingKey: SigningKey;
  /** its public half, registered with the object for the epoch: Ed25519's 32 bytes then ML-DSA-65's 1,952 */
  verifyKey: Uint8Array;
};

const utf8 = new TextEncoder();
/** HKDF-SHA-256 with no salt, 32 bytes */
export const hkdf32 = (ikm: Uint8Array, info: string): Uint8Array => hkdf(sha256, ikm, undefined, utf8.encode(info), 32);

/** A new `R`, made by the device that starts an epoch (and stored before any call names it). */
export function newRoot(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(ROOT_BYTES));
}

/** ML-DSA-65's signing key from its 32-byte seed: WebCrypto's "raw-seed" import when the platform can (`webCrypto: false` forces noble, for tests) */
export async function mlDsaSigningKey(seed: Uint8Array, webCrypto = true): Promise<SigningKey["mlDsa"]> {
  if (webCrypto) {
    try {
      // "raw-seed" is WebCrypto's modern-algorithms format (Node 24), not in every environment's types yet (workerd's)
      return { webCrypto: await crypto.subtle.importKey("raw-seed" as "raw", new Uint8Array(seed), { name: "ML-DSA-65" }, false, ["sign"]) };
    } catch {
      // no ML-DSA in this platform's WebCrypto (browsers today): noble's, below
    }
  }
  return { noble: ml_dsa65.keygen(seed).secretKey };
}

export async function deriveShareKeys(root: Uint8Array, o: { webCrypto?: boolean } = {}): Promise<ShareKeys> {
  if (root.length !== ROOT_BYTES) throw new RangeError("the account key is 32 bytes");
  const kIndex = hkdf32(root, "terno/share/v1/index");
  const seal = hkdf32(root, "terno/share/v1/seal");
  // v2: the hybrid key (2026-12-08); each half from its own HKDF output
  const edSeed = hkdf32(root, "terno/share/v2/sign/ed25519");
  const dsaSeed = hkdf32(root, "terno/share/v2/sign/ml-dsa-65");
  const kSeal = await crypto.subtle.importKey("raw", new Uint8Array(seal), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  seal.fill(0);
  // the public key from noble's keygen (~2 ms, once per epoch: the keyring keeps what's derived)
  const dsaPublic = ml_dsa65.keygen(dsaSeed).publicKey;
  const mlDsa = await mlDsaSigningKey(dsaSeed, o.webCrypto ?? true);
  dsaSeed.fill(0);
  const verifyKey = new Uint8Array(32 + dsaPublic.length);
  verifyKey.set(ed25519.getPublicKey(edSeed));
  verifyKey.set(dsaPublic, 32);
  return { kIndex, kSeal, signingKey: { ed25519: edSeed, mlDsa }, verifyKey };
}
