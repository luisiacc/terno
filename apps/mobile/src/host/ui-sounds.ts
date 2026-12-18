import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import { AppState } from "react-native";
import { feedbackNative } from "../../modules/terno-feedback";
import type { BackSound, OpenSound } from "../lib/feedback";
import { feedbackRecord } from "./feedback-record";
import { BACK_FILES, OPEN_FILES, SENT_FILE } from "./ui-sound-files";

/** the longest sound is 0.55 s: a player that never says it finished is freed this long after it starts */
const FREED_AFTER = 1200;
/** nothing reads a player's status: its timer (which on Android wakes for as long as the player lives) as rare as it goes */
const STATUS_EVERY = 60_000;
/** every UI sound's volume, the module's too */
export const UI_VOLUME = 0.6;

/** the session set once, before the first sound: until then iOS's default would stop the person's music */
let session: Promise<boolean> | null = null;
/** each player sounding (or about to), with what frees it */
const live = new Map<AudioPlayer, () => void>();
/** bumped by each stop: a sound still waiting for the session then never starts (Astra's code review, 5) */
let generation = 0;
let watching = false;

/**
 * Plan 437 §8 and §11: the sounds for opening an email and going back. Nothing with Sounds off or the app not in front,
 * and what's sounding stops when the app goes behind or Sounds goes off (iOS and Android would otherwise resume an
 * interrupted player on return: Astra's plan review, 11). A failure is silence.
 *
 * On iOS, the `terno-feedback` module: AVAudioPlayers in the ambient session (mixing with what's playing, silent on
 * silent, wherever the phone's audio goes), the chosen pair loaded and readied ahead (`warm`), so a sound only starts.
 * A play asked for just before a stop never starts (the module's own generation).
 *
 * Elsewhere (Android until the module's step), expo-audio: a player per sound, made as it plays and freed when it finishes
 * (or a moment after, if it never says), so none is open while the app is idle, in the reel's session (plan 398).
 */
export const uiSounds = {
  sent(): void {
    sounded("sent", SENT_FILE);
  },
  /** a conversation opened, in the sound chosen, or `sound` (Settings playing a choice) */
  open(sound?: OpenSound): void {
    const chosen = sound ?? feedbackRecord.get().open;
    sounded(`open-${chosen}`, OPEN_FILES[chosen]);
  },
  /** a conversation left by Back */
  back(sound?: BackSound): void {
    const chosen = sound ?? feedbackRecord.get().back;
    sounded(`back-${chosen}`, BACK_FILES[chosen]);
  },
  /**
   * Plan 437 §12: the chosen back sound's name, for the module to play at its own moment (going back, as the pop starts),
   * if it may sound now: the module there, the app in front, Sounds on. Null otherwise.
   */
  nativeBack(): string | null {
    if (!feedbackNative || !audible()) return null;
    watch();
    return `back-${feedbackRecord.get().back}`;
  },
  /**
   * The chosen pair loaded and readied on iOS, so even the first opening only starts its sound: as the first screen
   * mounts, and again as Sounds comes back on or a choice changes (nothing otherwise)
   */
  warm(): void {
    if (!feedbackNative) return;
    // listening even with Sounds off, so turning it on readies the pair (Codex's code review of §11, 6)
    watch();
    if (!feedbackRecord.get().sounds) return;
    const { open, back } = feedbackRecord.get();
    const pair = `open-${open} back-${back}`;
    if (pair === warmed) return;
    warmed = pair;
    // the module keeps only these, readied; another tried in Settings goes once it's quiet
    quietly(() => feedbackNative?.keep([`open-${open}`, `back-${back}`]));
  },
};

/** the pair last made ready (none once Sounds goes off: the module let go of them) */
let warmed = "";

const audible = () => AppState.currentState === "active" && feedbackRecord.get().sounds;

function sounded(name: string, source: number | undefined): void {
  if (!audible()) return;
  watch();
  if (!feedbackNative) {
    void play(source);
    return;
  }
  try {
    feedbackNative.play(name, UI_VOLUME);
  } catch {
    // silence
  }
}

async function play(source: number | undefined): Promise<void> {
  if (source === undefined) return;
  const mine = generation;
  session ??= setAudioModeAsync({ playsInSilentMode: false, interruptionMode: "mixWithOthers", shouldPlayInBackground: false, allowsRecording: false }).then(
    () => true,
    () => {
      session = null;
      return false;
    },
  );
  // the app may have gone behind, or Sounds off, while the session was set
  if (!(await session) || mine !== generation || !audible()) return;
  let player: AudioPlayer;
  try {
    player = createAudioPlayer(source, { updateInterval: STATUS_EVERY });
  } catch {
    return;
  }
  let sub: { remove(): void } | null = null;
  const timer = setTimeout(() => free(player), FREED_AFTER);
  live.set(player, () => {
    clearTimeout(timer);
    sub?.remove();
    dispose(player);
  });
  try {
    sub = player.addListener("playbackStatusUpdate", (status) => {
      if (status.didJustFinish) free(player);
    });
    player.volume = UI_VOLUME;
    // a play asked for before it has loaded starts once it has, on both platforms (no wait for `isLoaded` here)
    player.play();
  } catch {
    free(player);
  }
}

function free(player: AudioPlayer): void {
  const release = live.get(player);
  if (!release) return;
  live.delete(player);
  release();
}

/**
 * Once, at the first sound or warming: the app going behind stops whatever is sounding; Sounds turned off stops it and
 * lets the module's players go; Sounds back on, or another sound chosen, readies the pair again.
 */
function watch(): void {
  if (watching) return;
  watching = true;
  const stopAll = () => {
    generation++;
    for (const p of live.keys()) free(p);
    quietly(() => feedbackNative?.stop());
  };
  AppState.addEventListener("change", (state) => state !== "active" && stopAll());
  feedbackRecord.subscribe(() => {
    if (feedbackRecord.get().sounds) return uiSounds.warm();
    stopAll();
    warmed = "";
    quietly(() => feedbackNative?.forget());
  });
}

function quietly(step: () => void): void {
  try {
    step();
  } catch {
    // the module gone: nothing sounding
  }
}

/** paused, out of the module's registry, and its native player freed; each step on its own, so a throw never skips the release */
function dispose(player: AudioPlayer): void {
  for (const step of [() => player.pause(), () => player.remove(), () => player.release()]) {
    try {
      step();
    } catch {
      // already gone
    }
  }
}
