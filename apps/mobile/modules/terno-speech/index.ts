import { requireOptionalNativeModule } from "expo";
import type { SpeechSource } from "@terno/client/dictation";

/**
 * Plan 462 §3: dictation on the device only (ios/SpeechCore.swift, android/…/TernoSpeechModule.kt). Never a network
 * recognizer: iOS requires on-device recognition and checks the language's model when listening starts; Android uses
 * only the on-device recognizer, on Android 13+ where it can say the language is installed. Audio stays in memory.
 * Null in a build without the module: the composer then shows no mic.
 */
export const ternoSpeech = requireOptionalNativeModule<SpeechSource>("TernoSpeech");
