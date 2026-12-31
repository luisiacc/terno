// Plan 587: Apple's speech recognition, Resources/bin/terno-speech, is native/terno-speech.swift: main runs it and
// writes it the samples. macOS only; its recognizer needs macOS 26, and on an older one it says it has no languages.
import { assertMacExecutable } from "./mcp-bridge.mjs";
import { macHelperPath, runMacHelper, swiftHelper } from "./swift-helper.mjs";

export const SPEECH = swiftHelper("terno-speech", ["-parse-as-library"]);

/** Throws unless the .app's helper is a thin `arch` executable signed like the bridge, and lists its languages. */
export function assertMacSpeech(app, { signed, hardened, arch }) {
  const helper = macHelperPath(app, SPEECH);
  assertMacExecutable(app, helper, { signed, hardened, arch });
  const printed = runMacHelper(helper, ["languages"], arch);
  const languages = printed === null ? [] : JSON.parse(printed);
  if (!Array.isArray(languages)) throw new Error(`${helper} languages printed ${printed}`);
  console.log(`✓ ${helper}: ${printed === null ? "not run on an Intel Mac" : `runs (${languages.length} languages)`}`);
}
