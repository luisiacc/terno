import { describe, expect, it } from "vitest";
import { errorResponse } from "./api";
import { toBase64Url } from "./base64url";
import {
  callsClaimResponse,
  compareHlc,
  formatHlc,
  frame,
  hlcTooFar,
  homesSetRequest,
  parseHlc,
  PUSH_MAX_RECORDS,
  recordsPullResponse,
  recordsPushRequest,
  signedMessage,
  verifySharedSignature,
} from "./share";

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
    // the route, epoch and install are bound in: no two of them sign the same message; the body by its SHA-256 (A14)
    const body = new TextEncoder().encode("{}");
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", body));
    expect(await signedMessage("records/push", 1, "inst_abcdef12", body)).toEqual(frame("terno/sig/records/push/v1", 1, "inst_abcdef12", digest));
    expect(toHex(await signedMessage("calls/put", 1, "inst_abcdef12", body))).not.toBe(toHex(await signedMessage("clear", 1, "inst_abcdef12", body)));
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

  it("the object verifies a request's signature with WebCrypto, and nothing else passes", async () => {
    const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as unknown as { privateKey: Parameters<typeof crypto.subtle.sign>[1]; publicKey: Parameters<typeof crypto.subtle.exportKey>[1] };
    const pub = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
    const body = new TextEncoder().encode(JSON.stringify({ epoch: 1, records: [record] }));
    const sig = toBase64Url(new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, pair.privateKey, new Uint8Array(await signedMessage("records/push", 1, "inst_abcdef12", body)))));
    expect(await verifySharedSignature(pub, sig, "records/push", 1, "inst_abcdef12", body)).toBe(true);
    expect(await verifySharedSignature(pub, sig, "homes/set", 1, "inst_abcdef12", body)).toBe(false);
    expect(await verifySharedSignature(pub, sig, "records/push", 2, "inst_abcdef12", body)).toBe(false);
    expect(await verifySharedSignature(pub, sig, "records/push", 1, "inst_other123", body)).toBe(false);
    expect(await verifySharedSignature(pub, sig, "records/push", 1, "inst_abcdef12", new TextEncoder().encode("{}"))).toBe(false);
    expect(await verifySharedSignature(pub, null, "records/push", 1, "inst_abcdef12", body)).toBe(false);
    expect(await verifySharedSignature(pub, "!!", "records/push", 1, "inst_abcdef12", body)).toBe(false);
  });
});
