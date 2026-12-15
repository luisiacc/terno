/**
 * Plan 465: the First snowfall never stands between the user and the change. With motion off the palette changes at
 * once; cut short at any moment (motion off meanwhile, another palette, a second switch) the change is made exactly
 * once and nothing is left running. Runs in Node with a fake document: the motion itself is checked in e2e and frames.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => {
  const dataset: Record<string, string> = {};
  const transitions: { update: () => void; skipped: boolean; ran: boolean }[] = [];
  const html = {
    dataset,
    classList: { contains: () => false },
    animate: () => ({ finish() {}, cancel() {}, finished: Promise.resolve() }),
  };
  const g = globalThis as Record<string, unknown>;
  g.window = globalThis;
  g.innerWidth = 1440;
  g.innerHeight = 900;
  g.requestAnimationFrame = () => 0;
  g.cancelAnimationFrame = () => {};
  g.getComputedStyle = () => ({ getPropertyValue: () => "" });
  const listeners = new Map<string, Set<() => void>>();
  const doc = {
    addEventListener: (type: string, f: () => void) => void (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(f),
    removeEventListener: (type: string, f: () => void) => void listeners.get(type)?.delete(f),
    press: () => [...(listeners.get("pointerdown") ?? [])].forEach((f) => f()),
    listeners,
    documentElement: html,
    body: { append() {} },
    // a canvas without a context: the snow ends at once (its drawing isn't this test's)
    createElement: () => ({ dataset: {}, style: {}, setAttribute() {}, remove() {}, getContext: () => null }),
    querySelector: () => null,
    startViewTransition: undefined as unknown,
  };
  g.document = doc;
  return { html, doc, transitions, motion: 75 };
});

vi.mock("~/lib/appearance", async () => ({
  useAppearance: (await import("zustand")).create(() => ({ themeKey: "atelier-light:" })),
  motionMs: () => fake.motion,
}));
vi.mock("react-dom", () => ({ flushSync: (f: () => void) => f() }));
vi.mock("./celebrate.css", () => ({}));

const { celebrating, finishCelebration, firstSnowfall } = await import("./index");
const { SNOWFALL, SNOWFALL_MAX_MS } = await import("./timeline");
const { useAppearance } = await import("~/lib/appearance");

function withTransitions(o: { ready?: () => Promise<void>; finished?: Promise<void> } = {}) {
  fake.doc.startViewTransition = (update: () => void) => {
    const t = { update, skipped: false, ran: false };
    fake.transitions.push(t);
    // the browser runs the update on its next frame (a skip still runs it)
    queueMicrotask(() => {
      if (t.ran) return;
      t.ran = true;
      update();
    });
    return { ready: o.ready?.() ?? Promise.resolve(), finished: o.finished ?? Promise.resolve(), skipTransition: () => void (t.skipped = true) };
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  fake.motion = 75;
  fake.transitions.length = 0;
  fake.doc.startViewTransition = undefined;
  useAppearance.setState({ themeKey: "atelier-light:" });
});
afterEach(() => {
  finishCelebration();
  vi.useRealTimers();
});

describe("the First snowfall", () => {
  it("with motion off, or no view transitions, makes the change at once and plays nothing", async () => {
    // motion off (with transitions there), then motion on in a browser without them
    for (const [motion, transitions] of [[0, true], [75, false]] as const) {
      fake.motion = motion;
      fake.doc.startViewTransition = undefined;
      if (transitions) withTransitions();
      const apply = vi.fn();
      const applied = vi.fn();
      await firstSnowfall(apply, null, applied);
      expect(apply).toHaveBeenCalledTimes(1);
      expect(applied).toHaveBeenCalledTimes(1);
      expect(fake.transitions).toHaveLength(0);
      expect(celebrating()).toBe(false);
      expect(fake.html.dataset.celebrating).toBeUndefined();
    }
  });

  it("plays: snow first, the change inside the transition after the lead, and it's over by its longest", async () => {
    withTransitions();
    const apply = vi.fn(() => useAppearance.setState({ themeKey: "first-snow-light:" }));
    const done = firstSnowfall(apply, null);
    expect(celebrating()).toBe(true);
    expect(fake.html.dataset.celebrating).toBe("");
    expect(apply).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(SNOWFALL.lead);
    expect(fake.transitions).toHaveLength(1);
    expect(apply).toHaveBeenCalledTimes(1);
    // nobody ends it: it ends itself by its longest
    await vi.advanceTimersByTimeAsync(SNOWFALL_MAX_MS);
    await done;
    expect(apply).toHaveBeenCalledTimes(1);
    expect(celebrating()).toBe(false);
    expect(fake.html.dataset.celebrating).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
    expect(SNOWFALL_MAX_MS).toBeLessThan(7000);
  });

  it("snows on a canvas of one pixel to a CSS pixel, even on a 2× screen (a full-window canvas at 2× was half the frame's commit)", async () => {
    const g = globalThis as Record<string, unknown>;
    g.devicePixelRatio = 2;
    const made: { className?: string; width?: number; height?: number }[] = [];
    const create = fake.doc.createElement;
    fake.doc.createElement = () => {
      const el = create();
      made.push(el as (typeof made)[number]);
      return el;
    };
    try {
      withTransitions();
      const done = firstSnowfall(vi.fn(), null);
      await vi.advanceTimersByTimeAsync(SNOWFALL_MAX_MS);
      await done;
    } finally {
      fake.doc.createElement = create;
      delete g.devicePixelRatio;
    }
    const snow = made.find((el) => el.className === "celebrate-snow");
    expect([snow?.width, snow?.height]).toEqual([1440, 900]);
  });

  it("cut short before the change (motion turned off in the first moment): the change is still made, once", async () => {
    withTransitions();
    const apply = vi.fn();
    const done = firstSnowfall(apply, null);
    fake.motion = 0;
    useAppearance.setState({ themeKey: "atelier-light:" });
    await done;
    expect(apply).toHaveBeenCalledTimes(1);
    expect(fake.transitions).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("another palette painted after ours ends it at once (Undo, a pick in Settings)", async () => {
    withTransitions();
    const apply = vi.fn(() => useAppearance.setState({ themeKey: "first-snow-light:" }));
    const done = firstSnowfall(apply, null);
    await vi.advanceTimersByTimeAsync(SNOWFALL.lead);
    expect(celebrating()).toBe(true);
    useAppearance.setState({ themeKey: "atelier-light:" });
    await done;
    expect(celebrating()).toBe(false);
    expect(fake.transitions[0]!.skipped).toBe(true);
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it("a second switch ends the first (made once) before its own", async () => {
    withTransitions();
    const first = vi.fn();
    const second = vi.fn();
    const one = firstSnowfall(first, null);
    void firstSnowfall(second, null);
    await one;
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(SNOWFALL.lead);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("Codex's code review: a palette painted during the lead (synced from another device) drops the change", async () => {
    withTransitions();
    const apply = vi.fn();
    const done = firstSnowfall(apply, null);
    useAppearance.setState({ themeKey: "glass-bauble-light:" });
    await done;
    expect(apply).not.toHaveBeenCalled();
    expect(fake.transitions).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("Codex's code review: a press anywhere lands it at once, and the listener goes with it", async () => {
    withTransitions();
    const apply = vi.fn(() => useAppearance.setState({ themeKey: "first-snow-light:" }));
    const done = firstSnowfall(apply, null);
    expect(fake.doc.listeners.get("pointerdown")?.size).toBe(1);
    fake.doc.press();
    await done;
    expect(celebrating()).toBe(false);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(fake.doc.listeners.get("pointerdown")?.size).toBe(0);
  });

  it("Codex's code review: the reveal's rules hold only while it opens, and a transition with no picture ends the run", async () => {
    let finished!: () => void;
    withTransitions({ finished: new Promise((r) => (finished = r)) });
    const apply = vi.fn(() => useAppearance.setState({ themeKey: "first-snow-light:" }));
    const done = firstSnowfall(apply, null);
    expect(fake.html.dataset.celebratingReveal).toBeUndefined();
    await vi.advanceTimersByTimeAsync(SNOWFALL.lead);
    expect(fake.html.dataset.celebratingReveal).toBe("");
    finished();
    await vi.advanceTimersByTimeAsync(0);
    // the snow still falls, but a layout morph now is a plain one
    expect(celebrating()).toBe(true);
    expect(fake.html.dataset.celebratingReveal).toBeUndefined();
    finishCelebration();
    await done;

    withTransitions({ ready: () => Promise.reject(new Error("skipped")) });
    const again = firstSnowfall(vi.fn(() => useAppearance.setState({ themeKey: "first-snow-light:x" })), null);
    await vi.advanceTimersByTimeAsync(SNOWFALL.lead);
    await again;
    expect(celebrating()).toBe(false);
    expect(fake.html.dataset.celebrating).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });
});
