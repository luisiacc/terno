import { gcm } from "@noble/ciphers/aes.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256, sha384, sha512 } from "@noble/hashes/sha2.js";

/**
 * Plan 376 §3: the part of WebCrypto's `crypto.subtle` the engine uses, for Hermes, which has none. It covers SHA-256,
 * SHA-384 and SHA-512 digests, HMAC, AES-GCM and Ed25519 verification, on the `@noble` libraries the desktop's sync
 * code already uses. Anything else rejects with a `DOMException` named `NotSupportedError`, which is what `keys.ts` reads
 * before falling back from ML-DSA in WebCrypto. Every input view is read from its own offset and length, and every
 * output is a fresh ArrayBuffer, as WebCrypto's are.
 */

type Bytes = Uint8Array<ArrayBuffer>;
type Algorithm = string | { name: string; hash?: string | { name: string }; iv?: BufferSource; additionalData?: BufferSource; tagLength?: number };
type Usage = "encrypt" | "decrypt" | "sign" | "verify" | "deriveKey" | "deriveBits" | "wrapKey" | "unwrapKey";

const HASHES = { "SHA-256": sha256, "SHA-384": sha384, "SHA-512": sha512 } as const;
type HashName = keyof typeof HASHES;

/** A key this subset made: what WebCrypto's CryptoKey says about itself, with its bytes out of reach of `structuredClone`'s eyes. */
export class SubtleKey {
  readonly #bytes: Bytes;
  constructor(
    readonly type: "secret" | "public",
    readonly algorithm: { name: string; hash?: { name: HashName }; length?: number },
    readonly extractable: boolean,
    readonly usages: Usage[],
    bytes: Bytes,
  ) {
    this.#bytes = bytes;
  }
  /** @internal */
  static bytes(key: SubtleKey): Bytes {
    return key.#bytes;
  }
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

function usable(key: unknown, name: string, usage: Usage): Bytes {
  if (!(key instanceof SubtleKey)) throw new TypeError("not a key this crypto made");
  if (key.algorithm.name !== name) fail("InvalidAccessError", `the key is for ${key.algorithm.name}, not ${name}`);
  if (!key.usages.includes(usage)) fail("InvalidAccessError", `the key cannot ${usage}`);
  return SubtleKey.bytes(key);
}

function aesParams(algorithm: Algorithm): { iv: Bytes; aad?: Bytes } {
  if (typeof algorithm === "string" || !algorithm.iv) throw new TypeError("AES-GCM needs an iv");
  if (algorithm.tagLength !== undefined && algorithm.tagLength !== 128) fail("NotSupportedError", "only 128-bit AES-GCM tags are supported here");
  return { iv: bytes(algorithm.iv), aad: algorithm.additionalData ? bytes(algorithm.additionalData) : undefined };
}

export const subtle = {
  async digest(algorithm: Algorithm, data: BufferSource): Promise<ArrayBuffer> {
    return out(HASHES[hashOf(nameOf(algorithm))](bytes(data)));
  },

  async importKey(format: string, keyData: BufferSource, algorithm: Algorithm, extractable: boolean, usages: Usage[]): Promise<SubtleKey> {
    const name = nameOf(algorithm);
    if (format !== "raw") return fail("NotSupportedError", `${format} keys are not supported here`);
    const raw = bytes(keyData);
    if (name === "HMAC") {
      if (typeof algorithm === "string") throw new TypeError("HMAC needs a hash");
      if (!raw.length) fail("DataError", "an HMAC key cannot be empty");
      return new SubtleKey("secret", { name, hash: { name: hashOf(algorithm.hash) }, length: raw.length * 8 }, extractable, usages, raw);
    }
    if (name === "AES-GCM") {
      if (![16, 24, 32].includes(raw.length)) fail("DataError", "an AES key is 128, 192 or 256 bits");
      return new SubtleKey("secret", { name, length: raw.length * 8 }, extractable, usages, raw);
    }
    if (name === "Ed25519") {
      if (raw.length !== 32) fail("DataError", "an Ed25519 public key is 32 bytes");
      if (usages.some((u) => u !== "verify")) fail("SyntaxError", "a public key can only verify");
      return new SubtleKey("public", { name }, extractable, usages, raw);
    }
    return fail("NotSupportedError", `${name} is not supported here`);
  },

  async exportKey(format: string, key: SubtleKey): Promise<ArrayBuffer> {
    if (format !== "raw") return fail("NotSupportedError", `${format} keys are not supported here`);
    if (!(key instanceof SubtleKey)) throw new TypeError("not a key this crypto made");
    if (!key.extractable) fail("InvalidAccessError", "the key is not extractable");
    return out(SubtleKey.bytes(key));
  },

  async sign(algorithm: Algorithm, key: SubtleKey, data: BufferSource): Promise<ArrayBuffer> {
    const name = nameOf(algorithm);
    if (name !== "HMAC") return fail("NotSupportedError", `signing with ${name} is not supported here`);
    const secret = usable(key, name, "sign");
    return out(hmac(HASHES[key.algorithm.hash!.name], secret, bytes(data)));
  },

  async verify(algorithm: Algorithm, key: SubtleKey, signature: BufferSource, data: BufferSource): Promise<boolean> {
    const name = nameOf(algorithm);
    if (name === "Ed25519") {
      const sig = bytes(signature);
      if (sig.length !== 64) return false;
      try {
        // RFC 8032's strict verification, as WebCrypto's: no non-canonical encodings, no small-order keys
        return ed25519.verify(sig, bytes(data), usable(key, name, "verify"), { zip215: false });
      } catch (error) {
        if (error instanceof DOMException) throw error;
        return false;
      }
    }
    if (name === "HMAC") {
      const expected = hmac(HASHES[key.algorithm.hash!.name], usable(key, name, "verify"), bytes(data));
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
    return out(gcm(usable(key, name, "encrypt"), iv, aad).encrypt(bytes(data)));
  },

  async decrypt(algorithm: Algorithm, key: SubtleKey, data: BufferSource): Promise<ArrayBuffer> {
    const name = nameOf(algorithm);
    if (name !== "AES-GCM") return fail("NotSupportedError", `${name} is not supported here`);
    const { iv, aad } = aesParams(algorithm);
    const secret = usable(key, name, "decrypt");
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
