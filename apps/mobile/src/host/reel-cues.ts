import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import { impactAsync, ImpactFeedbackStyle, notificationAsync, NotificationFeedbackType, selectionAsync } from "expo-haptics";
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

/**
 * Plan 396: the What matters reel's sounds and haptics (`ReelCues`). The players open with the first run that may sound
 * (never for a skip, Reduce Motion or a screen reader) and close with the reel. The session mixes with what's playing
 * and keeps a silenced phone silent; a cue before the players are ready, or after a failure to open them, is felt but
 * not heard. The haptics never fail a cue.
 */
export function reelCues(): ReelCues {
  let players: Map<ReelSound, AudioPlayer> | null = null;
  let opening: Promise<boolean> | null = null;
  // bumped by each release: an opening that finishes after it closes what it made (a later run opens them again)
  let generation = 0;
  const close = () => {
    for (const p of players?.values() ?? []) p.remove();
    players = null;
  };
  return {
    prepare() {
      const mine = generation;
      opening ??= (async () => {
        try {
          // a phone on silent stays silent; music the person is playing goes on under the reel
          await setAudioModeAsync({ playsInSilentMode: false, interruptionMode: "mixWithOthers", shouldPlayInBackground: false, allowsRecording: false });
          if (mine !== generation) return false;
          players = new Map((Object.keys(SOURCES) as ReelSound[]).map((s) => {
            const player = createAudioPlayer(SOURCES[s]);
            player.volume = VOLUME[s] ?? 0.6;
            return [s, player];
          }));
          return true;
        } catch {
          close();
          return false;
        }
      })();
      return opening;
    },
    play(cue) {
      if (cue.haptic) haptic(cue.haptic);
      const player = cue.sound ? players?.get(cue.sound) : undefined;
      if (!player) return;
      void player.seekTo(0).then(() => player.play(), () => {});
    },
    stop() {
      for (const p of players?.values() ?? []) if (p.playing) p.pause();
    },
    release() {
      generation++;
      opening = null;
      close();
    },
  };
}

function haptic(kind: ReelHaptic): void {
  const done = kind === "light" ? impactAsync(ImpactFeedbackStyle.Light) : kind === "success" ? notificationAsync(NotificationFeedbackType.Success) : selectionAsync();
  done.catch(() => {});
}
