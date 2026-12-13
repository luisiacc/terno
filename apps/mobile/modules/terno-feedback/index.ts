import { NativeModule, requireOptionalNativeModule } from "expo";

/** what `impact` and `prepare` take: an impact's style, the selection tick, or a notification's kind */
export type HapticKind = "soft" | "light" | "medium" | "rigid" | "heavy" | "selection" | "success" | "warning" | "error";

/** how `back` took it */
export type BackStart = "now" | "swipe" | "cancelled" | "taken" | "none";

/**
 * Plan 437 §11: the iOS module (ios/TernoFeedbackModule.swift) for the phone's UI sounds and haptics. Null where it isn't
 * built (Android until its step, a build from before it, tests): sounds go through expo-audio and haptics through
 * expo-haptics there.
 */
declare class TernoFeedbackModule extends NativeModule {
  /** the chosen pair (`open-hollow`, `back-wood`) loaded and readied, off JS's thread; any other let go once quiet */
  keep(names: string[]): void;
  /** plays it from its start at `volume` (0–1); returns at once */
  play(name: string, volume: number): void;
  /** whatever is sounding, or asked for and not yet started, stops */
  stop(): void;
  /** stopped and let go */
  forget(): void;
  prepare(kind: HapticKind): Promise<void>;
  impact(kind: HapticKind): Promise<void>;
  /**
   * Going back (plan 437 §12), asked as the stack starts taking the screen in front away: `now` felt and heard (a pop
   * under way), `swipe` as it's let go and goes on (never if it springs back), `cancelled` (let go and back already),
   * `taken` (an earlier ask has this pop), or `none`: no pop under way, JS's to do when the screen has gone.
   */
  back(sound: string | null, volume: number, haptic: HapticKind | null): Promise<BackStart>;
}

export const feedbackNative = requireOptionalNativeModule<TernoFeedbackModule>("TernoFeedback");
