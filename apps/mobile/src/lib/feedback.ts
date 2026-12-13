/**
 * Plan 437: this phone's sounds and haptics, a record of its own (`host/feedback-record.ts`, Documents/feedback.json): the
 * sample mail and your own mail feel the same, and the desktop has neither. Haptics off silences every haptic Terno makes;
 * sounds off, every sound (the reel's too). Opening and leaving an email each have five sounds to choose from (the owner
 * asked for five proposals of each; all ten ship as choices). The openings are wooden keys (§14), in place of the first five.
 */
export const OPEN_SOUNDS = ["tap", "rise", "warm", "hollow", "pad"] as const;
export const BACK_SOUNDS = ["bubble", "marimba", "wood", "felt", "air"] as const;
export type OpenSound = (typeof OPEN_SOUNDS)[number];
export type BackSound = (typeof BACK_SOUNDS)[number];

export interface Feedback {
  haptics: boolean;
  sounds: boolean;
  open: OpenSound;
  back: BackSound;
}

/** all on; Hollow opening (2026-12-13) and Wood going back (2026-12-12), the owner's picks of the five each */
export const DEFAULT_FEEDBACK: Feedback = { haptics: true, sounds: true, open: "hollow", back: "wood" };

/** The record as written; anything missing, unreadable or unknown (a sound a later build dropped, as the first five openings) reads as its default. */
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
 * Plan 437 §7: whether screen `key` went because the person went back. The native stack's own back button and its edge
 * swipe dispatch `POP` naming the screen they took (`source`), and a tab tapped again pops its stack to the top the same
 * way (the person's own going back too); Android's Back key and an in-app Back control dispatch
 * `GO_BACK`, which counts only when one of them said so (`byHand`). The app leaving on its own (`router.back()` after
 * an act, `router.dismiss()`, a notification clearing the stack, a replace) is never a back (Astra's reviews: plan, 5;
 * code, 2).
 */
export function isBack(action: { type: string; source?: unknown } | undefined, key: string, byHand = false): boolean {
  // the native pop of this very screen (Codex's review of §11, 8)
  if (action?.type === "POP") return action.source === key;
  return action?.type === "GO_BACK" && byHand;
}
