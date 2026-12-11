import type { SecretCipher } from "./core";

/** The format's version byte, then a 96-bit IV, then AES-GCM's ciphertext and 128-bit tag. */
const VERSION = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** WebCrypto's types as the backend's lib declares them (core is built without the DOM's) */
type Subtle = typeof globalThis.crypto.subtle;
type Key = Parameters<Subtle["encrypt"]>[1];

/**
 * Secrets at rest where the host keeps an AES-GCM key of its own (the web's IndexedDB CryptoKey, the phone's key from
 * its Keychain or Keystore): Gmail sessions, AI keys. A random IV per value. Format: [version, iv(12), ciphertext+tag];
 * the web's existing secrets are in it, so it never changes in place: a new format takes a new version byte.
 */
export function aesGcmSecretCipher(key: Key, subtle: Subtle = globalThis.crypto.subtle): SecretCipher {
  return {
    async encrypt(plain) {
      const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES));
      const sealed = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(plain)));
      const out = new Uint8Array(1 + IV_BYTES + sealed.length);
      out[0] = VERSION;
      out.set(iv, 1);
      out.set(sealed, 1 + IV_BYTES);
      return out;
    },
    async decrypt(blob) {
      if (blob[0] !== VERSION || blob.length < 1 + IV_BYTES + TAG_BYTES) throw new Error("Unknown secret format");
      const bytes = blob.slice();
      const plain = await subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(1, 1 + IV_BYTES) }, key, bytes.subarray(1 + IV_BYTES));
      return new TextDecoder().decode(plain);
    },
  };
}
