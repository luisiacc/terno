import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = (path: string) => readFileSync(new URL(`../../modules/terno-speech/${path}`, import.meta.url), "utf8");

describe("the native dictation boundary", () => {
  it("gives spellings only to the on-device iPhone request, including after a pause", () => {
    const ios = source("ios/SpeechCore.swift");
    expect(ios).toContain("recognizer.supportsOnDeviceRecognition");
    expect(ios).toContain("request.requiresOnDeviceRecognition = true");
    expect(ios).toContain("request.contextualStrings = names");
    expect(ios).not.toContain("Self.request()");
    expect(ios).toContain("audio.setCategory(.record, mode: .default)");
  });

  it("asks only the installed Android recognizer for formatting and names, never the capability probe", () => {
    const android = source("android/src/main/java/dev/terno/speech/TernoSpeechModule.kt");
    expect(android).toContain("support.installedOnDeviceLanguages");
    expect(android).toContain("SpeechRecognizer.createOnDeviceSpeechRecognizer");
    expect(android).not.toContain("SpeechRecognizer.createSpeechRecognizer(");
    const [probe, listen] = android.split("private fun start(");
    for (const extra of ["EXTRA_BIASING_STRINGS", "FORMATTING_OPTIMIZE_QUALITY"]) {
      expect(probe).not.toContain(extra);
      expect(listen).toContain(extra);
    }
  });
});
