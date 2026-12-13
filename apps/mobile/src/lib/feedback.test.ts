import { describe, expect, it } from "vitest";
import { DEFAULT_FEEDBACK, feedbackOf, isBack } from "./feedback";

describe("plan 437: this phone's sounds and haptics", () => {
  it("none yet, or a file that isn't a record: all on, Hollow opening and Wood going back (the owner's picks)", () => {
    for (const text of [null, "", "not json", "[]", "3", "null"]) expect(feedbackOf(text)).toEqual(DEFAULT_FEEDBACK);
    expect(DEFAULT_FEEDBACK).toEqual({ haptics: true, sounds: true, open: "hollow", back: "wood" });
  });

  it("reads what was written; what's missing or unknown (a sound a later build dropped, Wood for opening) is its default", () => {
    expect(feedbackOf(JSON.stringify({ haptics: false, sounds: false, open: "warm", back: "wood" }))).toEqual({ haptics: false, sounds: false, open: "warm", back: "wood" });
    expect(feedbackOf(JSON.stringify({ open: "pad", back: "air" }))).toEqual({ ...DEFAULT_FEEDBACK, open: "pad", back: "air" });
    expect(feedbackOf(JSON.stringify({ haptics: "no", open: "wood", back: "chime" }))).toEqual(DEFAULT_FEEDBACK);
    expect(feedbackOf(JSON.stringify({ sounds: false }))).toEqual({ ...DEFAULT_FEEDBACK, sounds: false });
  });

  it("§14: an opening the first five offered (Felt was the default) reads as Hollow; the going-back choice stays", () => {
    for (const open of ["bubble", "marimba", "glass", "felt", "air"]) expect(feedbackOf(JSON.stringify({ open, back: "felt" }))).toEqual({ ...DEFAULT_FEEDBACK, open: "hollow", back: "felt" });
  });

  it("a back is the person's: the native stack's back button or swipe (a POP from its screen), or a GO_BACK they asked for; the app leaving on its own isn't (Astra's reviews: plan, 5; code, 2)", () => {
    expect(isBack({ type: "POP", source: "reader-1" }, "reader-1")).toBe(true);
    expect(isBack({ type: "GO_BACK" }, "reader-1", true)).toBe(true);
    // router.dismiss(), router.back(), a notification clearing the stack, a replace, a push
    expect([{ type: "POP" }, { type: "GO_BACK" }, { type: "POP_TO_TOP" }, { type: "POP_TO" }, { type: "REPLACE" }, { type: "NAVIGATE" }].map((a) => isBack(a, "reader-1"))).toEqual([false, false, false, false, false, false]);
    expect(isBack({ type: "REPLACE" }, "reader-1", true)).toBe(false);
    expect(isBack(undefined, "reader-1", true)).toBe(false);
    // another screen's pop (Codex's review of §11, 8)
    expect(isBack({ type: "POP", source: "settings-1" }, "reader-1")).toBe(false);
  });
});
