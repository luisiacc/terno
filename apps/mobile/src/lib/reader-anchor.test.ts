import { describe, expect, it } from "vitest";
import { anchorOffset, readerAnchor } from "./reader-anchor";

describe("the reader's anchor (plan 400, Astra's review, 13)", () => {
  it("puts the message asked for just under the bar; one in view at rest isn't moved (no negative offset, Astra's code review 8)", () => {
    expect(anchorOffset(600, 100)).toBe(500);
    expect(anchorOffset(40, 100)).toBeNull();
    expect(anchorOffset(100, 100)).toBeNull();
    expect(anchorOffset(300, 0)).toBe(300);
    expect(anchorOffset(0, 0)).toBeNull();
    // corrected once, then what's above it shrank: back to the top, never below 0
    const a = readerAnchor();
    expect(a.placed(40, 100)).toBeNull();
    expect(a.placed(600, 100)).toBe(500);
    expect(a.placed(40, 100)).toBe(0);
  });

  it("follows the message as what's above it grows: each layout gives the offset that puts it back", () => {
    const a = readerAnchor();
    expect(a.resized(100)).toBeNull();
    expect(a.placed(600, 100)).toBe(500);
    // an earlier message's HTML measured itself 900 taller
    expect(a.placed(1500, 100)).toBe(1400);
    // the content grew below (an offset it was too short for may reach now): the same place again
    expect(a.resized(100)).toBe(1400);
  });

  it("stops once the user takes the scroll view", () => {
    const a = readerAnchor();
    expect(a.placed(600, 100)).toBe(500);
    a.release();
    expect(a.placed(1500, 100)).toBeNull();
    expect(a.resized(100)).toBeNull();
  });

  it("holds once it has placed a message, until it's released (plan 477 §3)", () => {
    const a = readerAnchor();
    expect(a.holds()).toBe(false);
    a.placed(600, 100);
    expect(a.holds()).toBe(true);
    a.release();
    expect(a.holds()).toBe(false);
  });
});
