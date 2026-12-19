import { onboardingSample } from "@terno/client/onboarding-sample";
import { describe, expect, it, vi } from "vitest";
import { REEL, reelPlan } from "./matters-reel";
import { LATE_CUE, reelRunner, wordEnds, type ReelCues } from "./reel";

const sample = onboardingSample(Date.UTC(2026, 11, 11, 12));

it("finds where each word ends, across lines", () => {
  expect(wordEnds("Hi Jonas,\n\nsee you")).toEqual([2, 9, 14, 18]);
});

describe("plan 398: a run's life", () => {
  const setup = () => {
    const cues = { prepare: vi.fn(async () => true), play: vi.fn(), stop: vi.fn(), release: vi.fn() } satisfies ReelCues;
    const clock = { start: vi.fn(), finish: vi.fn(), cancel: vi.fn() };
    const plan = reelPlan(sample.reel, sample.feed);
    return { cues, clock, runner: reelRunner(cues, clock, () => plan.cues), plan };
  };

  it("runs from the start each time the page becomes active, and opens audio only then", () => {
    const { cues, clock, runner } = setup();
    runner.set({ active: false, still: false, layout: "a" });
    expect(cues.prepare).not.toHaveBeenCalled();
    runner.set({ active: true, still: false, layout: "a" });
    runner.set({ active: true, still: false, layout: "a" });
    expect(clock.start).toHaveBeenCalledTimes(1);
    expect(cues.prepare).toHaveBeenCalledTimes(1);
    // a player for each sound this one has, no more (plan 497)
    expect(cues.prepare).toHaveBeenCalledWith(["tick-1", "tick-2", "tick-3", "tick-4", "tick-5", "tick-6", "tick-7", "whoosh", "chime"]);
    runner.set({ active: false, still: false, layout: "a" });
    runner.set({ active: true, still: false, layout: "a" });
    expect(clock.start.mock.calls.map((c) => c[0])).toEqual([1, 3]);
  });

  it("leaving stops the clock and silences it; a cue from the run that left is dropped (Astra's review, 2 and 5)", () => {
    const { cues, clock, runner, plan } = setup();
    runner.set({ active: true, still: false, layout: "a" });
    runner.cue(1, 0, 0);
    expect(cues.play).toHaveBeenCalledWith(plan.cues[0]);
    runner.set({ active: false, still: false, layout: "a" });
    expect(clock.cancel).toHaveBeenCalledTimes(1);
    expect(cues.stop).toHaveBeenCalledTimes(1);
    runner.cue(1, 1, 0);
    runner.set({ active: true, still: false, layout: "a" });
    runner.cue(1, 2, 0);
    expect(cues.play).toHaveBeenCalledTimes(1);
    runner.cue(3, 2, 0);
    expect(cues.play).toHaveBeenCalledTimes(2);
  });

  it("Reduce Motion or a screen reader: the end, still, with no audio opened; turned on mid-run, the run stops there (review, 7 and 8)", () => {
    const { cues, clock, runner } = setup();
    runner.set({ active: true, still: true, layout: "a" });
    expect(clock.finish).toHaveBeenCalledTimes(1);
    expect(clock.start).not.toHaveBeenCalled();
    expect(cues.prepare).not.toHaveBeenCalled();
    const b = setup();
    b.runner.set({ active: true, still: false, layout: "a" });
    b.runner.set({ active: true, still: true, layout: "a" });
    expect(b.cues.stop).toHaveBeenCalledTimes(1);
    expect(b.clock.finish).toHaveBeenCalledTimes(1);
    b.runner.cue(1, 0, 0);
    expect(b.cues.play).not.toHaveBeenCalled();
  });

  it("a cue that arrives too late is dropped; the end closes the players (Astra's code review, 1 and 3)", () => {
    const { cues, runner, plan } = setup();
    runner.set({ active: true, still: false, layout: "a" });
    runner.cue(1, 0, LATE_CUE + 1);
    expect(cues.play).not.toHaveBeenCalled();
    runner.cue(1, 1, LATE_CUE);
    expect(cues.play).toHaveBeenCalledWith(plan.cues[1]);
    const end = plan.cues.findIndex((c) => c.end);
    expect(end).toBe(plan.cues.length - 1);
    expect(plan.cues[end]!.at).toBe(REEL.end);
    runner.cue(1, end, 0);
    expect(cues.stop).toHaveBeenCalledTimes(1);
    expect(cues.play).toHaveBeenCalledTimes(1);
  });

  it("new places mid-run start it again on them; the same places don't (Astra's code review, 6)", () => {
    const { cues, clock, runner } = setup();
    runner.set({ active: true, still: false, layout: "a" });
    runner.set({ active: true, still: false, layout: "a" });
    expect(clock.start).toHaveBeenCalledTimes(1);
    runner.set({ active: true, still: false, layout: "b" });
    expect(cues.stop).toHaveBeenCalledTimes(1);
    expect(clock.start.mock.calls.map((c) => c[0])).toEqual([1, 3]);
    // a cue of the replaced run is dropped
    runner.cue(1, 0, 0);
    expect(cues.play).not.toHaveBeenCalled();
  });

  it("says ended once at the run's end, and a new layout after it (the card grown by a sample draft) never runs it again (plan 463)", () => {
    const cues = { prepare: vi.fn(async () => true), play: vi.fn(), stop: vi.fn(), release: vi.fn() } satisfies ReelCues;
    const clock = { start: vi.fn(), finish: vi.fn(), cancel: vi.fn() };
    const plan = reelPlan(sample.reel, sample.feed);
    const ended = vi.fn();
    const runner = reelRunner(cues, clock, () => plan.cues, ended);
    runner.set({ active: true, still: false, layout: "a" });
    const end = plan.cues.findIndex((c) => c.end);
    // a stale run's end says nothing
    runner.cue(0, end, 0);
    expect(ended).not.toHaveBeenCalled();
    runner.cue(1, end, 0);
    runner.cue(1, end, 0);
    expect(ended).toHaveBeenCalledTimes(1);
    runner.set({ active: true, still: false, layout: "b" });
    expect(clock.start).toHaveBeenCalledTimes(1);
    // leaving and coming back runs it from the start again
    runner.set({ active: false, still: false, layout: "b" });
    runner.set({ active: true, still: false, layout: "b" });
    expect(clock.start).toHaveBeenCalledTimes(2);
  });

  it("the still is ended at once (plan 463)", () => {
    const ended = vi.fn();
    const runner = reelRunner({ prepare: vi.fn(async () => true), play: vi.fn(), stop: vi.fn(), release: vi.fn() }, { start: vi.fn(), finish: vi.fn(), cancel: vi.fn() }, () => reelPlan(sample.reel, sample.feed).cues, ended);
    runner.set({ active: false, still: true, layout: "a" });
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it("release stops what's going and frees the players", () => {
    const { cues, clock, runner } = setup();
    runner.set({ active: true, still: false, layout: "a" });
    runner.release();
    expect(clock.cancel).toHaveBeenCalled();
    expect(cues.release).toHaveBeenCalledTimes(1);
  });
});
