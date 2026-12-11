import { describe, expect, it } from "vitest";
import { installCrypto, type RandomSource } from "./crypto";
import { subtle } from "./subtle";

const source: RandomSource = {
  getRandomValues: (a) => {
    new Uint8Array(a.buffer, a.byteOffset, a.byteLength).fill(7);
    return a;
  },
  randomUUID: () => "00000000-0000-4000-8000-000000000000",
};

describe("plan 376: crypto for an engine with none", () => {
  it("installs random values, ids and the subtle subset", () => {
    const scope: { crypto?: Partial<Crypto> } = {};
    installCrypto(scope, source);
    const a = new Uint8Array(4);
    expect(scope.crypto!.getRandomValues!(a)).toBe(a);
    expect([...a]).toEqual([7, 7, 7, 7]);
    expect(scope.crypto!.randomUUID!()).toBe("00000000-0000-4000-8000-000000000000");
    expect(scope.crypto!.subtle).toBe(subtle);
  });

  it("keeps WebCrypto's checks: integer arrays only, 65,536 bytes at most", () => {
    const scope: { crypto?: Partial<Crypto> } = {};
    installCrypto(scope, source);
    expect(() => scope.crypto!.getRandomValues!(new Float32Array(2) as never)).toThrow(expect.objectContaining({ name: "TypeMismatchError" }));
    expect(() => scope.crypto!.getRandomValues!(new Uint8Array(65537))).toThrow(expect.objectContaining({ name: "QuotaExceededError" }));
    expect(scope.crypto!.getRandomValues!(new Uint32Array(16384))).toHaveLength(16384);
  });

  it("leaves what the engine already has", () => {
    const own = { getRandomValues: () => null, randomUUID: () => "own", subtle: {} };
    const scope = { crypto: own as unknown as Partial<Crypto> };
    installCrypto(scope, source);
    expect(scope.crypto).toBe(own);
    expect(scope.crypto.randomUUID!()).toBe("own");
    expect(scope.crypto.subtle).toEqual({});
  });
});
