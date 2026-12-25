import { ed25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import type { MlDsaWorker, MlDsaWorkerKey } from "./ml-dsa-worker";

/** Plan 320 §4.1: the account key `R` of an epoch, and what's derived from it. */
export const ROOT_BYTES = 32;

/** WebCrypto's key type, named the same way in Node, browsers and workerd */
export type WebCryptoKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;
export type AesKey = WebCryptoKey;

/**
 * The epoch's hybrid signing key (§4.2): Ed25519's 32-byte seed, and ML-DSA-65's (FIPS 204) as a WebCrypto key where the
 * platform has one (Node 24 and Electron's: it signs off the event loop in well under a millisecond); where it hasn't
 * (the web build's browsers), a key held by a dedicated signing worker the host gave (noble's ~10 ms, its tail past
 * 60 ms, spent there), and only without one noble's expanded secret key, signing on the caller's loop.
 */
export type SigningKey = { ed25519: Uint8Array; mlDsa: { webCrypto: WebCryptoKey } | { worker: MlDsaWorkerKey } | { noble: Uint8Array } };

export type ShareKeys = {
  /** HMAC key for `holds` and address tokens, record ids and call keys (raw: HMACs run synchronously, by the thousand) */
  kIndex: Uint8Array;
  /** AES-256-GCM, not extractable */
  kSeal: AesKey;
  /**
   * plan 540 stage 3: what a phone's alerts are sealed with (raw: the phone hands it to its notification extension, which
   * gets no other key), and the HMAC key that names a notice (`notice.ts`), which the extension never needs
   */
  kNotice: Uint8Array;
  kNoticeId: Uint8Array;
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

/**
 * WebCrypto's ML-DSA-65 key from its 32-byte seed ("raw-seed", the modern-algorithms format), or null where the
 * platform's WebCrypto has no ML-DSA: an algorithm it doesn't know (`NotSupportedError`) or a key format it doesn't
 * (WebIDL's `TypeError`, before the algorithm is looked at). Any other failure is a fault and is thrown (A5).
 */
export async function webCryptoMlDsa(seed: Uint8Array): Promise<WebCryptoKey | null> {
  try {
    // not in every environment's types yet (workerd's)
    return await crypto.subtle.importKey("raw-seed" as "raw", new Uint8Array(seed), { name: "ML-DSA-65" }, false, ["sign"]);
  } catch (error) {
    if ((error instanceof DOMException && error.name === "NotSupportedError") || error instanceof TypeError) return null;
    throw error;
  }
}

/** how an epoch's ML-DSA key is held; `webCrypto: false` skips WebCrypto (tests), `worker` the host's signing worker (asked for only when needed) */
export type MlDsaOptions = { webCrypto?: boolean; worker?: (() => MlDsaWorker) | null };

/** ML-DSA-65's signing key and public key from its seed: one keygen, wherever the secret is kept (G6) */
async function mlDsaKeys(seed: Uint8Array, o: MlDsaOptions): Promise<{ mlDsa: SigningKey["mlDsa"]; publicKey: Uint8Array }> {
  const webCrypto = o.webCrypto === false ? null : await webCryptoMlDsa(seed);
  if (!webCrypto && o.worker) {
    const key = await o.worker().key(seed);
    return { mlDsa: { worker: key }, publicKey: key.publicKey };
  }
  // the public key from noble's keygen (~2 ms, once per epoch: the keyring keeps what's derived)
  const { publicKey, secretKey } = ml_dsa65.keygen(seed);
  if (!webCrypto) return { mlDsa: { noble: secretKey }, publicKey };
  // WebCrypto holds its own: noble's copy goes
  secretKey.fill(0);
  return { mlDsa: { webCrypto }, publicKey };
}

export async function deriveShareKeys(root: Uint8Array, o: MlDsaOptions = {}): Promise<ShareKeys> {
  if (root.length !== ROOT_BYTES) throw new RangeError("the account key is 32 bytes");
  const kIndex = hkdf32(root, "terno/share/v1/index");
  const seal = hkdf32(root, "terno/share/v1/seal");
  // v2: the hybrid key (2026-12-08); each half from its own HKDF output
  const edSeed = hkdf32(root, "terno/share/v2/sign/ed25519");
  const dsaSeed = hkdf32(root, "terno/share/v2/sign/ml-dsa-65");
  // derive every key from `root` synchronously before the first await so a caller may wipe `root` safely
  const kNotice = hkdf32(root, "terno/share/v1/notice");
  const kNoticeId = hkdf32(root, "terno/share/v1/notice-id");
  const kSeal = await crypto.subtle.importKey("raw", new Uint8Array(seal), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  seal.fill(0);
  const { mlDsa, publicKey: dsaPublic } = await mlDsaKeys(dsaSeed, o).finally(() => dsaSeed.fill(0));
  const verifyKey = new Uint8Array(32 + dsaPublic.length);
  verifyKey.set(ed25519.getPublicKey(edSeed));
  verifyKey.set(dsaPublic, 32);
  return { kIndex, kSeal, kNotice, kNoticeId, signingKey: { ed25519: edSeed, mlDsa }, verifyKey };
}
