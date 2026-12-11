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
    expect(scope.crypto!.subtle!.importKey).toBe(subtle.importKey);
  });

  it("plan 376, Astra's review of step 2 (3): digests by the platform's native digest, given a copy", async () => {
    const seen: [string, Uint8Array][] = [];
    const scope: { crypto?: Partial<Crypto> } = {};
    installCrypto(scope, { ...source, digest: async (hash, data) => (seen.push([hash, data]), new Uint8Array([1, 2]).buffer) });
    const data = new Uint8Array([9, 9, 9]);
    expect(new Uint8Array(await scope.crypto!.subtle!.digest({ name: "sha-256" }, data.subarray(1)))).toEqual(new Uint8Array([1, 2]));
    expect(seen).toEqual([["SHA-256", new Uint8Array([9, 9])]]);
    expect(seen[0]![1].buffer).not.toBe(data.buffer);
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
