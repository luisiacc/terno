import { ed25519 } from "@noble/curves/ed25519.js";
import { bytesToNumberLE, concatBytes, numberToBytesLE } from "@noble/curves/utils.js";
import { sha512 } from "@noble/hashes/sha2.js";
import { describe, expect, it } from "vitest";
import { DIGEST_SLICE, SubtleKey, subtle } from "./subtle";

// Node's WebCrypto is the oracle: every answer this subset gives must be the one a real crypto.subtle gives.
const real = globalThis.crypto.subtle;
const enc = (s: string) => new TextEncoder().encode(s);
const hex = (b: ArrayBuffer) => Buffer.from(b).toString("hex");
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
/** Node throws some import errors before its promise: either way, the error's name */
const settle = async (call: () => Promise<unknown>) => {
  try {
    await call();
    return "ok";
  } catch (error) {
    return (error as DOMException).name;
  }
};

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
    // Astra's review of step 2 (11): the phone opens what the desktop sealed
    const fromNode = await real.encrypt({ name: "AES-GCM", iv, additionalData }, theirs, enc("from the desktop"));
    expect(new TextDecoder().decode(await subtle.decrypt({ name: "AES-GCM", iv, additionalData }, mine, fromNode))).toBe("from the desktop");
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

  it("Astra's review of step 2 (3): without a native digest, a big one hashes in runs of slices, letting the thread go between them", async () => {
    const big = new Uint8Array(32 * 1024 * 1024 + 3);
    big[DIGEST_SLICE * 7] = 1;
    const copy = big.slice();
    let ticks = 0;
    const timer = setInterval(() => ticks++, 0);
    const hashing = subtle.digest("SHA-256", big);
    big.fill(2); // WebCrypto copies at the call: a later change is not hashed
    const digest = await hashing.finally(() => clearInterval(timer));
    expect(hex(digest)).toBe(hex(await real.digest("SHA-256", copy)));
    expect(ticks).toBeGreaterThan(0);
  });

  it("Astra's review of step 2 (1): a key's bytes, algorithm, uses and extractability can't be read or changed by its holder", async () => {
    const raw = random(32);
    const uses: KeyUsage[] = ["encrypt"];
    const key = await subtle.importKey("raw", raw, { name: "AES-GCM" }, false, uses);
    uses.push("decrypt");
    expect(key.usages).toEqual(["encrypt"]);
    expect(Reflect.set(key, "extractable", true)).toBe(false);
    expect(Reflect.set(key.algorithm, "name", "HMAC")).toBe(false);
    expect(() => (key.usages as KeyUsage[]).push("decrypt")).toThrow(TypeError);
    expect(Object.values(key).some((v) => v instanceof Uint8Array)).toBe(false);
    expect((SubtleKey as unknown as { bytes?: unknown }).bytes).toBeUndefined();
    expect(() => new (SubtleKey as unknown as new (...a: unknown[]) => SubtleKey)(Symbol("x"), "secret", { bytes: raw, algorithm: { name: "AES-GCM" }, extractable: true, usages: ["encrypt"] })).toThrow(TypeError);
    await expect(subtle.exportKey("raw", key)).rejects.toMatchObject({ name: "InvalidAccessError" });
    await expect(subtle.decrypt({ name: "AES-GCM", iv: random(12) }, key, random(32))).rejects.toMatchObject({ name: "InvalidAccessError" });
  });

  it("Astra's review of step 2 (9): refuses the uses and HMAC lengths Node refuses, with Node's error", async () => {
    const raw = random(16);
    const cases: [Parameters<typeof real.importKey>[2], KeyUsage[]][] = [
      [{ name: "AES-GCM" }, []],
      [{ name: "AES-GCM" }, ["sign"]],
      [{ name: "HMAC", hash: "SHA-256" }, []],
      [{ name: "HMAC", hash: "SHA-256" }, ["encrypt"]],
      [{ name: "HMAC", hash: "SHA-256", length: 129 } as HmacImportParams, ["sign"]],
      [{ name: "HMAC", hash: "SHA-256", length: 120 } as HmacImportParams, ["sign"]],
    ];
    for (const [algorithm, uses] of cases) {
      const theirs = await settle(() => real.importKey("raw", raw, algorithm, false, uses));
      const mine = await settle(() => subtle.importKey("raw", raw, algorithm as never, false, uses));
      expect(mine, JSON.stringify([algorithm, uses])).toBe(theirs);
    }
    const exact = await subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256", length: 128 }, false, ["sign"]);
    expect(exact.algorithm).toEqual({ name: "HMAC", hash: { name: "SHA-256" }, length: 128 });
    // a part of a byte is a length Node takes and this subset doesn't: refused plainly rather than read as another
    await expect(subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256", length: 125 }, false, ["sign"])).rejects.toMatchObject({ name: "NotSupportedError" });
    const pub = new Uint8Array(await real.exportKey("raw", ((await real.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair).publicKey));
    await expect(subtle.importKey("raw", pub, { name: "Ed25519" }, false, ["sign"])).rejects.toMatchObject({ name: "SyntaxError" });
  });

  it("Astra's review of step 2 (10): an IV other than the protocol's 12 bytes is refused plainly, never read as Node wouldn't", async () => {
    const key = await subtle.importKey("raw", random(16), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
    for (const size of [0, 8, 16]) {
      await expect(subtle.encrypt({ name: "AES-GCM", iv: random(size) }, key, enc("x"))).rejects.toMatchObject({ name: "NotSupportedError" });
      await expect(subtle.decrypt({ name: "AES-GCM", iv: random(size) }, key, random(32))).rejects.toMatchObject({ name: "NotSupportedError" });
    }
  });

  it("Astra's review of step 2 (4): Ed25519 accepts and refuses exactly what Node's verify does, mixed-order inputs too", async () => {
    const P = ed25519.Point;
    const L = P.Fn.ORDER;
    const mod = (x: bigint) => ((x % L) + L) % L;
    const k = (R: Uint8Array, pub: Uint8Array, msg: Uint8Array) => mod(bytesToNumberLE(sha512(concatBytes(R, pub, msg))));
    // a point of order 8 (libsodium's blocklist): adding it gives a key or nonce a torsion part
    const T8 = P.fromHex("26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05");
    const torsion = [0n, 1n, 2n, 3n, 4n, 5n, 6n, 7n].map((i) => T8.multiplyUnsafe(i));
    const msg = enc("entitlement");
    const a = 0x1234567890abcdefn;
    const A = P.BASE.multiply(a);
    const pub = A.toBytes();
    const vectors: [string, Uint8Array, Uint8Array][] = [];
    const sign = (r: bigint, R: Uint8Array, key: Uint8Array, extra = 0n) => concatBytes(R, numberToBytesLE(mod(r + k(R, key, msg) * a) + extra, 32));
    vectors.push(["honest", sign(7n, P.BASE.multiply(7n).toBytes(), pub), pub]);
    vectors.push(["S + L", sign(7n, P.BASE.multiply(7n).toBytes(), pub, L), pub]);
    vectors.push(["torsion in R", sign(9n, P.BASE.multiply(9n).add(T8).toBytes(), pub), pub]);
    const mixed = A.add(T8).toBytes();
    for (let r = 11n; r < 51n; r++) vectors.push([`torsion in A, r ${r}`, sign(r, P.BASE.multiply(r).toBytes(), mixed), mixed]);
    for (const [i, T] of torsion.entries()) {
      for (const [j, R] of torsion.entries()) vectors.push([`small-order A ${i}, R ${j}`, concatBytes(R.toBytes(), new Uint8Array(32)), T.toBytes()]);
      vectors.push([`small-order A ${i}, R = B`, concatBytes(P.BASE.toBytes(), numberToBytesLE(1n, 32)), T.toBytes()]);
    }
    const p = 2n ** 255n - 19n;
    for (const y of [0n, 1n, 4n]) vectors.push([`non-canonical A, y = p + ${y}`, concatBytes(P.ZERO.toBytes(), new Uint8Array(32)), numberToBytesLE(p + y, 32)]);
    let accepted = 0;
    for (const [name, sig, key] of vectors) {
      const theirs = await real.importKey("raw", key, { name: "Ed25519" }, false, ["verify"]).then((k) => real.verify({ name: "Ed25519" }, k, sig, msg), () => false);
      const mine = await subtle.importKey("raw", key, { name: "Ed25519" }, false, ["verify"]).then((k) => subtle.verify({ name: "Ed25519" }, k, sig, msg));
      expect(mine, name).toBe(theirs);
      if (theirs) accepted++;
    }
    // the set holds both answers: the honest signature and a torsion key whose challenge cancels its torsion part
    expect(accepted).toBeGreaterThan(1);
    expect(accepted).toBeLessThan(vectors.length / 2);
  });
});
