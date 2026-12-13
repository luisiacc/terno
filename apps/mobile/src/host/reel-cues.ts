import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import { haptic } from "../lib/haptics";
import { feedbackRecord } from "./feedback-record";
import type { ReelCues, ReelHaptic, ReelSound } from "../lib/matters-reel";
import tick1 from "../../assets/sounds/tick-1.wav";
import tick2 from "../../assets/sounds/tick-2.wav";
import tick3 from "../../assets/sounds/tick-3.wav";
import tick4 from "../../assets/sounds/tick-4.wav";
import tick5 from "../../assets/sounds/tick-5.wav";
import tick6 from "../../assets/sounds/tick-6.wav";
import tick7 from "../../assets/sounds/tick-7.wav";
import whoosh from "../../assets/sounds/whoosh.wav";
import chime from "../../assets/sounds/chime.wav";

// plain imports, as all code is (no lazy loading): Metro bundles each file and gives its asset id
const SOURCES: Record<ReelSound, number> = {
  "tick-1": tick1,
  "tick-2": tick2,
  "tick-3": tick3,
  "tick-4": tick4,
  "tick-5": tick5,
  "tick-6": tick6,
  "tick-7": tick7,
  whoosh,
  chime,
};

const VOLUME: Partial<Record<ReelSound, number>> = { whoosh: 0.7, chime: 0.8 };

/** a sound whose seek takes longer than this would land out of time: dropped */
const SEEK_LATE = 120;

/**
 * Plan 398: the What matters reel's sounds and haptics (`ReelCues`). The players open with a run that may sound (never
 * for a skip, Reduce Motion or a screen reader) and close when it stops: its page left, or its sounds done (on Android
 * an open player polls its status, Astra's code review, 3). The session mixes with what's playing and keeps a silenced
 * phone silent. A cue before the players are ready, or after a failure to open them, is felt but not heard; a sound
 * asked for before a stop never starts after it (review, 2). The haptics never fail a cue. With Settings → Sounds &
 * Haptics' Sounds off (plan 437), no players open and nothing sounds, and turning it off mid-run stops the run's sounds;
 * the haptics follow their own switch.
 */
export function reelCues(): ReelCues {
  const players = new Map<ReelSound, AudioPlayer>();
  let opening: Promise<boolean> | null = null;
  // bumped by each stop: an opening or a seek that finishes after it does nothing (and closes what the opening made)
  let generation = 0;
  // plan 437: while it holds players, Sounds turned off is a stop (its opening and seeks then do nothing: Astra's code review, 3)
  let unwatch: (() => void) | null = null;
  const close = () => {
    for (const p of players.values()) dispose(p);
    players.clear();
  };
  const stop = () => {
    generation++;
    opening = null;
    unwatch?.();
    unwatch = null;
    close();
  };
  return {
    prepare() {
      if (!feedbackRecord.get().sounds) return Promise.resolve(false);
      unwatch ??= feedbackRecord.subscribe(() => !feedbackRecord.get().sounds && stop());
      const mine = generation;
      opening ??= (async () => {
        try {
          // a phone on silent stays silent; music the person is playing goes on under the reel
          await setAudioModeAsync({ playsInSilentMode: false, interruptionMode: "mixWithOthers", shouldPlayInBackground: false, allowsRecording: false });
          if (mine !== generation) return false;
          // each one kept as it's made, so a failure partway closes those already open (review, 8)
          for (const s of Object.keys(SOURCES) as ReelSound[]) {
            const player = createAudioPlayer(SOURCES[s]);
            players.set(s, player);
            player.volume = VOLUME[s] ?? 0.6;
          }
          return true;
        } catch {
          if (mine === generation) {
            close();
            opening = null;
          }
          return false;
        }
      })();
      return opening;
    },
    play(cue) {
      if (cue.haptic) FEEL[cue.haptic]();
      const player = cue.sound ? players.get(cue.sound) : undefined;
      if (!player || !player.isLoaded || !feedbackRecord.get().sounds) return;
      const mine = generation;
      const asked = Date.now();
      void player.seekTo(0).then(() => {
        if (mine === generation && Date.now() - asked <= SEEK_LATE) player.play();
      }, () => {});
    },
    stop,
    release: stop,
  };
}

/** paused, out of the module's registry, and its native player freed (`remove` alone keeps it and its status loop) */
function dispose(player: AudioPlayer): void {
  try {
    player.pause();
    player.remove();
    player.release();
  } catch {
    // already gone
  }
}

/** through the app's one vocabulary (plan 400, Astra's review, 19), which never fails or fires in the background */
const FEEL: Record<ReelHaptic, () => void> = { gather: haptic.act, landed: haptic.landed };
