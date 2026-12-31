// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { barHeight } from "./dictation-wave";

vi.mock("~/lib/appearance", () => ({ motionMs: () => 0, useAppearance: () => "" }));

it("a quiet room is a dot, a speaking voice most of the row, a shout no taller than it (plan 588)", () => {
  expect(barHeight(0)).toBe(2);
  expect(barHeight(0.12)).toBe(2);
  expect(barHeight(0.7)).toBeGreaterThan(12);
  expect(barHeight(1)).toBe(22);
});
