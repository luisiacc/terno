import { describe, expect, it } from "vitest";
import { SubtleKey, subtle } from "./subtle";

// Node's WebCrypto is the oracle: every answer this subset gives must be the one a real crypto.subtle gives.
const real = globalThis.crypto.subtle;
const enc = (s: string) => new TextEncoder().encode(s);
const hex = (b: ArrayBuffer) => Buffer.from(b).toString("hex");
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

describe("plan 376: crypto.subtle for Hermes", () => {
  it("digests as WebCrypto does, reading a view from its own offset", async () => {
    const big = enc("xxhello, terno 東京yy");
    const view = big.subarray(2, big.length - 2);
    for (const name of ["SHA-256", "SHA-384", "SHA-512", { name: "sha-256" }]) {
      expect(hex(await subtle.digest(name, view))).toBe(hex(await real.digest(name, view)));
    }
  });

  it("signs and verifies HMAC-SHA256 as WebCrypto does", async () => {
    const raw = random(32);
    const data = enc("index token");
    const mine = await subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
    const theirs = await real.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = await subtle.sign("HMAC", mine, data);
    expect(hex(sig)).toBe(hex(await real.sign("HMAC", theirs, data)));
    expect(await subtle.verify("HMAC", mine, sig, data)).toBe(true);
    expect(await subtle.verify("HMAC", mine, sig, enc("other"))).toBe(false);
  });

  it("encrypts AES-GCM with additional data both ways with WebCrypto, and a changed byte fails as OperationError", async () => {
    const raw = random(32);
    const iv = random(12);
    const additionalData = enc("context");
    const mine = await subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
    const theirs = await real.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
    const sealed = await subtle.encrypt({ name: "AES-GCM", iv, additionalData }, mine, enc("secret"));
    expect(hex(sealed)).toBe(hex(await real.encrypt({ name: "AES-GCM", iv, additionalData }, theirs, enc("secret"))));
    expect(new TextDecoder().decode(await real.decrypt({ name: "AES-GCM", iv, additionalData }, theirs, sealed))).toBe("secret");
    const changed = new Uint8Array(sealed);
    changed[0]! ^= 1;
    await expect(subtle.decrypt({ name: "AES-GCM", iv, additionalData }, mine, changed)).rejects.toMatchObject({ name: "OperationError" });
    await expect(subtle.decrypt({ name: "AES-GCM", iv }, mine, sealed)).rejects.toBeInstanceOf(DOMException);
  });

  it("verifies Ed25519 as WebCrypto does, and a wrong signature is false, not an error", async () => {
    const pair = (await real.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const pub = new Uint8Array(await real.exportKey("raw", pair.publicKey));
    const data = enc("entitlement");
    const sig = new Uint8Array(await real.sign({ name: "Ed25519" }, pair.privateKey, data));
    const key = await subtle.importKey("raw", pub, { name: "Ed25519" }, false, ["verify"]);
    expect(await subtle.verify({ name: "Ed25519" }, key, sig, data)).toBe(true);
    expect(await subtle.verify({ name: "Ed25519" }, key, sig, enc("other"))).toBe(false);
    expect(await subtle.verify({ name: "Ed25519" }, key, sig.subarray(1), data)).toBe(false);
  });

  it("refuses ML-DSA's seed import with a DOMException named NotSupportedError, which keys.ts falls back on", async () => {
    const e = await subtle.importKey("raw-seed", random(32), { name: "ML-DSA-65" }, false, ["sign"]).catch((x: unknown) => x);
    expect(e instanceof DOMException && e.name === "NotSupportedError").toBe(true);
    await expect(subtle.importKey("raw", random(32), { name: "ML-DSA-65" }, false, ["sign"])).rejects.toMatchObject({ name: "NotSupportedError" });
    await expect(subtle.digest("SHA-1", random(4))).rejects.toMatchObject({ name: "NotSupportedError" });
  });

  it("holds a key to its algorithm, its uses and its extractability", async () => {
    const aes = await subtle.importKey("raw", random(16), { name: "AES-GCM" }, false, ["encrypt"]);
    expect(aes).toBeInstanceOf(SubtleKey);
    expect(aes.algorithm).toEqual({ name: "AES-GCM", length: 128 });
    await expect(subtle.decrypt({ name: "AES-GCM", iv: random(12) }, aes, random(32))).rejects.toMatchObject({ name: "InvalidAccessError" });
    await expect(subtle.sign("HMAC", aes, random(4))).rejects.toMatchObject({ name: "InvalidAccessError" });
    await expect(subtle.exportKey("raw", aes)).rejects.toMatchObject({ name: "InvalidAccessError" });
    await expect(subtle.importKey("raw", random(20), { name: "AES-GCM" }, false, ["encrypt"])).rejects.toMatchObject({ name: "DataError" });
    const raw = random(16);
    const open = await subtle.importKey("raw", raw, { name: "AES-GCM" }, true, ["encrypt"]);
    expect(new Uint8Array(await subtle.exportKey("raw", open))).toEqual(raw);
    raw.fill(0);
    expect(new Uint8Array(await subtle.exportKey("raw", open))).not.toEqual(raw);
  });
});
