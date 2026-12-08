import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { describe, expect, it, vi } from "vitest";
import { errorResponse } from "./api";
import { fromBase64Url, toBase64Url } from "./base64url";
import {
  callsClaimResponse,
  compareHlc,
  formatHlc,
  frame,
  hlcTooFar,
  homesSetRequest,
  PAIR_MSG_MAX_BYTES,
  pairMsgRequest,
  parseHlc,
  PUSH_MAX_RECORDS,
  recordsPullResponse,
  recordsPushRequest,
  SHARE_SIG_BYTES,
  SHARE_SIG_TEXT_LENGTH,
  SHARE_VERIFY_KEY_BYTES,
  signedMessage,
  startOverRequest,
  verifySharedSignature,
} from "./share";

// counts the decodes: a signature header of the wrong length is refused before one (the post-quantum review, G9)
vi.mock("./base64url", async (importOriginal) => {
  const real = await importOriginal<typeof import("./base64url")>();
  return { ...real, fromBase64Url: vi.fn(real.fromBase64Url) };
});

const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const KEY = toBase64Url(new Uint8Array(32).fill(7));
const HLC = formatHlc({ wall: 1_765_000_000_000, counter: 3, installId: "inst_abcdef12" });
const record = { id: KEY, kind: "setting", holds: "", hlc: HLC, ct: "AAAA" };
const META = { time: 1, gen: 0, seq: 5, epoch: 1 };

