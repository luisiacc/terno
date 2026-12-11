import { describe, expect, it } from "vitest";
import { readOnOpen } from "./read-on-open";

describe("reading on open (plan 377 step 3)", () => {
  it("marks an unread conversation read once it's loaded, never in a preview", () => {
    expect(readOnOpen(false, { loaded: false, unread: false, preview: false })).toEqual({ looked: false, mark: false });
    expect(readOnOpen(false, { loaded: true, unread: true, preview: true })).toEqual({ looked: false, mark: false });
    expect(readOnOpen(false, { loaded: true, unread: true, preview: false })).toEqual({ looked: true, mark: true });
  });

  // Astra's review, 6: Mark Unread in the reader was read again at once
  it("leaves a conversation marked unread after the opening that saw it", () => {
    const opened = readOnOpen(false, { loaded: true, unread: false, preview: false });
    expect(opened).toEqual({ looked: true, mark: false });
    expect(readOnOpen(opened.looked, { loaded: true, unread: true, preview: false })).toEqual({ looked: true, mark: false });
  });
});
