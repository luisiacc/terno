import { describe, expect, it } from "vitest";
import { rippleFor } from "./press";

describe("Android's ripple (plan 384 §4)", () => {
  it("is a bounded foreground ripple on rows, an unbounded 24 dp one on icon buttons, in the state layer's colour", () => {
    expect(rippleFor("android", "#0001")).toEqual({ android_ripple: { color: "#0001", foreground: true } });
    expect(rippleFor("android", "#0001", "icon")).toEqual({ android_ripple: { color: "#0001", borderless: true, radius: 24 } });
  });

  it("goes under a see-through row's words (plan 530)", () => {
    expect(rippleFor("android", "#0001", "under")).toEqual({ android_ripple: { color: "#0001", foreground: false } });
  });

  it("is nothing on iOS, which keeps its pressed fills", () => {
    expect(rippleFor("ios", "#0001")).toEqual({});
    expect(rippleFor("ios", "#0001", "icon")).toEqual({});
  });
});
