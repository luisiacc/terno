import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** plan 437 §8: the sounds for opening an email and going back, over a stand-in expo-audio */
interface FakePlayer {
  source: unknown;
  options: unknown;
  volume: number;
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
  release: ReturnType<typeof vi.fn>;
  status?: (s: { didJustFinish: boolean }) => void;
  unsubscribed: boolean;
}
const h = vi.hoisted(() => ({
  made: [] as FakePlayer[],
  modes: 0,
  state: "active",
  sounds: true,
  appState: [] as ((s: string) => void)[],
  record: [] as (() => void)[],
  failPlay: false,
  failRemove: false,
  modeArgs: [] as unknown[],
  session: null as Promise<void> | null,
}));
vi.mock("expo-audio", () => ({
  setAudioModeAsync: vi.fn(async (args: unknown) => {
    h.modes++;
    h.modeArgs.push(args);
    await h.session;
  }),
  createAudioPlayer: vi.fn((source: unknown, options: unknown) => {
    const player: FakePlayer = {
      source,
      options,
      volume: 1,
      play: vi.fn(() => {
        if (h.failPlay) throw new Error("no audio");
      }),
      pause: vi.fn(() => {
        throw new Error("already paused");
      }),
      remove: vi.fn(() => {
        if (h.failRemove) throw new Error("not registered");
      }),
      release: vi.fn(),
      unsubscribed: false,
    };
    (player as unknown as { addListener: unknown }).addListener = (event: string, listener: FakePlayer["status"]) => {
      // only the event expo-audio sends
      if (event !== "playbackStatusUpdate") throw new Error(`no event ${event}`);
      player.status = listener;
      return { remove: () => void (player.unsubscribed = true) };
    };
    h.made.push(player);
    return player;
  }),
}));
vi.mock("react-native", () => ({
  AppState: {
    get currentState() {
      return h.state;
    },
    addEventListener: (_: string, l: (s: string) => void) => void h.appState.push(l),
  },
}));
vi.mock("./feedback-record", () => ({
  feedbackRecord: {
    get: () => ({ haptics: true, sounds: h.sounds, open: "glass", back: "wood" }),
    subscribe: (l: () => void) => (h.record.push(l), () => {}),
  },
}));
// Metro gives a bundled file its asset id; here, its name
vi.mock("../../assets/sounds/open-bubble.wav", () => ({ default: "open-bubble" }));
vi.mock("../../assets/sounds/open-marimba.wav", () => ({ default: "open-marimba" }));
vi.mock("../../assets/sounds/open-glass.wav", () => ({ default: "open-glass" }));
vi.mock("../../assets/sounds/open-felt.wav", () => ({ default: "open-felt" }));
vi.mock("../../assets/sounds/open-air.wav", () => ({ default: "open-air" }));
vi.mock("../../assets/sounds/back-bubble.wav", () => ({ default: "back-bubble" }));
vi.mock("../../assets/sounds/back-marimba.wav", () => ({ default: "back-marimba" }));
vi.mock("../../assets/sounds/back-wood.wav", () => ({ default: "back-wood" }));
vi.mock("../../assets/sounds/back-felt.wav", () => ({ default: "back-felt" }));
vi.mock("../../assets/sounds/back-air.wav", () => ({ default: "back-air" }));

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
/** paused, unregistered and released, each once, and no longer heard */
const freed = (p: FakePlayer) => [p.pause, p.remove, p.release].every((f) => f.mock.calls.length === 1) && p.unsubscribed;

async function sounds() {
  vi.resetModules();
  return (await import("./ui-sounds")).uiSounds;
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(h, { made: [], modes: 0, state: "active", sounds: true, appState: [], record: [], failPlay: false, failRemove: false, modeArgs: [], session: null });
});
afterEach(() => vi.useRealTimers());

describe("plan 437 §8: the sounds for opening an email and going back", () => {
  it("plays the chosen sound (or the one asked for) once the session is set, once; a player that finishes is freed, even if pausing throws", async () => {
    const ui = await sounds();
    ui.open();
    ui.back();
    ui.open("bubble");
    await flush();
    expect(h.modes).toBe(1);
    // the reel's session: mixes with what's playing, a phone on silent stays silent
    expect(h.modeArgs).toEqual([{ playsInSilentMode: false, interruptionMode: "mixWithOthers", shouldPlayInBackground: false, allowsRecording: false }]);
    expect(h.made.map((p) => p.source)).toEqual(["open-glass", "back-wood", "open-bubble"]);
    expect(h.made.every((p) => p.play.mock.calls.length === 1 && p.volume === 0.6)).toBe(true);
    // nothing reads its status: its timer as rare as it goes
    expect(h.made[0]!.options).toEqual({ updateInterval: 60_000 });
    h.made[0]!.status!({ didJustFinish: false });
    expect(h.made[0]!.release).not.toHaveBeenCalled();
    h.made[0]!.status!({ didJustFinish: true });
    expect(freed(h.made[0]!)).toBe(true);
    // one that never says it finished goes a moment after
    vi.advanceTimersByTime(1200);
    expect(h.made.every(freed)).toBe(true);
    // freed once only
    h.made[0]!.status!({ didJustFinish: true });
    expect(h.made[0]!.release).toHaveBeenCalledTimes(1);
  });

  it("Sounds off, or the app not in front: no session and no player", async () => {
    const ui = await sounds();
    h.sounds = false;
    ui.open();
    h.sounds = true;
    h.state = "background";
    ui.back();
    await flush();
    expect([h.modes, h.made.length]).toEqual([0, 0]);
  });

  it("the app going behind, or Sounds turned off, stops and frees what's sounding (Astra's plan review, 11)", async () => {
    const ui = await sounds();
    ui.open();
    await flush();
    h.appState.forEach((l) => l("background"));
    expect(freed(h.made[0]!)).toBe(true);
    h.state = "active";
    ui.back();
    await flush();
    h.sounds = false;
    h.record.forEach((l) => l());
    expect(freed(h.made[1]!)).toBe(true);
  });

  it("a player that can't play is freed at once; one whose unregistering throws is still released", async () => {
    const ui = await sounds();
    h.failPlay = true;
    h.failRemove = true;
    ui.open();
    await flush();
    expect(freed(h.made[0]!)).toBe(true);
  });

  it("a sound waiting for the session never starts once the app went behind and came back, or Sounds went off and on (Astra's code review, 5)", async () => {
    let open = () => {};
    h.session = new Promise<void>((r) => (open = r));
    const ui = await sounds();
    ui.open();
    await flush();
    h.state = "background";
    h.appState.forEach((l) => l("background"));
    h.state = "active";
    open();
    await flush();
    expect(h.made).toHaveLength(0);
    // the session set, later sounds play
    ui.back();
    await flush();
    expect(h.made).toHaveLength(1);
    h.sounds = false;
    h.record.forEach((l) => l());
    h.sounds = true;
    expect(freed(h.made[0]!)).toBe(true);
  });
});
