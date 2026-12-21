import { expect, it } from "vitest";
import { falloff, warmthOf } from "./light-falloff";

it("a light is full at its middle, eases out and is gone at its reach", () => {
  expect([0, 0.125, 0.5, 1, 2].map(falloff)).toEqual([1, 0.89, 0.4, 0, 0]);
});

it("What matters warms with what's late: not at all with nothing, plainly at one, full from four", () => {
  expect([0, 1, 2, 4, 9].map((n) => Number(warmthOf(n).toFixed(2)))).toEqual([0, 0.4, 0.6, 1, 1]);
});
