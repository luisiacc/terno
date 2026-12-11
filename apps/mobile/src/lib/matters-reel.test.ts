import { onboardingSample } from "@terno/client/onboarding-sample";
import { describe, expect, it, vi } from "vitest";
import { REEL, reelGeometry, reelPlan, reelRunner, resolveAt, type ReelCues } from "./matters-reel";

const sample = onboardingSample(Date.UTC(2026, 11, 11, 12));

describe("plan 396: the What matters reel's timeline", () => {
  const plan = reelPlan(sample.reel, sample.feed, 3);

  it("lights the seven that matter in the stream's order, faster as it goes, all before the breath", () => {
    expect(plan.lit).toHaveLength(7);
    expect(plan.lit.map((l) => l.index)).toEqual([...plan.lit.map((l) => l.index)].sort((a, b) => a - b));
    const gaps = plan.lit.slice(1).map((l, i) => l.litAt - plan.lit[i]!.litAt);
    expect(gaps).toEqual([...gaps].sort((a, b) => b - a));
    expect(plan.lit[0]!.litAt).toBe(REEL.litFrom);
    expect(plan.lit.at(-1)!.litAt + REEL.litFade).toBeLessThanOrEqual(1960);
    expect(REEL.exhale[0]).toBeGreaterThan(1950);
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
    expect(sample.feed.slice(0, 2).map((r) => r.entry!.thread.fromName)).toEqual([sample.reel[small.lit[0]!.index]!.from, sample.reel[small.lit[1]!.index]!.from]);
    // the success lands with the last row kept
    expect(small.cues.filter((c) => c.haptic === "success").map((c) => c.at)).toEqual([resolveAt(1)]);
  });

  it("scores it: seven rising ticks, a haptic on each stack's first light, the swell, the chime as the rows land, a tap for the card", () => {
    const ticks = plan.cues.filter((c) => c.sound?.startsWith("tick"));
    expect(ticks.map((c) => c.sound)).toEqual(["tick-1", "tick-2", "tick-3", "tick-4", "tick-5", "tick-6", "tick-7"]);
    expect(ticks.map((c) => c.at)).toEqual(plan.lit.map((l) => l.litAt));
    expect(ticks.filter((c) => c.haptic).length).toBe(3);
    expect(plan.cues.filter((c) => c.sound === "whoosh").map((c) => c.at)[0]).toBeGreaterThanOrEqual(REEL.exhale[0]);
    expect(plan.cues.find((c) => c.sound === "chime")!.at).toBe(REEL.resolve);
    expect(plan.cues.filter((c) => c.haptic === "success").map((c) => c.at)).toEqual([resolveAt(2)]);
    expect(plan.cues.map((c) => c.at)).toEqual([...plan.cues.map((c) => c.at)].sort((a, b) => a - b));
    expect(plan.cues.at(-1)!.at).toBeLessThanOrEqual(REEL.end);
    expect(REEL.end).toBeLessThanOrEqual(5200);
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

describe("plan 396: a run's life", () => {
  const setup = () => {
    const cues = { prepare: vi.fn(async () => true), play: vi.fn(), stop: vi.fn(), release: vi.fn() } satisfies ReelCues;
    const clock = { start: vi.fn(), finish: vi.fn(), cancel: vi.fn() };
    const plan = reelPlan(sample.reel, sample.feed, 3);
    return { cues, clock, runner: reelRunner(cues, clock, () => plan), plan };
  };

  it("runs from the start each time the page becomes active, and opens audio only then", () => {
    const { cues, clock, runner } = setup();
    runner.set({ active: false, still: false });
    expect(cues.prepare).not.toHaveBeenCalled();
    runner.set({ active: true, still: false });
    runner.set({ active: true, still: false });
    expect(clock.start).toHaveBeenCalledTimes(1);
    expect(cues.prepare).toHaveBeenCalledTimes(1);
    runner.set({ active: false, still: false });
    runner.set({ active: true, still: false });
    expect(clock.start.mock.calls.map((c) => c[0])).toEqual([1, 3]);
  });

  it("leaving stops the clock and silences it; a cue from the run that left is dropped (Astra's review, 2 and 5)", () => {
    const { cues, clock, runner, plan } = setup();
    runner.set({ active: true, still: false });
    runner.cue(1, 0);
    expect(cues.play).toHaveBeenCalledWith(plan.cues[0]);
    runner.set({ active: false, still: false });
    expect(clock.cancel).toHaveBeenCalledTimes(1);
    expect(cues.stop).toHaveBeenCalledTimes(1);
    runner.cue(1, 1);
    runner.set({ active: true, still: false });
    runner.cue(1, 2);
    expect(cues.play).toHaveBeenCalledTimes(1);
    runner.cue(3, 2);
    expect(cues.play).toHaveBeenCalledTimes(2);
  });

  it("Reduce Motion or a screen reader: the end, still, with no audio opened; turned on mid-run, the run stops there (review, 7 and 8)", () => {
    const { cues, clock, runner } = setup();
    runner.set({ active: true, still: true });
    expect(clock.finish).toHaveBeenCalledTimes(1);
    expect(clock.start).not.toHaveBeenCalled();
    expect(cues.prepare).not.toHaveBeenCalled();
    const b = setup();
    b.runner.set({ active: true, still: false });
    b.runner.set({ active: true, still: true });
    expect(b.cues.stop).toHaveBeenCalledTimes(1);
    expect(b.clock.finish).toHaveBeenCalledTimes(1);
    b.runner.cue(1, 0);
    expect(b.cues.play).not.toHaveBeenCalled();
  });

  it("release stops what's going and frees the players", () => {
    const { cues, clock, runner } = setup();
    runner.set({ active: true, still: false });
    runner.release();
    expect(clock.cancel).toHaveBeenCalled();
    expect(cues.release).toHaveBeenCalledTimes(1);
  });
});
