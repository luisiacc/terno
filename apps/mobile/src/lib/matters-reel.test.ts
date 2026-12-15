import { onboardingSample } from "@terno/client/onboarding-sample";
import { describe, expect, it, vi } from "vitest";
import { LATE_CUE, REEL, reelGeometry, reelPlan, reelRunner, resolveAt, type ReelCues } from "./matters-reel";

const sample = onboardingSample(Date.UTC(2026, 11, 11, 12));

describe("plan 398: the What matters reel's timeline", () => {
  const plan = reelPlan(sample.reel, sample.feed, 3);

  it("lights Lumio's three first, then a pause to read the line that names them, then Maya's two and Daniel's two (plan 463)", () => {
    expect(plan.lit).toHaveLength(7);
    expect(plan.lit.map((l) => l.slot)).toEqual([0, 0, 0, 1, 1, 2, 2]);
    // each stack in the stream's order
    for (const s of [0, 1, 2]) {
      const idx = plan.lit.filter((l) => l.slot === s).map((l) => l.index);
      expect(idx).toEqual([...idx].sort((a, b) => a - b));
    }
    expect(plan.lit[0]!.litAt).toBe(REEL.litFrom);
    // "Three emails, one bill." comes once Lumio's third has lit, and holds before the pairs light
    expect(REEL.say.bill[0]).toBeGreaterThanOrEqual(plan.lit[2]!.litAt + REEL.litFade / 2);
    expect(plan.lit[3]!.litAt - REEL.say.bill[1]).toBeGreaterThanOrEqual(250);
    // all lit before the breath
    expect(plan.lit.at(-1)!.litAt + REEL.litFade).toBeLessThanOrEqual(REEL.exhale[0]);
  });

  it("the words' beats keep the picture's order: the bill, then Only 3 as the stacks gather, then the name as the card rises (plan 463)", () => {
    expect(REEL.say.bill[1]).toBeLessThan(REEL.say.only[0]);
    expect(REEL.say.only[0]).toBeGreaterThanOrEqual(REEL.gather[0]);
    expect(REEL.say.only[1]).toBeLessThanOrEqual(resolveAt(0) + REEL.resolveFor);
    // "Only 3 need you" holds at least a second before it gives way
    expect(REEL.say.named[0] - REEL.say.only[1]).toBeGreaterThanOrEqual(1000);
    expect(REEL.say.named[0]).toBe(REEL.card[0]);
    expect(REEL.say.named[1]).toBeLessThanOrEqual(REEL.end);
  });

  it("gathers them into three stacks, three, two and two, each on the What matters row it belongs to", () => {
    expect(plan.stacks).toBe(3);
    const bySlot = [0, 1, 2].map((s) => plan.lit.filter((l) => l.slot === s));
    expect(bySlot.map((g) => g.length)).toEqual([3, 2, 2]);
    for (const [slot, group] of bySlot.entries()) {
      expect(group.map((l) => l.depth)).toEqual(group.map((_, i) => i));
      for (const l of group) expect(sample.reel[l.index]!.rowId).toBe(sample.feed[slot]!.id);
    }
    expect(plan.lit.every((l) => l.kept)).toBe(true);
  });

  it("a small phone keeps Lumio's bill and Maya's dinner; Daniel's stack forms and leaves (Astra's review, 3)", () => {
    const small = reelPlan(sample.reel, sample.feed, 2);
    expect(small.stacks).toBe(3);
    expect(small.lit.filter((l) => !l.kept).map((l) => l.slot)).toEqual([2, 2]);
    expect(sample.feed.slice(0, 2).map((r) => r.entry!.thread.fromName)).toEqual([0, 1].map((s) => sample.reel[small.lit.find((l) => l.slot === s)!.index]!.from));
    // the landing is felt with the last row kept
    expect(small.cues.filter((c) => c.haptic).map((c) => [c.haptic, c.at])).toEqual([["gather", REEL.gather[0]], ["landed", resolveAt(1)]]);
    expect(reelPlan(sample.reel, sample.feed, 1).cues.filter((c) => c.at === resolveAt(0))).toEqual([{ at: resolveAt(0), sound: "chime", haptic: "landed" }]);
  });

  it("scores it: seven rising ticks, the swell, the chime as the rows land; two haptics, as they gather and as the last lands", () => {
    const ticks = plan.cues.filter((c) => c.sound?.startsWith("tick"));
    expect(ticks.map((c) => c.sound)).toEqual(["tick-1", "tick-2", "tick-3", "tick-4", "tick-5", "tick-6", "tick-7"]);
    expect(ticks.map((c) => c.at)).toEqual(plan.lit.map((l) => l.litAt));
    expect(plan.cues.filter((c) => c.sound === "whoosh").map((c) => c.at)[0]).toBeGreaterThanOrEqual(REEL.exhale[0]);
    expect(plan.cues.find((c) => c.sound === "chime")!.at).toBe(REEL.resolve);
    // an illustration is felt less than real work (plan 400, Astra's review, 19): no success, no selection, nothing on the lights
    expect(plan.cues.filter((c) => c.haptic).map((c) => [c.haptic, c.at])).toEqual([["gather", REEL.gather[0]], ["landed", resolveAt(2)]]);
    expect(plan.cues.map((c) => c.at)).toEqual(plan.cues.map((c) => c.at).sort((a, b) => a - b));
    expect(plan.cues.at(-1)!.at).toBeLessThanOrEqual(REEL.end);
    // plan 463: longer by the words' beats, still a short watch
    expect(REEL.end).toBeLessThanOrEqual(6500);
  });

  it("where the strip settles, all seven are in view, on the shortest picture and the tallest", () => {
    for (const height of [312, 360, 420, 520]) {
      const g = reelGeometry(height, sample.reel.length);
      for (const l of plan.lit) {
        const y = l.index * g.rowHeight + g.to;
        expect(y, `${height}`).toBeGreaterThanOrEqual(0);
        expect(y + g.rowHeight, `${height}`).toBeLessThanOrEqual(height + 0.001);
      }
      // and the pile starts in view
      expect(g.from).toBe(0);
    }
  });
});

describe("plan 398: a run's life", () => {
  const setup = () => {
    const cues = { prepare: vi.fn(async () => true), play: vi.fn(), stop: vi.fn(), release: vi.fn() } satisfies ReelCues;
    const clock = { start: vi.fn(), finish: vi.fn(), cancel: vi.fn() };
    const plan = reelPlan(sample.reel, sample.feed, 3);
    return { cues, clock, runner: reelRunner(cues, clock, () => plan), plan };
  };

  it("runs from the start each time the page becomes active, and opens audio only then", () => {
    const { cues, clock, runner } = setup();
    runner.set({ active: false, still: false, layout: "a" });
    expect(cues.prepare).not.toHaveBeenCalled();
    runner.set({ active: true, still: false, layout: "a" });
    runner.set({ active: true, still: false, layout: "a" });
    expect(clock.start).toHaveBeenCalledTimes(1);
    expect(cues.prepare).toHaveBeenCalledTimes(1);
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
    const plan = reelPlan(sample.reel, sample.feed, 3);
    const ended = vi.fn();
    const runner = reelRunner(cues, clock, () => plan, ended);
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
    const runner = reelRunner({ prepare: vi.fn(async () => true), play: vi.fn(), stop: vi.fn(), release: vi.fn() }, { start: vi.fn(), finish: vi.fn(), cancel: vi.fn() }, () => reelPlan(sample.reel, sample.feed, 3), ended);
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
