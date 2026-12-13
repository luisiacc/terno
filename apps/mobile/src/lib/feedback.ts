/**
 * Plan 437: this phone's sounds and haptics, a record of its own (`host/feedback-record.ts`, Documents/feedback.json): the
 * sample mail and your own mail feel the same, and the desktop has neither. Haptics off silences every haptic Terno makes;
 * sounds off, every sound (the reel's too). Opening and leaving an email each have five sounds to choose from (the owner
 * asked for five proposals of each; all ten ship as choices).
 */
export const OPEN_SOUNDS = ["bubble", "marimba", "glass", "felt", "air"] as const;
export const BACK_SOUNDS = ["bubble", "marimba", "wood", "felt", "air"] as const;
export type OpenSound = (typeof OPEN_SOUNDS)[number];
export type BackSound = (typeof BACK_SOUNDS)[number];

export interface Feedback {
  haptics: boolean;
  sounds: boolean;
  open: OpenSound;
  back: BackSound;
}

/** all on; Felt opening and Wood going back, the owner's picks of the five each (2026-12-12) */
export const DEFAULT_FEEDBACK: Feedback = { haptics: true, sounds: true, open: "felt", back: "wood" };

/** The record as written; anything missing, unreadable or unknown (a sound a later build dropped) reads as its default. */
export function feedbackOf(text: string | null): Feedback {
  let raw: Record<string, unknown> = {};
  try {
    const parsed: unknown = text ? JSON.parse(text) : null;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) raw = parsed as Record<string, unknown>;
  } catch {
    // a broken file is a fresh one
  }
  const d = DEFAULT_FEEDBACK;
  return {
    haptics: typeof raw.haptics === "boolean" ? raw.haptics : d.haptics,
    sounds: typeof raw.sounds === "boolean" ? raw.sounds : d.sounds,
    open: (OPEN_SOUNDS as readonly unknown[]).includes(raw.open) ? (raw.open as OpenSound) : d.open,
    back: (BACK_SOUNDS as readonly unknown[]).includes(raw.back) ? (raw.back as BackSound) : d.back,
  };
}

/**
 * Plan 437 §7: whether a screen went because the person went back. The native stack's own back button and its edge swipe
 * dispatch `POP` naming the screen they came from (`source`); Android's Back key and an in-app Back control dispatch
 * `GO_BACK`, which counts only when one of them said so (`byHand`). The app leaving on its own (`router.back()` after
 * an act, `router.dismiss()`, a notification clearing the stack, a replace) is never a back (Astra's reviews: plan, 5;
 * code, 2).
 */
export function isBack(action: { type: string; source?: unknown } | undefined, byHand = false): boolean {
  if (action?.type === "POP") return typeof action.source === "string";
  return action?.type === "GO_BACK" && byHand;
}
