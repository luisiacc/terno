import { gcm } from "@noble/ciphers/aes.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import { bytesToNumberLE } from "@noble/curves/utils.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256, sha384, sha512 } from "@noble/hashes/sha2.js";

/**
 * Plan 376 §3: the part of WebCrypto's `crypto.subtle` the engine uses, for Hermes, which has none. It covers SHA-256,
 * SHA-384 and SHA-512 digests, HMAC, AES-GCM with 12-byte IVs and Ed25519 verification, on the `@noble` libraries the
 * desktop's sync code already uses. Anything else rejects with a `DOMException` named `NotSupportedError`, which is what
 * `keys.ts` reads before falling back from ML-DSA in WebCrypto. Every input is copied when the call is made, as
 * WebCrypto's are, and every output is a fresh ArrayBuffer. Each answer is held to Node's WebCrypto in subtle.test.ts.
 */

type Bytes = Uint8Array<ArrayBuffer>;
type Algorithm = string | { name: string; hash?: string | { name: string }; length?: number; iv?: BufferSource; additionalData?: BufferSource; tagLength?: number };
type Usage = "encrypt" | "decrypt" | "sign" | "verify" | "deriveKey" | "deriveBits" | "wrapKey" | "unwrapKey";

const HASHES = { "SHA-256": sha256, "SHA-384": sha384, "SHA-512": sha512 } as const;
type HashName = keyof typeof HASHES;
type KeyAlgorithm = Readonly<{ name: string; hash?: Readonly<{ name: HashName }>; length?: number }>;

/** What each kind of key may do, as WebCrypto's import checks it (anything else is a SyntaxError). */
const USAGES: Record<string, readonly Usage[]> = { HMAC: ["sign", "verify"], "AES-GCM": ["encrypt", "decrypt", "wrapKey", "unwrapKey"], Ed25519: ["verify"] };

interface Held {
  bytes: Bytes;
  algorithm: KeyAlgorithm;
  extractable: boolean;
  usages: readonly Usage[];
}
/** Plan 376, Astra's review of step 2 (1): a key's bytes and what it may do live here, out of reach of whoever holds it. */
const held = new WeakMap<object, Held>();
const making = Symbol("subtle key");

/** A key this subset made: what WebCrypto's CryptoKey says about itself, read-only, its bytes held apart. */
export class SubtleKey {
  readonly type: "secret" | "public";
  /** @internal: only `importKey` makes one */
  constructor(token: typeof making, type: "secret" | "public", state: Held) {
    if (token !== making) throw new TypeError("Illegal constructor");
    this.type = type;
    held.set(this, { ...state, algorithm: Object.freeze({ ...state.algorithm }), usages: Object.freeze([...state.usages]) });
    Object.freeze(this);
  }
  get algorithm(): KeyAlgorithm {
    return own(this).algorithm;
  }
  get extractable(): boolean {
    return own(this).extractable;
  }
  get usages(): readonly Usage[] {
    return own(this).usages;
  }
}

function own(key: unknown): Held {
  const state = typeof key === "object" && key ? held.get(key) : undefined;
  if (!state) throw new TypeError("not a key this crypto made");
  return state;
}

function fail(name: "NotSupportedError" | "OperationError" | "InvalidAccessError" | "DataError" | "SyntaxError", message: string): never {
  throw new DOMException(message, name);
}

function bytes(data: BufferSource): Bytes {
  if (data instanceof ArrayBuffer) return new Uint8Array(data.slice(0));
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)) as Bytes;
  throw new TypeError("expected an ArrayBuffer or a view of one");
}

function out(data: Uint8Array): ArrayBuffer {
  return data.slice().buffer as ArrayBuffer;
}

function nameOf(algorithm: Algorithm): string {
  const name = typeof algorithm === "string" ? algorithm : algorithm?.name;
  if (typeof name !== "string") throw new TypeError("an algorithm needs a name");
  return name.toUpperCase() === "ED25519" ? "Ed25519" : name.toUpperCase();
}

function hashOf(hash: string | { name: string } | undefined): HashName {
  const name = (typeof hash === "string" ? hash : hash?.name)?.toUpperCase();
  if (name && name in HASHES) return name as HashName;
  return fail("NotSupportedError", `hash ${String(name)} is not supported here`);
}

function usable(key: unknown, name: string, usage: Usage): Held {
  const state = own(key);
  if (state.algorithm.name !== name) fail("InvalidAccessError", `the key is for ${state.algorithm.name}, not ${name}`);
  if (!state.usages.includes(usage)) fail("InvalidAccessError", `the key cannot ${usage}`);
  return state;
}

