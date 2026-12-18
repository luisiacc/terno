import type { BackSound, OpenSound } from "../lib/feedback";

/**
 * Plan 437 §11: on iOS the `terno-feedback` module plays the sounds from its pod's bundle, so Metro ships none of them
 * (`ui-sound-files.ts` is everyone else's)
 */
export const OPEN_FILES: Partial<Record<OpenSound, number>> = {};
export const BACK_FILES: Partial<Record<BackSound, number>> = {};
export const SENT_FILE = undefined;
