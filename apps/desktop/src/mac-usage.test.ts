/** Plans 328 and 587: the app carries what macOS needs to ask for Contacts and the microphone, in every language it ships. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error a build script (plain JS)
import { infoPlistStrings, MAC_ASKS, macLocalizations, macUsage, readUsage } from "../scripts/mac-usage.mjs";

describe("why the app asks (plans 328 and 587)", () => {
  it("has the entitlement of each and its reason in English and Spanish, from the catalog", async () => {
    const plist = readFileSync(join(__dirname, "../resources/entitlements.mac.plist"), "utf8");
    for (const { entitlement } of MAC_ASKS) expect(plist).toMatch(new RegExp(`<key>${entitlement.replaceAll(".", "\\.")}</key>\\s*<true/>`));
    const usage = await macUsage();
    expect(usage.en.NSContactsUsageDescription).toMatch(/Terno.*photos.*Mac/);
    expect(usage.es.NSContactsUsageDescription).toMatch(/Terno.*fotos.*Mac/);
    expect(usage.en.NSMicrophoneUsageDescription).toMatch(/Terno.*never leaves.*Mac/);
    expect(usage.es.NSMicrophoneUsageDescription).toMatch(/Terno.*nunca sale.*Mac/);
    expect(infoPlistStrings({ A: 'say "hi" \\ there', B: "two" })).toBe('"A" = "say \\"hi\\" \\\\ there";\n"B" = "two";\n');
  });

  it("the app has a folder for every language it ships, English's too, so macOS opens it in the person's first (an English-first Mac listing Spanish opened it in Spanish)", async () => {
    const usage = await macUsage();
    const folders = macLocalizations(usage);
    expect(folders.map((f: { path: string }) => f.path)).toEqual(["en.lproj/InfoPlist.strings", "es.lproj/InfoPlist.strings"]);
    expect(folders[0]!.strings).toBe(infoPlistStrings(usage.en));
    expect(folders[1]!.strings).toBe(infoPlistStrings(usage.es));
  });

  it.skipIf(process.platform !== "darwin")("the package check reads the reasons as macOS does: quotes and backslashes round-trip, another key doesn't count (Codex review)", () => {
    const dir = mkdtempSync(join(tmpdir(), "terno-strings-"));
    try {
      const text = 'Terno shows "photos" \\ from Contacts';
      const file = join(dir, "InfoPlist.strings");
      writeFileSync(file, infoPlistStrings({ NSContactsUsageDescription: text, NSMicrophoneUsageDescription: "two" }));
      expect(readUsage(file, "NSContactsUsageDescription")).toBe(text);
      expect(readUsage(file, "NSMicrophoneUsageDescription")).toBe("two");
      expect(readUsage(file, "NSCameraUsageDescription")).toBeUndefined();
      expect(readUsage(join(dir, "missing.strings"), "NSContactsUsageDescription")).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