/** Plan 376, Astra's review of step 2 (10): the shared protocol's shape only, so no IV is read differently from Node */
function aesParams(algorithm: Algorithm): { iv: Bytes; aad?: Bytes } {
  if (typeof algorithm === "string" || !algorithm.iv) throw new TypeError("AES-GCM needs an iv");
  if (algorithm.tagLength !== undefined && algorithm.tagLength !== 128) fail("NotSupportedError", "only 128-bit AES-GCM tags are supported here");
  const iv = bytes(algorithm.iv);
  if (iv.length !== 12) fail("NotSupportedError", "only 12-byte AES-GCM IVs are supported here");
  return { iv, aad: algorithm.additionalData ? bytes(algorithm.additionalData) : undefined };
}

/** A digest the platform makes natively (expo-crypto's CommonCrypto or MessageDigest): the input is the call's own copy */
export type NativeDigest = (hash: HashName, data: Bytes) => Promise<ArrayBuffer>;

/** Bigger than this, a digest in JavaScript hashes a slice at a time and lets the thread go between runs of slices. */
export const DIGEST_SLICE = 64 * 1024;
/** A run of slices before the thread goes: one of the engine's own slices (PHONE_SLICE_MS) */
const DIGEST_RUN_MS = 8;
const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Plan 376, Astra's review of step 2 (3): an 18 MB attachment's fingerprint held the thread for over 100 ms at once, and
 * @noble's SHA-256 runs at ~2.5 MB/s on Hermes. The platform's native digest does it when there is one; otherwise it is
 * hashed a slice at a time, the thread let go after each 8 ms.
 */
async function digestOf(hash: HashName, data: Bytes, native?: NativeDigest): Promise<ArrayBuffer> {
  if (native) return native(hash, data);
  if (data.length <= DIGEST_SLICE) return out(HASHES[hash](data));
  const state = HASHES[hash].create();
  let run = Date.now();
  for (let at = 0; at < data.length; at += DIGEST_SLICE) {
    if (Date.now() - run >= DIGEST_RUN_MS) {
      await nextTask();
      run = Date.now();
    }
    state.update(data.subarray(at, at + DIGEST_SLICE));
  }
  return out(state.digest());
}

const ORDER = ed25519.Point.Fn.ORDER;

/**
 * Plan 376, Astra's review of step 2 (4): Ed25519 as Node's OpenSSL verifies it, not as noble's cofactored check does:
 * S below the group order, a canonical key not of small order, and [S]B - [k]A encoding to R's own bytes (cofactorless,
 * so a signature or key with a torsion part fails here as it does on the desktop).
 */
function verifyEd25519(sig: Bytes, message: Bytes, publicKey: Bytes): boolean {
  if (sig.length !== 64 || publicKey.length !== 32) return false;
  const r = sig.subarray(0, 32);
  const s = bytesToNumberLE(sig.subarray(32));
  if (s >= ORDER) return false;
  let A: ReturnType<typeof ed25519.Point.fromBytes>;
  try {
    A = ed25519.Point.fromBytes(publicKey, false);
  } catch {
    return false;
  }
  if (A.isSmallOrder()) return false;
  const k = bytesToNumberLE(sha512.create().update(r).update(publicKey).update(message).digest()) % ORDER;
  const check = ed25519.Point.BASE.multiplyUnsafe(s).subtract(A.multiplyUnsafe(k)).toBytes();
  let diff = 0;
  for (let i = 0; i < 32; i++) diff |= check[i]! ^ r[i]!;
  return diff === 0;
}

/** Plan 376, Astra's review of step 2 (9): uses as WebCrypto checks them at import, copied so the caller's list can't change them */
function checkUsages(name: string, usages: readonly Usage[], secret: boolean): Usage[] {
  if (!Array.isArray(usages)) throw new TypeError("usages is a list");
  if (usages.some((u) => !USAGES[name]!.includes(u))) fail("SyntaxError", `a ${name} key cannot ${usages.join(", ")}`);
  if (secret && !usages.length) fail("SyntaxError", "a secret key needs at least one use");
  return [...new Set(usages)];
}

/** The subset, digests by `native` where the platform has one. */
export function makeSubtle(native?: { digest?: NativeDigest }) {
  return { ...subtle, digest: (algorithm: Algorithm, data: BufferSource) => digestWith(algorithm, data, native?.digest) };
}

async function digestWith(algorithm: Algorithm, data: BufferSource, native?: NativeDigest): Promise<ArrayBuffer> {
  return digestOf(hashOf(nameOf(algorithm)), bytes(data), native);
}

