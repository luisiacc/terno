import { describe, expect, it } from "vitest";
import { alike } from "./alike";

describe("alike (plan 425)", () => {
  it("compares plain data by content", () => {
    expect(alike({ a: [1, { b: "x" }], c: null }, { a: [1, { b: "x" }], c: null })).toBe(true);
    expect(alike({ a: [1, 2] }, { a: [1, 3] })).toBe(false);
    expect(alike({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(alike({ a: undefined }, { b: undefined })).toBe(false);
    expect(alike([1], { 0: 1 })).toBe(false);
    expect(alike(null, {})).toBe(false);
    expect(alike(undefined, undefined)).toBe(true);
    expect(alike(Number.NaN, Number.NaN)).toBe(false);
  });

  it("compares bytes by content", () => {
    expect(alike({ b: new Uint8Array([1, 2]) }, { b: new Uint8Array([1, 2]) })).toBe(true);
    expect(alike(new Uint8Array([1, 2]), new Uint8Array([1, 3]))).toBe(false);
    expect(alike(new Uint8Array([1]), [1])).toBe(false);
  });
});
