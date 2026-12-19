import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReelSound } from "../lib/reel";

interface FakePlayer {
  volume: number;
  isLoaded: boolean;
  seeks: { resolve: () => void }[];
  seekTo: (s: number) => Promise<void>;
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
  release: ReturnType<typeof vi.fn>;
}
const made: FakePlayer[] = [];
let failAt = -1;
let mode: Promise<void> = Promise.resolve();
vi.mock("expo-audio", () => ({
  setAudioModeAsync: vi.fn(() => mode),
  createAudioPlayer: vi.fn(() => {
    if (made.length === failAt) throw new Error("no player");
    const player: FakePlayer = {
      volume: 1,
      isLoaded: true,
      seeks: [],
      seekTo: () => new Promise<void>((resolve) => player.seeks.push({ resolve })),
      play: vi.fn(),
      pause: vi.fn(),
      remove: vi.fn(),
      release: vi.fn(),
    };
    made.push(player);
    return player;
  }),
}));
const felt: string[] = [];
vi.mock("../lib/haptics", () => ({ haptic: { act: () => void felt.push("act"), landed: () => void felt.push("landed") } }));
const prefs = vi.hoisted(() => ({ sounds: true, listeners: new Set<() => void>() }));
vi.mock("./feedback-record", () => ({
  feedbackRecord: { get: () => ({ haptics: true, sounds: prefs.sounds }), subscribe: (l: () => void) => (prefs.listeners.add(l), () => prefs.listeners.delete(l)) },
}));
/** Settings' Sounds switch flipped */
const sounds = (on: boolean) => {
  prefs.sounds = on;
  for (const l of prefs.listeners) l();
};

const { reelCues } = await import("./reel-cues");

const tick = { at: 0, sound: "tick-1" as const };
const flush = () => new Promise((r) => setTimeout(r, 0));

/** every sound there is, as What matters uses them */
const SOUNDS: ReelSound[] = ["tick-1", "tick-2", "tick-3", "tick-4", "tick-5", "tick-6", "tick-7", "whoosh", "chime"];

describe("plan 398: the reel's players (Astra's code review, 2, 3 and 8)", () => {
  beforeEach(() => {
    prefs.sounds = true;
    prefs.listeners.clear();
    made.length = 0;
    felt.length = 0;
    failAt = -1;
    mode = Promise.resolve();
  });
  afterEach(() => vi.useRealTimers());

  it("opens the nine once, and a stop frees each (paused, unregistered, released)", async () => {
    const cues = reelCues();
    const [a, b] = [cues.prepare(SOUNDS), cues.prepare(SOUNDS)];
    expect(await a).toBe(true);
    expect(await b).toBe(true);
    expect(made).toHaveLength(9);
    cues.stop();
    for (const p of made) {
      expect(p.pause).toHaveBeenCalledTimes(1);
      expect(p.remove).toHaveBeenCalledTimes(1);
      expect(p.release).toHaveBeenCalledTimes(1);
    }
    // prepare opens them again
    expect(await cues.prepare(SOUNDS)).toBe(true);
    expect(made).toHaveLength(18);
  });

  it("a sound whose seek finishes after a stop never starts", async () => {
    const cues = reelCues();
    await cues.prepare(SOUNDS);
    cues.play(tick);
    const player = made[0]!;
    expect(player.seeks).toHaveLength(1);
    cues.stop();
    player.seeks[0]!.resolve();
    await flush();
    expect(player.play).not.toHaveBeenCalled();
  });

  it("a seek in time plays; one that lands late is dropped", async () => {
    const cues = reelCues();
    await cues.prepare(SOUNDS);
    const player = made[0]!;
    cues.play(tick);
    player.seeks[0]!.resolve();
    await flush();
    expect(player.play).toHaveBeenCalledTimes(1);
    vi.useFakeTimers({ toFake: ["Date"] });
    cues.play(tick);
    vi.setSystemTime(Date.now() + 500);
    player.seeks[1]!.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(player.play).toHaveBeenCalledTimes(1);
  });

  it("a failure partway closes the players already made, and the next run tries again", async () => {
    failAt = 3;
    const cues = reelCues();
    expect(await cues.prepare(SOUNDS)).toBe(false);
    expect(made).toHaveLength(3);
    for (const p of made) expect(p.release).toHaveBeenCalledTimes(1);
    failAt = -1;
    expect(await cues.prepare(SOUNDS)).toBe(true);
    expect(made).toHaveLength(12);
  });

  it("opens a player only for the sounds asked for (plan 497: Ask's film has three)", async () => {
    const before = made.length;
    const cues = reelCues();
    expect(await cues.prepare(["tick-3", "tick-6", "chime"])).toBe(true);
    expect(made.length - before).toBe(3);
    cues.release();
  });

  it("a stop while the session opens: no players are made", async () => {
    let open = () => {};
    mode = new Promise<void>((r) => (open = r));
    const cues = reelCues();
    const prepared = cues.prepare(SOUNDS);
    cues.stop();
    open();
    expect(await prepared).toBe(false);
    expect(made).toHaveLength(0);
  });

  it("plan 437: with Sounds off no players open and a cue is only felt", async () => {
    sounds(false);
    const cues = reelCues();
    expect(await cues.prepare(SOUNDS)).toBe(false);
    expect(made).toHaveLength(0);
    cues.play({ at: 0, sound: "tick-1", haptic: "gather" });
    expect(felt).toEqual(["act"]);
  });

  it("plan 437: Sounds off while the session opens, no players are made (Astra's code review, 3)", async () => {
    let open = () => {};
    mode = new Promise<void>((r) => (open = r));
    const cues = reelCues();
    const prepared = cues.prepare(SOUNDS);
    sounds(false);
    open();
    expect(await prepared).toBe(false);
    expect(made).toHaveLength(0);
  });

  it("plan 437: Sounds off mid-run frees the players, and a seek under way never plays (Astra's code review, 3)", async () => {
    const cues = reelCues();
    expect(await cues.prepare(SOUNDS)).toBe(true);
    cues.play(tick);
    const player = made[0]!;
    sounds(false);
    for (const p of made) expect(p.release).toHaveBeenCalledTimes(1);
    player.seeks[0]!.resolve();
    await flush();
    expect(player.play).not.toHaveBeenCalled();
    // and it listens no more once stopped
    expect(prefs.listeners.size).toBe(0);
  });

  it("a cue before the players are ready is felt, not heard", () => {
    const cues = reelCues();
    cues.play({ at: 0, sound: "tick-1", haptic: "gather" });
    cues.play({ at: 0, haptic: "landed" });
    expect(felt).toEqual(["act", "landed"]);
    expect(made).toHaveLength(0);
  });
});
