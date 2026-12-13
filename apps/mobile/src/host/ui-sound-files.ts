import type { BackSound, OpenSound } from "../lib/feedback";
import openBubble from "../../modules/terno-feedback/sounds/open-bubble.wav";
import openMarimba from "../../modules/terno-feedback/sounds/open-marimba.wav";
import openGlass from "../../modules/terno-feedback/sounds/open-glass.wav";
import openFelt from "../../modules/terno-feedback/sounds/open-felt.wav";
import openAir from "../../modules/terno-feedback/sounds/open-air.wav";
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
export const OPEN_FILES: Partial<Record<OpenSound, number>> = { bubble: openBubble, marimba: openMarimba, glass: openGlass, felt: openFelt, air: openAir };
export const BACK_FILES: Partial<Record<BackSound, number>> = { bubble: backBubble, marimba: backMarimba, wood: backWood, felt: backFelt, air: backAir };
