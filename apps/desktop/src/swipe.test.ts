import { describe, expect, it } from "vitest";
import { swipeCommand } from "./swipe";

describe("a three-finger swipe (plan 473)", () => {
  it("left goes back, right forward; up and down do nothing", () => {
    expect(["left", "right", "up", "down", ""].map(swipeCommand)).toEqual(["nav.back", "nav.forward", null, null, null]);
  });
});
