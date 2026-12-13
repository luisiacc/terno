import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import { AppState } from "react-native";
import type { BackSound, OpenSound } from "../lib/feedback";
import { feedbackRecord } from "./feedback-record";
import openBubble from "../../assets/sounds/open-bubble.wav";
import openMarimba from "../../assets/sounds/open-marimba.wav";
import openGlass from "../../assets/sounds/open-glass.wav";
import openFelt from "../../assets/sounds/open-felt.wav";
import openAir from "../../assets/sounds/open-air.wav";
import backBubble from "../../assets/sounds/back-bubble.wav";
import backMarimba from "../../assets/sounds/back-marimba.wav";
import backWood from "../../assets/sounds/back-wood.wav";
import backFelt from "../../assets/sounds/back-felt.wav";
import backAir from "../../assets/sounds/back-air.wav";

// plain imports, as all code is (no lazy loading): Metro bundles each file and gives its asset id (`scripts/ui-sounds.sh` makes them)
const OPEN: Record<OpenSound, number> = { bubble: openBubble, marimba: openMarimba, glass: openGlass, felt: openFelt, air: openAir };
const BACK: Record<BackSound, number> = { bubble: backBubble, marimba: backMarimba, wood: backWood, felt: backFelt, air: backAir };

/** the longest sound is 0.55 s: a player that never says it finished is freed this long after it starts */
const FREED_AFTER = 1200;
/** nothing reads a player's status: its timer (which on Android wakes for as long as the player lives) as rare as it goes */
const STATUS_EVERY = 60_000;
const VOLUME = 0.6;

/** the session set once, before the first sound: until then iOS's default would stop the person's music */
let session: Promise<boolean> | null = null;
/** each player sounding (or about to), with what frees it */
const live = new Map<AudioPlayer, () => void>();
/** bumped by each stop: a sound still waiting for the session then never starts (Astra's code review, 5) */
let generation = 0;
let watching = false;

/**
 * Plan 437 §8: the sounds for opening an email and going back. A player per sound, made as it plays and freed when it
 * finishes (or a moment after, if it never says), so none is open while the app is idle. The reel's session (plan 398):
 * it mixes with what's playing, a phone on silent stays silent. Nothing with Sounds off or the app not in front, and what's
 * sounding stops when the app goes behind or Sounds goes off (iOS and Android would otherwise resume it on return: Astra's
 * plan review, 11). A failure is silence. How late a cold player starts is checked on devices.
 */
export const uiSounds = {
  /** a conversation opened, in the sound chosen, or `sound` (Settings playing a choice) */
  open(sound?: OpenSound): void {
    void play(OPEN[sound ?? feedbackRecord.get().open]);
  },
  /** a conversation left by Back */
  back(sound?: BackSound): void {
    void play(BACK[sound ?? feedbackRecord.get().back]);
  },
};

const audible = () => AppState.currentState === "active" && feedbackRecord.get().sounds;

async function play(source: number | undefined): Promise<void> {
  if (source === undefined || !audible()) return;
  watch();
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
    player.volume = VOLUME;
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

/** once: the app going behind, or Sounds turned off, stops and frees whatever is sounding */
function watch(): void {
  if (watching) return;
  watching = true;
  const stopAll = () => {
    generation++;
    for (const p of live.keys()) free(p);
  };
  AppState.addEventListener("change", (state) => state !== "active" && stopAll());
  feedbackRecord.subscribe(() => !feedbackRecord.get().sounds && stopAll());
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
