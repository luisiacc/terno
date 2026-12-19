import { onboardingSample } from "@terno/client/onboarding-sample";
import { describe, expect, it } from "vitest";
import { REEL, reelGeometry, reelPlan, resolveAt } from "./matters-reel";

const sample = onboardingSample(Date.UTC(2026, 11, 11, 12));

describe("plan 398: the What matters reel's timeline", () => {
  const plan = reelPlan(sample.reel, sample.feed);

  it("lights Lumio's three first, then Maya's two and Daniel's two, evenly (plans 463 and 497)", () => {
    expect(plan.lit).toHaveLength(7);
    expect(plan.lit.map((l) => l.slot)).toEqual([0, 0, 0, 1, 1, 2, 2]);
    // each stack in the stream's order
    for (const s of [0, 1, 2]) {
      const idx = plan.lit.filter((l) => l.slot === s).map((l) => l.index);
      expect(idx).toEqual([...idx].sort((a, b) => a - b));
    }
    expect(plan.lit[0]!.litAt).toBe(REEL.litFrom);
    const gaps = plan.lit.slice(1).map((l, i) => l.litAt - plan.lit[i]!.litAt);
    expect(new Set(gaps)).toEqual(new Set([REEL.litGap]));
  });

  it("one beat at a time: each is over before the next begins, and the words come after the whole picture (plan 497)", () => {
    const lights = [plan.lit[0]!.litAt, plan.lit.at(-1)!.litAt + REEL.litFade] as const;
    const landing = [REEL.exhale[0], resolveAt(plan.stacks - 1) + REEL.resolveFor] as const;
    const beats = [REEL.rush, REEL.countOut, REEL.ink, lights, landing, REEL.card, REEL.words] as const;
    for (const [i, beat] of beats.entries()) {
      expect(beat[1], `beat ${i}`).toBeGreaterThan(beat[0]);
      if (i) expect(beat[0], `beat ${i}`).toBeGreaterThanOrEqual(beats[i - 1]![1]);
    }
    // the rest recede with the lights, never past the still beat before they fall
    expect(REEL.dim[0]).toBe(REEL.litFrom);
    expect(REEL.dim[1]).toBeLessThan(REEL.exhale[0]);
    // the count holds long enough to read
    expect(REEL.countOut[0] - REEL.rush[1]).toBeGreaterThanOrEqual(400);
    expect(REEL.words[1]).toBeLessThanOrEqual(REEL.end);
  });

  it("gathers them into three stacks, three, two and two, each on the What matters row it belongs to", () => {
    expect(plan.stacks).toBe(3);
    const bySlot = [0, 1, 2].map((s) => plan.lit.filter((l) => l.slot === s));
    expect(bySlot.map((g) => g.length)).toEqual([3, 2, 2]);
    for (const [slot, group] of bySlot.entries()) {
      expect(group.map((l) => l.depth)).toEqual(group.map((_, i) => i));
      for (const l of group) expect(sample.reel[l.index]!.rowId).toBe(sample.feed[slot]!.id);
    }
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
    // a short watch
    expect(REEL.end).toBeLessThanOrEqual(6000);
  });

  it("where the strip settles, all seven are in view, on the shortest picture and the tallest", () => {
    for (const height of [312, 360, 420, 520, 640, 760]) {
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
