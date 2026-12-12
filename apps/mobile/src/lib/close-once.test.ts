import { describe, expect, it } from "vitest";
import { closeOnce } from "./close-once";

describe("the Mail menu closes once (Astra's review of plan 419, 12)", () => {
  it("a second press while it fades is nothing: the first row chosen is the one done", () => {
    const once = closeOnce<string>();
    once.opened();
    const at = once.begin("sent");
    expect(once.begin("trash")).toBeNull();
    expect(once.end(at!)).toEqual({ row: "sent" });
  });

  it("shut from outside meanwhile (the screen left): what was chosen never happens", () => {
    const once = closeOnce<string>();
    once.opened();
    const at = once.begin("sent")!;
    once.shut();
    expect(once.end(at)).toBeNull();
    // the next opening closes as new
    once.opened();
    const next = once.begin(null)!;
    expect(once.end(at)).toBeNull();
    expect(once.end(next)).toEqual({ row: null });
  });
});
