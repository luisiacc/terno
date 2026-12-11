import { describe, expect, it } from "vitest";
import { fadeDone, fadeStart, fadeTo, fading } from "./fade";

describe("a model's words fading in (plan 380)", () => {
  it("a word reaches the ink two steps after it came; more words keep what was shown", () => {
    let f = fadeStart("Hi");
    expect(f).toEqual({ text: "Hi", settled: 0, mid: 0 });
    f = fadeTo(f, "Hi", true);
    expect(f).toEqual({ text: "Hi", settled: 0, mid: 2 });
    f = fadeTo(f, "Hi Marta", false);
    expect(f).toEqual({ text: "Hi Marta", settled: 0, mid: 2 });
    f = fadeTo(f, "Hi Marta", true);
    expect(f).toEqual({ text: "Hi Marta", settled: 2, mid: 8 });
    f = fadeTo(f, "Hi Marta", true);
    expect(fading(f)).toBe(false);
  });

  it("another text starts again; done is all in the ink", () => {
    expect(fadeTo(fadeDone("Old summary"), "New", false)).toEqual(fadeStart("New"));
    expect(fading(fadeDone("x"))).toBe(false);
  });
});