describe("plan 320: the share wire contract", () => {
  it("frames each part as a 4-byte big-endian length and its bytes; numbers as decimal strings", async () => {
    expect(toHex(frame("ab", new Uint8Array([1, 2, 3]), 12))).toBe("00000002" + "6162" + "00000003" + "010203" + "00000002" + "3132");
    expect(frame(12)).toEqual(frame("12"));
    expect(toHex(frame(""))).toBe("00000000");
    expect(() => frame(-1)).toThrow(RangeError);
    expect(() => frame(1.5)).toThrow(RangeError);
    // the route, epoch and install are bound in: no two of them sign the same message; the body by its SHA-512 (A14; the
    // post-quantum review's G5: ML-DSA-65's 192-bit collision strength)
    const body = new TextEncoder().encode("{}");
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-512", body));
    expect(await signedMessage("records/push", 1, "inst_abcdef12", body)).toEqual(frame("terno/sig/records/push/v2", 1, "inst_abcdef12", digest));
    expect(toHex(await signedMessage("calls/put", 1, "inst_abcdef12", body))).not.toBe(toHex(await signedMessage("clear", 1, "inst_abcdef12", body)));
    // an epoch's start is signed under its new key in its own domain (A4)
    expect(await signedMessage("start-over", 2, "inst_abcdef12", body)).toEqual(frame("terno/sig/start-over/v2", 2, "inst_abcdef12", digest));
  });

  it("a clock is a string that sorts as the clock does, and the object refuses one more than 5 minutes ahead", () => {
    expect(HLC).toBe("001765000000000:000003:inst_abcdef12");
    expect(parseHlc(HLC)).toEqual({ wall: 1_765_000_000_000, counter: 3, installId: "inst_abcdef12" });
    expect(parseHlc("1765000000000:3:inst")).toBeNull();
    const later = formatHlc({ wall: 1_765_000_000_000, counter: 10, installId: "inst_abcdef12" });
    const nextMs = formatHlc({ wall: 1_765_000_000_001, counter: 0, installId: "inst_00000000" });
    expect([nextMs, later, HLC].sort(compareHlc)).toEqual([HLC, later, nextMs]);
    expect(hlcTooFar(HLC, 1_765_000_000_000 - 5 * 60_000)).toBe(false);
    expect(hlcTooFar(HLC, 1_765_000_000_000 - 5 * 60_000 - 1)).toBe(true);
    expect(hlcTooFar("garbage", 0)).toBe(true);
  });

  it("requests are strict, responses keep what they know and drop the rest", () => {
    expect(recordsPushRequest.safeParse({ epoch: 1, records: [record] }).success).toBe(true);
    expect(recordsPushRequest.safeParse({ epoch: 1, records: [{ ...record, extra: 1 }] }).success).toBe(false);
    expect(recordsPushRequest.safeParse({ epoch: 1, records: [{ ...record, kind: "a/b" }] }).success).toBe(false);
    expect(recordsPushRequest.safeParse({ epoch: 1, records: [{ ...record, holds: "short" }] }).success).toBe(false);
    // only a seed push carries more than an ordinary push's records
    const many = Array.from({ length: PUSH_MAX_RECORDS + 1 }, () => record);
    expect(recordsPushRequest.safeParse({ epoch: 1, records: many }).success).toBe(false);
    expect(recordsPushRequest.safeParse({ epoch: 1, records: many, seedFamily: "settings" }).success).toBe(true);
    expect(homesSetRequest.safeParse({ op: "take", epoch: 1, token: KEY, replaces: null }).success).toBe(true);
    expect(homesSetRequest.safeParse({ op: "take", epoch: 1, token: KEY }).success).toBe(false);

    const granted = callsClaimResponse.parse({ ...META, state: "granted", lease: "lease_12345678", future: true });
    expect(granted).toEqual({ ...META, state: "granted", lease: "lease_12345678" });
    expect(callsClaimResponse.safeParse({ ...META, state: "granted" }).success).toBe(false);
    expect(callsClaimResponse.safeParse({ state: "held", until: 5 }).success).toBe(false);
    const page = recordsPullResponse.parse({ ...META, records: [{ ...record, later: 1 }], cursors: [{ holds: "", after: 5 }], more: false, homes: [] });
    expect(page.records[0]).toEqual(record);
    expect(errorResponse.parse({ error: "clock", time: 9 })).toEqual({ error: "clock", time: 9 });
    expect(errorResponse.parse({ error: "not_member", epoch: 2 })).toEqual({ error: "not_member", epoch: 2 });
  });

  it("the object verifies a request's hybrid signature (Ed25519 and ML-DSA-65, both required), and nothing else passes", async () => {
    const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as unknown as { privateKey: Parameters<typeof crypto.subtle.sign>[1]; publicKey: Parameters<typeof crypto.subtle.exportKey>[1] };
    const dsa = ml_dsa65.keygen(new Uint8Array(32).fill(9));
    const pub = new Uint8Array([...new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer), ...dsa.publicKey]);
    expect(pub).toHaveLength(SHARE_VERIFY_KEY_BYTES);
    const body = new TextEncoder().encode(JSON.stringify({ epoch: 1, records: [record] }));
    const sign = async (route: "records/push" | "homes/set", message?: Uint8Array) => {
      const m = message ?? (await signedMessage(route, 1, "inst_abcdef12", body));
      return [new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, pair.privateKey, new Uint8Array(m))), ml_dsa65.sign(m, dsa.secretKey)] as const;
    };
    const [ed, pq] = await sign("records/push");
    const sig = toBase64Url(new Uint8Array([...ed, ...pq]));
    expect(ed.length + pq.length).toBe(SHARE_SIG_BYTES);
    expect(await verifySharedSignature(pub, sig, "records/push", 1, "inst_abcdef12", body)).toBe(true);
    expect(await verifySharedSignature(pub, sig, "homes/set", 1, "inst_abcdef12", body)).toBe(false);
    expect(await verifySharedSignature(pub, sig, "records/push", 2, "inst_abcdef12", body)).toBe(false);
    expect(await verifySharedSignature(pub, sig, "records/push", 1, "inst_other123", body)).toBe(false);
    expect(await verifySharedSignature(pub, sig, "records/push", 1, "inst_abcdef12", new TextEncoder().encode("{}"))).toBe(false);
    expect(await verifySharedSignature(pub, null, "records/push", 1, "inst_abcdef12", body)).toBe(false);
    expect(await verifySharedSignature(pub, "!!", "records/push", 1, "inst_abcdef12", body)).toBe(false);
    // a header of any other length is refused without decoding it (G9), however long
    expect(sig).toHaveLength(SHARE_SIG_TEXT_LENGTH);
    vi.mocked(fromBase64Url).mockClear();
    for (const wrong of [sig.slice(1), `${sig}A`, "A".repeat(1_000_000)]) expect(await verifySharedSignature(pub, wrong, "records/push", 1, "inst_abcdef12", body)).toBe(false);
    expect(fromBase64Url).not.toHaveBeenCalled();
    // either half alone, or either half wrong, is refused: one half from another route's signature
    const [edOther, pqOther] = await sign("homes/set");
    expect(await verifySharedSignature(pub, toBase64Url(new Uint8Array([...edOther, ...pq])), "records/push", 1, "inst_abcdef12", body)).toBe(false);
    expect(await verifySharedSignature(pub, toBase64Url(new Uint8Array([...ed, ...pqOther])), "records/push", 1, "inst_abcdef12", body)).toBe(false);
    expect(await verifySharedSignature(pub, toBase64Url(ed), "records/push", 1, "inst_abcdef12", body)).toBe(false);
    expect(await verifySharedSignature(pub.subarray(0, 32), toBase64Url(ed), "records/push", 1, "inst_abcdef12", body)).toBe(false);
    // a v1 signature (Ed25519 over the v1 message) never verifies
    const v1 = frame("terno/sig/records/push/v1", 1, "inst_abcdef12", new Uint8Array(await crypto.subtle.digest("SHA-256", body)));
    const [edV1, pqV1] = await sign("records/push", v1);
    expect(await verifySharedSignature(pub, toBase64Url(new Uint8Array([...edV1, ...pqV1])), "records/push", 1, "inst_abcdef12", body)).toBe(false);
    // nor one over the body's SHA-256 (G5)
    const sha256 = frame("terno/sig/records/push/v2", 1, "inst_abcdef12", new Uint8Array(await crypto.subtle.digest("SHA-256", body)));
    const [edOld, pqOld] = await sign("records/push", sha256);
    expect(await verifySharedSignature(pub, toBase64Url(new Uint8Array([...edOld, ...pqOld])), "records/push", 1, "inst_abcdef12", body)).toBe(false);
  });

  it("an epoch's verify key on the wire is the hybrid key's size exactly; a pairing message has room for ML-KEM", () => {
    expect([ml_dsa65.lengths.publicKey, ml_dsa65.lengths.signature]).toEqual([SHARE_VERIFY_KEY_BYTES - 32, SHARE_SIG_BYTES - 64]);
    const key = (n: number) => toBase64Url(new Uint8Array(n));
    expect(startOverRequest.safeParse({ epoch: 2, verifyKey: key(SHARE_VERIFY_KEY_BYTES) }).success).toBe(true);
    expect(startOverRequest.safeParse({ epoch: 2, verifyKey: key(32) }).success).toBe(false);
    expect(startOverRequest.safeParse({ epoch: 2, verifyKey: key(SHARE_VERIFY_KEY_BYTES + 1) }).success).toBe(false);
    // a pairing message carries a share and ML-KEM-768's key (the largest), nothing much past it
    expect(pairMsgRequest.safeParse({ pairingId: "pair_12345678", step: "ya", data: key(PAIR_MSG_MAX_BYTES) }).success).toBe(true);
    expect(pairMsgRequest.safeParse({ pairingId: "pair_12345678", step: "ya", data: key(PAIR_MSG_MAX_BYTES + 64) }).success).toBe(false);
  });
});