export const subtle = {
  async digest(algorithm: Algorithm, data: BufferSource): Promise<ArrayBuffer> {
    return digestWith(algorithm, data);
  },

  async importKey(format: string, keyData: BufferSource, algorithm: Algorithm, extractable: boolean, usages: Usage[]): Promise<SubtleKey> {
    const name = nameOf(algorithm);
    if (format !== "raw") return fail("NotSupportedError", `${format} keys are not supported here`);
    if (!(name in USAGES)) return fail("NotSupportedError", `${name} is not supported here`);
    const raw = bytes(keyData);
    if (name === "HMAC") {
      if (typeof algorithm === "string") throw new TypeError("HMAC needs a hash");
      const hash = hashOf(algorithm.hash);
      const uses = checkUsages(name, usages, true);
      if (!raw.length) fail("DataError", "an HMAC key cannot be empty");
      const bits = raw.length * 8;
      const length = algorithm.length;
      if (length !== undefined && length !== bits) {
        if (length > bits || length <= bits - 8) fail("DataError", `an HMAC key of ${raw.length} bytes is not ${length} bits`);
        fail("NotSupportedError", "HMAC keys of part of a byte are not supported here");
      }
      return new SubtleKey(making, "secret", { bytes: raw, algorithm: { name, hash: { name: hash }, length: bits }, extractable, usages: uses });
    }
    if (name === "AES-GCM") {
      const uses = checkUsages(name, usages, true);
      if (![16, 24, 32].includes(raw.length)) fail("DataError", "an AES key is 128, 192 or 256 bits");
      return new SubtleKey(making, "secret", { bytes: raw, algorithm: { name, length: raw.length * 8 }, extractable, usages: uses });
    }
    const uses = checkUsages(name, usages, false);
    if (raw.length !== 32) fail("DataError", "an Ed25519 public key is 32 bytes");
    return new SubtleKey(making, "public", { bytes: raw, algorithm: { name }, extractable, usages: uses });
  },

  async exportKey(format: string, key: SubtleKey): Promise<ArrayBuffer> {
    if (format !== "raw") return fail("NotSupportedError", `${format} keys are not supported here`);
    const state = own(key);
    if (!state.extractable) fail("InvalidAccessError", "the key is not extractable");
    return out(state.bytes);
  },

  async sign(algorithm: Algorithm, key: SubtleKey, data: BufferSource): Promise<ArrayBuffer> {
    const name = nameOf(algorithm);
    if (name !== "HMAC") return fail("NotSupportedError", `signing with ${name} is not supported here`);
    const state = usable(key, name, "sign");
    return out(hmac(HASHES[state.algorithm.hash!.name], state.bytes, bytes(data)));
  },

  async verify(algorithm: Algorithm, key: SubtleKey, signature: BufferSource, data: BufferSource): Promise<boolean> {
    const name = nameOf(algorithm);
    if (name === "Ed25519") return verifyEd25519(bytes(signature), bytes(data), usable(key, name, "verify").bytes);
    if (name === "HMAC") {
      const state = usable(key, name, "verify");
      const expected = hmac(HASHES[state.algorithm.hash!.name], state.bytes, bytes(data));
      const given = bytes(signature);
      if (given.length !== expected.length) return false;
      let diff = 0;
      for (let i = 0; i < given.length; i++) diff |= given[i]! ^ expected[i]!;
      return diff === 0;
    }
    return fail("NotSupportedError", `verifying with ${name} is not supported here`);
  },

  async encrypt(algorithm: Algorithm, key: SubtleKey, data: BufferSource): Promise<ArrayBuffer> {
    const name = nameOf(algorithm);
    if (name !== "AES-GCM") return fail("NotSupportedError", `${name} is not supported here`);
    const { iv, aad } = aesParams(algorithm);
    const secret = usable(key, name, "encrypt").bytes;
    try {
      return out(gcm(secret, iv, aad).encrypt(bytes(data)));
    } catch {
      return fail("OperationError", "the data could not be encrypted");
    }
  },

  async decrypt(algorithm: Algorithm, key: SubtleKey, data: BufferSource): Promise<ArrayBuffer> {
    const name = nameOf(algorithm);
    if (name !== "AES-GCM") return fail("NotSupportedError", `${name} is not supported here`);
    const { iv, aad } = aesParams(algorithm);
    const secret = usable(key, name, "decrypt").bytes;
    try {
      return out(gcm(secret, iv, aad).decrypt(bytes(data)));
    } catch {
      // WebCrypto says nothing about why: a wrong key, a changed byte and a short input are all the same failure
      return fail("OperationError", "the data could not be decrypted");
    }
  },

  async generateKey(): Promise<never> {
    return fail("NotSupportedError", "generating keys is not supported here");
  },
  async deriveBits(): Promise<never> {
    return fail("NotSupportedError", "deriving is not supported here");
  },
  async deriveKey(): Promise<never> {
    return fail("NotSupportedError", "deriving is not supported here");
  },
  async wrapKey(): Promise<never> {
    return fail("NotSupportedError", "wrapping keys is not supported here");
  },
  async unwrapKey(): Promise<never> {
    return fail("NotSupportedError", "wrapping keys is not supported here");
  },
};
