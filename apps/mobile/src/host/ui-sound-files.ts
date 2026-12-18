import type { BackSound, OpenSound } from "../lib/feedback";
import openTap from "../../modules/terno-feedback/sounds/open-tap.wav";
import openRise from "../../modules/terno-feedback/sounds/open-rise.wav";
import openWarm from "../../modules/terno-feedback/sounds/open-warm.wav";
import openHollow from "../../modules/terno-feedback/sounds/open-hollow.wav";
import openPad from "../../modules/terno-feedback/sounds/open-pad.wav";
import backBubble from "../../modules/terno-feedback/sounds/back-bubble.wav";
import backMarimba from "../../modules/terno-feedback/sounds/back-marimba.wav";
import backWood from "../../modules/terno-feedback/sounds/back-wood.wav";
import backFelt from "../../modules/terno-feedback/sounds/back-felt.wav";
import backAir from "../../modules/terno-feedback/sounds/back-air.wav";

/**
 * Plan 437 §11: the sounds as expo-audio plays them (Android, until the `terno-feedback` module's step): plain imports, as
 * all code is (no lazy loading); Metro bundles each file and gives its asset id. iOS plays them from the module's own
 * bundle (`ui-sound-files.ios.ts`), so Metro doesn't ship them twice there.
 */
// every choice has its file (a missing one would be silence, the default too: Codex's code review of §14, 4)
export const OPEN_FILES: Partial<Record<OpenSound, number>> = { tap: openTap, rise: openRise, warm: openWarm, hollow: openHollow, pad: openPad } satisfies Record<OpenSound, number>;
export const BACK_FILES: Partial<Record<BackSound, number>> = { bubble: backBubble, marimba: backMarimba, wood: backWood, felt: backFelt, air: backAir } satisfies Record<BackSound, number>;
export { default as SENT_FILE } from "../../modules/terno-feedback/sounds/sent.wav";
