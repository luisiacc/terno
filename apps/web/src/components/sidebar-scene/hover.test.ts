/**
 * Plan 465: a hover wakes a Christmas tree only when the user can see motion and the First snowfall isn't putting the
 * scene up; each bauble and flake plays its move once, a piece still moving isn't restarted, and the flakes go their own
 * ways. The look itself is checked in frames.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const root = { dataset: {} as Record<string, string>, classList: { contains: () => false } };
  (globalThis as Record<string, unknown>).document = { documentElement: root };
  return { motion: 75, celebrating: false, listeners, root, change: () => [...listeners].forEach((f) => f()) };
});
vi.mock("~/lib/appearance", () => ({
  motionMs: () => state.motion,
  useAppearance: { subscribe: (f: () => void) => (state.listeners.add(f), () => void state.listeners.delete(f)) },
}));
vi.mock("~/lib/celebrate", () => ({ celebrating: () => state.celebrating }));

import { SCENE_HOVER, hoverTimes, wakeTree } from "./hover";

type Played = { keyframes: Keyframe[]; delay: number; duration: number; cancelled: boolean };
function piece() {
  const played: Played[] = [];
  let running = false;
  let done = () => {};
  return {
    played,
    finish: () => ((running = false), done()),
    getAnimations: () => (running ? [{}] : []),
    animate: (keyframes: Keyframe[], o: { delay: number; duration: number }) => {
      running = true;
      const p: Played = { keyframes, delay: o.delay, duration: o.duration, cancelled: false };
      played.push(p);
      return { finished: new Promise<void>((resolve) => (done = resolve)), cancel: () => ((p.cancelled = true), (running = false), done()) };
    },
  };
}
function tree(baubles: number, flakes: number) {
  const b = Array.from({ length: baubles }, piece);
  const f = Array.from({ length: flakes }, piece);
  const el = { querySelectorAll: (s: string) => (s === "[data-ornament]" ? b : s === "[data-flake]" ? f : []) } as unknown as Element;
  return { el, baubles: b, flakes: f };
}

beforeEach(() => {
  state.motion = 75;
  state.celebrating = false;
  state.root.dataset = {};
  state.listeners.clear();
});

describe("a hover wakes the tree", () => {
  it("swings every bauble once, top down one after another, and swirls the globe's snow", () => {
    const t = tree(3, 4);
    wakeTree(t.el);
    expect(t.baubles.map((b) => b.played.length)).toEqual([1, 1, 1]);
    expect(t.baubles.map((b) => b.played[0]!.delay)).toEqual([0, 1, 2].map((k) => k * SCENE_HOVER.jiggle.step));
    expect(t.baubles[0]!.played[0]!.duration).toBe(SCENE_HOVER.jiggle.duration);
    expect(t.flakes.map((f) => f.played[0]!.duration)).toEqual(Array(4).fill(SCENE_HOVER.swirl.duration));
    // each flake its own way, and every move ends where it began
    const peaks = t.flakes.map((f) => f.played[0]!.keyframes[1]!.transform);
    expect(new Set(peaks).size).toBe(4);
    for (const p of [...t.baubles, ...t.flakes]) expect(p.played[0]!.keyframes.at(-1)!.transform).toBe("none");
  });

  it("doesn't restart a piece still moving: hovering again mid-swing leaves it to finish, the rest play", () => {
    const t = tree(2, 0);
    wakeTree(t.el);
    t.baubles[1]!.finish();
    wakeTree(t.el);
    expect(t.baubles.map((b) => b.played.length)).toEqual([1, 2]);
  });

  it("does nothing with motion off or reduced, or while the First snowfall plays", () => {
    const t = tree(2, 2);
    state.motion = 0;
    wakeTree(t.el);
    state.motion = 75;
    state.celebrating = true;
    wakeTree(t.el);
    // the saved Motion off the page wears before the app has read its settings (Codex)
    state.celebrating = false;
    state.root.dataset = { motion: "off" };
    wakeTree(t.el);
    expect([...t.baubles, ...t.flakes].every((p) => p.played.length === 0)).toBe(true);
  });

  it("motion turned off mid-swing puts every piece back at rest, and nothing listens once they've finished (Codex)", async () => {
    const t = tree(2, 1);
    wakeTree(t.el);
    expect(state.listeners.size).toBe(1);
    state.change(); // another setting: they keep going
    expect([...t.baubles, ...t.flakes].some((p) => p.played[0]!.cancelled)).toBe(false);
    state.motion = 0;
    state.change();
    expect([...t.baubles, ...t.flakes].every((p) => p.played[0]!.cancelled)).toBe(true);
    await vi.waitFor(() => expect(state.listeners.size).toBe(0));
    state.motion = 75;
    const u = tree(1, 0);
    wakeTree(u.el);
    u.baubles[0]!.finish();
    await vi.waitFor(() => expect(state.listeners.size).toBe(0));
  });

  it("gives scene.css its times from the one table", () => {
    expect(hoverTimes()).toMatchObject({ "--scene-tilt-in": `${SCENE_HOVER.tilt.in}ms`, "--scene-shine-out": `${SCENE_HOVER.shine.out}ms`, "--scene-tilt": `${SCENE_HOVER.tilt.degrees}deg` });
  });
});
