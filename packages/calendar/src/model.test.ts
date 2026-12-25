import { describe, expect, it } from "vitest";
import { isLong } from "./model";

describe("the calendar model", () => {
  it("long means more than 24 hours", () => {
    expect(isLong(0, 86_400_000)).toBe(false);
    expect(isLong(0, 86_400_001)).toBe(true);
  });
});
