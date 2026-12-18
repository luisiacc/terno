import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BACK_SOUNDS, OPEN_SOUNDS } from "../lib/feedback";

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
  // the iOS module, where it's built: what it was asked
  open: "warm",
  native: null as { keep: (names: string[]) => void; play: (name: string, volume: number) => void; stop: () => void; forget: () => void } | null,
  asked: [] as string[],
}));
vi.mock("../../modules/terno-feedback", () => ({
  get feedbackNative() {
    return h.native;
  },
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
    get: () => ({ haptics: true, sounds: h.sounds, open: h.open, back: "wood" }),
    subscribe: (l: () => void) => (h.record.push(l), () => {}),
  },
}));
// Metro gives a bundled file its asset id; here, its name
vi.mock("../../modules/terno-feedback/sounds/sent.wav", () => ({ default: "sent" }));
vi.mock("../../modules/terno-feedback/sounds/open-tap.wav", () => ({ default: "open-tap" }));
vi.mock("../../modules/terno-feedback/sounds/open-rise.wav", () => ({ default: "open-rise" }));
vi.mock("../../modules/terno-feedback/sounds/open-warm.wav", () => ({ default: "open-warm" }));
vi.mock("../../modules/terno-feedback/sounds/open-hollow.wav", () => ({ default: "open-hollow" }));
vi.mock("../../modules/terno-feedback/sounds/open-pad.wav", () => ({ default: "open-pad" }));
vi.mock("../../modules/terno-feedback/sounds/back-bubble.wav", () => ({ default: "back-bubble" }));
vi.mock("../../modules/terno-feedback/sounds/back-marimba.wav", () => ({ default: "back-marimba" }));
vi.mock("../../modules/terno-feedback/sounds/back-wood.wav", () => ({ default: "back-wood" }));
vi.mock("../../modules/terno-feedback/sounds/back-felt.wav", () => ({ default: "back-felt" }));
vi.mock("../../modules/terno-feedback/sounds/back-air.wav", () => ({ default: "back-air" }));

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
  Object.assign(h, { made: [], modes: 0, state: "active", sounds: true, appState: [], record: [], failPlay: false, failRemove: false, modeArgs: [], session: null, open: "warm", native: null, asked: [] });
});
afterEach(() => vi.useRealTimers());

describe("plan 437 §8: the sounds for opening an email and going back, through expo-audio where the module isn't built", () => {
  it("plays the chosen sound (or the one asked for) once the session is set, once; a player that finishes is freed, even if pausing throws", async () => {
    const ui = await sounds();
    ui.open();
    ui.back();
    ui.open("tap");
    ui.sent();
    await flush();
    expect(h.modes).toBe(1);
    // the reel's session: mixes with what's playing, a phone on silent stays silent
    expect(h.modeArgs).toEqual([{ playsInSilentMode: false, interruptionMode: "mixWithOthers", shouldPlayInBackground: false, allowsRecording: false }]);
    expect(h.made.map((p) => p.source)).toEqual(["open-warm", "back-wood", "open-tap", "sent"]);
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

  it("§14: every choice plays its own file, the wooden openings and Hollow, the default, among them (Codex's code review of §14, 4)", async () => {
    const ui = await sounds();
    for (const s of OPEN_SOUNDS) ui.open(s);
    for (const s of BACK_SOUNDS) ui.back(s);
    h.open = "hollow";
    ui.open();
    await flush();
    expect(h.made.map((p) => p.source)).toEqual([...OPEN_SOUNDS.map((s) => `open-${s}`), ...BACK_SOUNDS.map((s) => `back-${s}`), "open-hollow"]);
  });

  it("Sounds off, or the app not in front: no session and no player", async () => {
    const ui = await sounds();
    h.sounds = false;
    ui.sent();
    ui.open();
    h.sounds = true;
    h.state = "background";
    ui.sent();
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

describe("plan 437 §11: on iOS, through the module's AVAudioPlayers", () => {
  const native = () => ({
    keep: (names: string[]) => void h.asked.push(`keep:${names.join(",")}`),
    play: (name: string, volume: number) => void h.asked.push(`play:${name}@${volume}`),
    stop: () => void h.asked.push("stop"),
    forget: () => void h.asked.push("forget"),
  });

  it("plays the chosen sound (or the one asked for) at once, by name, at the same volume as before, with no session, player or timer of JS's", async () => {
    h.native = native();
    const ui = await sounds();
    ui.open();
    ui.back();
    ui.open("tap");
    ui.sent();
    ui.back("air");
    // synchronously, in the same turn
    expect(h.asked).toEqual(["play:open-warm@0.6", "play:back-wood@0.6", "play:open-tap@0.6", "play:sent@0.6", "play:back-air@0.6"]);
    await flush();
    expect([h.modes, h.made.length, vi.getTimerCount()]).toEqual([0, 0, 0]);
  });

  it("Sounds off, or the app not in front: nothing asked; a module that throws is silence", async () => {
    h.native = native();
    const ui = await sounds();
    h.sounds = false;
    ui.sent();
    ui.open();
    ui.warm();
    h.sounds = true;
    h.state = "background";
    ui.sent();
    ui.back();
    expect(h.asked).toEqual([]);
    h.state = "active";
    h.native = { ...native(), play: () => { throw new Error("no sound"); }, keep: () => { throw new Error("gone"); } };
    expect(() => ui.warm()).not.toThrow();
    expect(() => ui.open()).not.toThrow();
  });

  it("the app going behind stops what's sounding; Sounds off stops it and lets the players go; back on, the pair is readied again (Codex's review of §11, 12)", async () => {
    h.native = native();
    const ui = await sounds();
    ui.open();
    h.appState.forEach((l) => l("background"));
    expect(h.asked).toEqual(["play:open-warm@0.6", "stop"]);
    h.asked.length = 0;
    ui.warm();
    h.sounds = false;
    h.record.forEach((l) => l());
    h.sounds = true;
    h.record.forEach((l) => l());
    expect(h.asked).toEqual(["keep:open-warm,back-wood", "stop", "forget", "keep:open-warm,back-wood"]);
  });

  it("warms the chosen pair once, and again only when a choice changes; nothing to warm without the module", async () => {
    const ui = await sounds();
    ui.warm();
    h.native = native();
    ui.warm();
    ui.warm();
    h.open = "pad";
    h.record.forEach((l) => l());
    expect(h.asked).toEqual(["keep:open-warm,back-wood", "keep:open-pad,back-wood"]);
  });

  it("plan 437 §12: the chosen back sound's name for the module to play as a pop starts, only when it may sound now; nothing played here", async () => {
    const ui = await sounds();
    const asked = [ui.nativeBack()];
    h.native = native();
    asked.push(ui.nativeBack());
    h.sounds = false;
    asked.push(ui.nativeBack());
    h.sounds = true;
    h.state = "background";
    asked.push(ui.nativeBack());
    expect([asked, h.asked]).toEqual([[null, "back-wood", null, null], []]);
  });

  it("launched with Sounds off: nothing readied, and turning it on readies the pair (Codex's code review of §11, 6)", async () => {
    h.native = native();
    h.sounds = false;
    const ui = await sounds();
    ui.warm();
    expect(h.asked).toEqual([]);
    h.sounds = true;
    h.record.forEach((l) => l());
    expect(h.asked).toEqual(["keep:open-warm,back-wood"]);
  });
});
