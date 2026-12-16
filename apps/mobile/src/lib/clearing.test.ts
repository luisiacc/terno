import { describe, expect, it } from "vitest";
import { clearing, type Clearing } from "./clearing";

/** an answer each step (a new object unless `same`), clear or not, in sight unless said */
type Step = { clear?: boolean; none?: true; same?: true; shown?: boolean; space?: string };
const run = (...steps: Step[]): boolean[] => {
  let s: Clearing | null = null;
  let answer: object | null = null;
  return steps.map((step) => {
    if (step.none) answer = null;
    else if (!step.same || !answer) answer = {};
    s = clearing(s, { space: step.space ?? "all", answer, clear: step.clear ?? false, shown: step.shown ?? true });
    return s.rising;
  });
};

describe("clearing (plan 477 §2)", () => {
  it("rises when an answer in sight says clear after one that didn't, and stays rising while it's clear", () => {
    expect(run({ clear: false }, { clear: true }, { clear: true }, { clear: true, same: true })).toEqual([false, true, true, true]);
  });

  it("never on the first answer, or when it was clear already", () => {
    expect(run({ none: true }, { clear: true })).toEqual([false, false]);
    expect(run({ clear: true }, { clear: true })).toEqual([false, false]);
  });

  it("never for an answer that came out of sight: nobody saw it change", () => {
    expect(run({ clear: false }, { clear: true, shown: false }, { clear: true, same: true })).toEqual([false, false, false]);
  });

  it("coming back, the answer drawn is where it stands: the next change in sight rises (Codex's code review, 4)", () => {
    // a quiet return (nothing missed, nothing asked), then the person's own Done
    expect(run({ clear: false }, { clear: false, same: true, shown: false }, { clear: false, same: true }, { clear: true })).toEqual([false, false, false, true]);
    // coming back clear, it stays still
    expect(run({ clear: true }, { clear: true, same: true, shown: false }, { clear: true, same: true }, { clear: true })).toEqual([false, false, false, false]);
  });

  it("never in another space", () => {
    expect(run({ clear: false }, { clear: true, space: "work" })).toEqual([false, false]);
  });

  it("rises again after it clouded over in sight", () => {
    expect(run({ clear: false }, { clear: true }, { clear: false }, { clear: true })).toEqual([false, true, false, true]);
  });
});
