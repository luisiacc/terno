import { NativeModule, requireOptionalNativeModule } from "expo";

/** what `impact` and `prepare` take: an impact's style, the selection tick, or a notification's kind */
export type HapticKind = "soft" | "light" | "medium" | "rigid" | "heavy" | "selection" | "success" | "warning" | "error";

/**
 * Plan 437 §11: the iOS module (ios/TernoFeedbackModule.swift) for the phone's UI sounds and haptics. Null where it isn't
 * built (Android until its step, a build from before it, tests): sounds go through expo-audio and haptics through
 * expo-haptics there.
 */
declare class TernoFeedbackModule extends NativeModule {
  /** the chosen pair (`open-felt`, `back-wood`) loaded and readied, off JS's thread; any other let go once quiet */
  keep(names: string[]): void;
  /** plays it from its start at `volume` (0–1); returns at once */
  play(name: string, volume: number): void;
  /** whatever is sounding, or asked for and not yet started, stops */
  stop(): void;
  /** stopped and let go */
  forget(): void;
  prepare(kind: HapticKind): Promise<void>;
  impact(kind: HapticKind): Promise<void>;
}

export const feedbackNative = requireOptionalNativeModule<TernoFeedbackModule>("TernoFeedback");
