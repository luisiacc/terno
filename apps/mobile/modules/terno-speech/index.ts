import { requireOptionalNativeModule } from "expo";

/**
 * Plan 462 §3: dictation on the device only (ios/SpeechCore.swift, android/…/TernoSpeechModule.kt). Never a network
 * recognizer: iOS requires on-device recognition and checks the language's model when listening starts; Android uses
 * only the on-device recognizer, on Android 13+ where it can say the language is installed. Audio stays in memory.
 * Null in a build without the module: the composer then shows no mic.
 */
export type SpeechPermission = "granted" | "denied" | "undetermined";
export type SpeechStartError = "unavailable" | "denied" | "busy" | "audio";
export type SpeechEndReason = "stopped" | "cancelled" | "silence" | "error";

/**
 * Every event carries the `session` given to `start`. `phrase` counts the phrases of one session from 1: `partial` is
 * the phrase's whole text as revised so far (never a delta), `final` its finished text, at most once per phrase.
 */
export interface SpeechEvents {
  partial: (event: { session: number; phrase: number; text: string }) => void;
  final: (event: { session: number; phrase: number; text: string }) => void;
  /** the voice's loudness, 0…1, at most about 15 a second */
  level: (event: { session: number; level: number }) => void;
  end: (event: { session: number; reason: SpeechEndReason }) => void;
  /** before an `end` with reason "error" */
  error: (event: { session: number; code: string; message: string }) => void;
}

export interface SpeechSubscription {
  remove(): void;
}

export interface TernoSpeechNative {
  /**
   * on-device recognition for this BCP-47 tag is there now: prefer the phone's region in the same language, then the
   * catalog region. Android before 13, or anything it can't tell, is false
   */
  available(locale: string): Promise<boolean>;
  /** the microphone and speech recognition together */
  permission(): Promise<SpeechPermission>;
  /** asks for what's undetermined, then answers as `permission` */
  request(): Promise<SpeechPermission | "cancelled">;
  /** starts listening; rejects with a `code` of SpeechStartError if it can't */
  start(session: number, locale: string, names: string[]): Promise<void>;
  /** finish: the phrase in progress gives its final, then `end` "stopped" */
  stop(): void;
  /** drop: `end` "cancelled" at once, no final */
  cancel(session: number): void;
  addListener<E extends keyof SpeechEvents>(event: E, listener: SpeechEvents[E]): SpeechSubscription;
}

export const ternoSpeech = requireOptionalNativeModule<TernoSpeechNative>("TernoSpeech");
