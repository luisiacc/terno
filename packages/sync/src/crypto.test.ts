import { fromBase64Url, RECORD_MAX_BYTES, SHARE_SIG_BYTES, SHARE_VERIFY_KEY_BYTES, toBase64Url, verifySharedSignature } from "@terno/cloud-protocol";
import { describe, expect, it } from "vitest";
import { deriveShareKeys, newRoot } from "./keys";
import { openAnswer, openRecord, pad, sealAnswer, sealRecord, SealTooLarge, unpad } from "./seal";
import { signRequest } from "./sign";
import { addressToken, callKey, callKeyAsync, canonicalJson, holdsToken, recordId } from "./tokens";

const utf8 = new TextEncoder();
const ROOT = new Uint8Array(32).fill(1);

describe("plan 320 §4.1–4.2, §5.1: keys, tokens, sealing and signing", () => {
  it("derives the same keys from the same R, different ones from another, and refuses a short R", async () => {
    const a = await deriveShareKeys(ROOT);
    const b = await deriveShareKeys(ROOT);
    const c = await deriveShareKeys(newRoot());
    expect(a.kIndex).toEqual(b.kIndex);
    expect(a.verifyKey).toEqual(b.verifyKey);
    expect(a.kIndex).not.toEqual(c.kIndex);
    expect(a.kIndex).not.toEqual(a.signingKey.ed25519);
    expect(a.verifyKey).toHaveLength(SHARE_VERIFY_KEY_BYTES);
    await expect(deriveShareKeys(new Uint8Array(16))).rejects.toThrow(RangeError);
  });

  it("names accounts, addresses, records and calls apart, with addresses normalized", async () => {
    const { kIndex } = await deriveShareKeys(ROOT);
    expect(holdsToken(kIndex, "gmail", " Ana@Example.com ")).toEqual(holdsToken(kIndex, "gmail", "ana@example.com"));
    expect(holdsToken(kIndex, "gmail", "ana@example.com")).not.toEqual(holdsToken(kIndex, "imap", "ana@example.com"));
    expect(addressToken(kIndex, "ANA@example.com")).toEqual(addressToken(kIndex, "ana@example.com"));
    expect(addressToken(kIndex, "ana@example.com")).not.toEqual(holdsToken(kIndex, "gmail", "ana@example.com"));
    // frame's length prefixes: ("ab","c") and ("a","bc") are different ids
    expect(recordId(kIndex, "ab", "c")).not.toEqual(recordId(kIndex, "a", "bc"));
    expect(callKey(kIndex, "anthropic/claude-sonnet-5-5", "{}")).toHaveLength(32);
    expect(callKey(kIndex, "anthropic/claude-sonnet-5-5", "{}")).not.toEqual(callKey(kIndex, "openai/gpt-6-luna", "{}"));
  });

  it("the call key through WebCrypto is the same bytes", async () => {
    const { kIndex } = await deriveShareKeys(ROOT);
    const request = `["terno/request/v1","Read it.",[["user","${"é".repeat(20_000)}"]]]`;
    expect(await callKeyAsync(kIndex, "terno-ai/anthropic/claude-sonnet-5-5", request)).toEqual(callKey(kIndex, "terno-ai/anthropic/claude-sonnet-5-5", request));
  });

  it("canonical JSON sorts keys at every depth, keeps strings as given and refuses what JSON can't say", () => {
    expect(canonicalJson({ b: 1, a: [{ d: true, c: null }, undefined], e: undefined, s: "é\n" })).toBe('{"a":[{"c":null,"d":true},null],"b":1,"s":"é\\n"}');
    // no Unicode normalization: composed and decomposed é differ
    expect(canonicalJson("é")).not.toBe(canonicalJson("é"));
    expect(() => canonicalJson({ x: Number.NaN })).toThrow(TypeError);
    expect(() => canonicalJson(1n)).toThrow(TypeError);
  });

  it("pads to the block with the length up front, and refuses padding that was touched", () => {
    expect(pad(new Uint8Array(60), 64)).toHaveLength(64);
    expect(pad(new Uint8Array(61), 64)).toHaveLength(128);
    expect(pad(new Uint8Array(0), 512)).toHaveLength(512);
    const padded = pad(utf8.encode("hello"), 64);
    expect(unpad(padded)).toEqual(utf8.encode("hello"));
    padded[63] = 1;
    expect(unpad(padded)).toBeNull();
  });

  it("a record opens only with its kind, id, epoch, clock and holds, under its key, untouched", async () => {
    const { kSeal } = await deriveShareKeys(ROOT);
    const other = (await deriveShareKeys(newRoot())).kSeal;
    const ad = { kind: "setting", id: new Uint8Array(32).fill(2), epoch: 1, hlc: "001765000000000:000000:inst_abcdef12", holds: "aG9sZHM" };
    const sealed = await sealRecord(kSeal, ad, utf8.encode('{"v":1}'));
    expect(sealed.length).toBe(12 + 64 + 16);
    expect(await openRecord(kSeal, ad, sealed)).toEqual(utf8.encode('{"v":1}'));
    for (const changed of [{ ...ad, kind: "pin" }, { ...ad, id: new Uint8Array(32).fill(3) }, { ...ad, epoch: 2 }, { ...ad, hlc: "001765000000001:000000:inst_abcdef12" }, { ...ad, holds: "" }, { ...ad, holds: "b3RoZXI" }]) {
      expect(await openRecord(kSeal, changed, sealed)).toBeNull();
    }
    expect(await openRecord(other, ad, sealed)).toBeNull();
    const flipped = sealed.slice();
    flipped[20]! ^= 1;
    expect(await openRecord(kSeal, ad, flipped)).toBeNull();
    expect(await openRecord(kSeal, ad, sealed.subarray(0, 20))).toBeNull();
    // fresh IVs: the same value seals differently
    expect(await sealRecord(kSeal, ad, utf8.encode('{"v":1}'))).not.toEqual(sealed);
  });

  it("answers pad to 512 bytes and bind their call key; a value too large to sync says so", async () => {
    const { kSeal } = await deriveShareKeys(ROOT);
    const ad = { key: new Uint8Array(32).fill(4), epoch: 1 };
    const sealed = await sealAnswer(kSeal, ad, utf8.encode("an answer"));
    expect(sealed.length).toBe(12 + 512 + 16);
    expect(await openAnswer(kSeal, ad, sealed)).toEqual(utf8.encode("an answer"));
    expect(await openAnswer(kSeal, { ...ad, key: new Uint8Array(32).fill(5) }, sealed)).toBeNull();
    const recordAd = { kind: "setting", id: new Uint8Array(32), epoch: 1, hlc: "001765000000000:000000:inst_abcdef12", holds: "" };
    // IV and tag (28 bytes) beside whole 64-byte blocks holding the length and the value
    const largest = Math.floor((RECORD_MAX_BYTES - 28) / 64) * 64 - 4;
    expect((await sealRecord(kSeal, recordAd, new Uint8Array(largest))).length).toBeLessThanOrEqual(RECORD_MAX_BYTES);
    await expect(sealRecord(kSeal, recordAd, new Uint8Array(largest + 1))).rejects.toThrow(SealTooLarge);
  });

  it("a device's hybrid signature verifies under the object's check, bound to its route, epoch, install and body", async () => {
    const { signingKey, verifyKey } = await deriveShareKeys(ROOT);
    // WebCrypto's ML-DSA-65 where the platform has it (Node 24 here), off the event loop
    expect("webCrypto" in signingKey.mlDsa).toBe(true);
    const body = utf8.encode('{"epoch":1,"records":[]}');
    const sig = await signRequest(signingKey, "records/push", 1, "inst_abcdef12", body);
    expect(fromBase64Url(sig)).toHaveLength(SHARE_SIG_BYTES);
    expect(await verifySharedSignature(verifyKey, sig, "records/push", 1, "inst_abcdef12", body)).toBe(true);
    expect(await verifySharedSignature(verifyKey, sig, "calls/put", 1, "inst_abcdef12", body)).toBe(false);
    expect(await verifySharedSignature(verifyKey, sig, "records/push", 1, "inst_abcdef12", utf8.encode("{}"))).toBe(false);
    expect(await verifySharedSignature((await deriveShareKeys(newRoot())).verifyKey, sig, "records/push", 1, "inst_abcdef12", body)).toBe(false);
    expect(await verifySharedSignature(verifyKey, toBase64Url(new Uint8Array(SHARE_SIG_BYTES)), "records/push", 1, "inst_abcdef12", body)).toBe(false);
    // either half flipped is refused: the object needs both
    for (const at of [10, 64 + 100]) {
      const bytes = fromBase64Url(sig)!;
      bytes[at]! ^= 1;
      expect(await verifySharedSignature(verifyKey, toBase64Url(bytes), "records/push", 1, "inst_abcdef12", body)).toBe(false);
    }
  });

  it("noble's ML-DSA (a platform without it in WebCrypto) makes the same key, and its signatures verify alike", async () => {
    const web = await deriveShareKeys(ROOT);
    const noble = await deriveShareKeys(ROOT, { webCrypto: false });
    expect("noble" in noble.signingKey.mlDsa).toBe(true);
    expect(noble.verifyKey).toEqual(web.verifyKey);
    const body = utf8.encode("{}");
    expect(await verifySharedSignature(web.verifyKey, await signRequest(noble.signingKey, "clear", 2, "inst_abcdef12", body), "clear", 2, "inst_abcdef12", body)).toBe(true);
  });
});
