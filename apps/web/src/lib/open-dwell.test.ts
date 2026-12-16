// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
});

const { dwellOn, noteExplicitOpen, OPEN_DWELL_MS, onExplicitOpen, resumeDwell } = await import("./open-dwell");
const { setApp } = await import("~/state/app");

afterEach(() => {
  vi.useRealTimers();
  dwellOn.hidden = () => false;
  dwellOn.shown = () => true;
});

describe("an explicit open's dwell (plan 144)", () => {
  it("one that ends while Mail is under Calendar waits, and goes on with its opening's snapshot when Mail shows (plan 475, Astra round 2 #12)", () => {
    vi.useFakeTimers();
    const settled: [number, unknown][] = [];
    const off = onExplicitOpen({ opened: (id) => `seen ${id}`, settled: (id, seen) => void settled.push([id, seen]) });
    try {
      setApp({ selectedId: 4 });
      let hidden = false;
      dwellOn.hidden = () => hidden;
      dwellOn.shown = () => !hidden;
      noteExplicitOpen(4);
      hidden = true;
      vi.advanceTimersByTime(OPEN_DWELL_MS);
      expect(settled).toEqual([]);
      hidden = false;
      resumeDwell();
      vi.advanceTimersByTime(OPEN_DWELL_MS - 1);
      expect(settled).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(settled).toEqual([[4, "seen 4"]]);
      // another conversation opened meanwhile: the parked one is let go
      noteExplicitOpen(4);
      hidden = true;
      vi.advanceTimersByTime(OPEN_DWELL_MS);
      setApp({ selectedId: 5 });
      hidden = false;
      resumeDwell();
      vi.advanceTimersByTime(OPEN_DWELL_MS);
      expect(settled).toHaveLength(1);
    } finally {
      off();
    }
  });
});
