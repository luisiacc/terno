import { expect, it } from "vitest";
import { falloff, warms, warmthOf } from "./light-falloff";

it("a light is full at its middle, eases out and is gone at its reach", () => {
  expect([0, 0.125, 0.5, 1, 2].map(falloff)).toEqual([1, 0.89, 0.4, 0, 0]);
});

it("What matters warms with what's late: not at all with nothing, plainly at one, full from four", () => {
  expect([0, 1, 2, 4, 9].map((n) => Number(warmthOf(n).toFixed(2)))).toEqual([0, 0.4, 0.6, 1, 1]);
});

it("the warm light eases only for a change between two answers of one space (plan 530)", () => {
  const a = { late: 3, space: "a" };
  expect(warms(a, { late: 2, space: "a" })).toBe(true);
  expect(warms(a, { ...a })).toBe(false);
  // a first answer, another space's, one going away
  for (const [was, now] of [[null, a], [{ late: null, space: "a" }, a], [a, { late: 0, space: "b" }], [a, { late: null, space: "a" }]] as const) expect(warms(was, now)).toBe(false);
});
