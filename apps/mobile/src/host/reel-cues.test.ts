import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
vi.mock("expo-haptics", () => ({
  impactAsync: async () => void felt.push("light"),
  notificationAsync: async () => void felt.push("success"),
  selectionAsync: async () => void felt.push("selection"),
  ImpactFeedbackStyle: { Light: "light" },
  NotificationFeedbackType: { Success: "success" },
}));

const { reelCues } = await import("./reel-cues");

const tick = { at: 0, sound: "tick-1" as const };
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("plan 396: the reel's players (Astra's code review, 2, 3 and 8)", () => {
  beforeEach(() => {
    made.length = 0;
    felt.length = 0;
    failAt = -1;
    mode = Promise.resolve();
  });
  afterEach(() => vi.useRealTimers());

  it("opens the nine once, and a stop frees each (paused, unregistered, released)", async () => {
    const cues = reelCues();
    const [a, b] = [cues.prepare(), cues.prepare()];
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
    expect(await cues.prepare()).toBe(true);
    expect(made).toHaveLength(18);
  });

  it("a sound whose seek finishes after a stop never starts", async () => {
    const cues = reelCues();
    await cues.prepare();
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
    await cues.prepare();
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
    expect(await cues.prepare()).toBe(false);
    expect(made).toHaveLength(3);
    for (const p of made) expect(p.release).toHaveBeenCalledTimes(1);
    failAt = -1;
    expect(await cues.prepare()).toBe(true);
    expect(made).toHaveLength(12);
  });

  it("a stop while the session opens: no players are made", async () => {
    let open = () => {};
    mode = new Promise<void>((r) => (open = r));
    const cues = reelCues();
    const prepared = cues.prepare();
    cues.stop();
    open();
    expect(await prepared).toBe(false);
    expect(made).toHaveLength(0);
  });

  it("a cue before the players are ready is felt, not heard", () => {
    const cues = reelCues();
    cues.play({ at: 0, sound: "tick-1", haptic: "light" });
    expect(felt).toEqual(["light"]);
    expect(made).toHaveLength(0);
  });
});
