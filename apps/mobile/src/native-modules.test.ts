import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const modules = join(dirname(fileURLToPath(import.meta.url)), "../modules");
/** our iOS Swift, comments left out */
const swift = readdirSync(modules, { recursive: true, encoding: "utf8" })
  .filter((f) => /\/ios\/[^/]+\.swift$/.test(f))
  .map((file) => ({ file, code: readFileSync(join(modules, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "") }));

/** Plan 502: what ended the app from Swift, where neither the compiler nor a Debug build says so. */
describe("the phone's native modules", () => {
  // nil in a Release build behind a header that promises a value: Swift ends the app (eight TestFlight reports)
  it("never ask React Native for its dev menu's configuration from Swift", () => {
    expect(swift.length).toBeGreaterThan(10);
    expect(swift.filter((s) => s.code.includes("RCTDevMenuConfiguration")).map((s) => s.file)).toEqual([]);
  });

  // AVFAudio answers a microphone that changed with an Objective-C exception, which Swift can't catch (Microphone.m does)
  it("leave the microphone's engine to Objective-C", () => {
    const calls = /\.inputNode\b|\.(install|remove)Tap\(|\bengine\.(prepare|start|stop|reset)\(/g;
    expect(swift.flatMap((s) => (s.code.match(calls) ?? []).map((call) => `${s.file}: ${call}`))).toEqual([]);
    expect(swift.some((s) => s.code.includes("TernoMicrophone.start("))).toBe(true);
  });
});
