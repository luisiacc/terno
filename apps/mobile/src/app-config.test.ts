import { LOCALE_IDS } from "@terno/i18n";
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const expo = JSON.parse(readFileSync(join(root, "app.json"), "utf8")).expo;
const ios = expo.ios;

describe("app.json", () => {
  // without them iOS draws its own controls (the Search tab, Back, Cancel) in English beside translated labels
  it("declares every language Terno ships to iOS", () => {
    expect([...ios.infoPlist.CFBundleLocalizations].sort()).toEqual([...LOCALE_IDS].sort());
  });

  // plan 383, Astra's review 10: Android 13+ offers a language for Terno alone only when the app declares its languages
  it("declares every language Terno ships to Android, as its locale config", () => {
    const entry = expo.plugins.find((p: unknown) => Array.isArray(p) && p[0] === "./plugins/android-locales");
    expect([...entry[1].locales].sort()).toEqual([...LOCALE_IDS].sort());
    const { localesXml } = createRequire(import.meta.url)("../plugins/android-locales.js");
    expect(localesXml(["en", "es"])).toContain('<locale android:name="en"/>\n  <locale android:name="es"/>');
  });

  // plan 373: what a TestFlight build needs from the config
  it("signs for Luisiacc LLC's team, on the app target only", () => {
    expect(ios.appleTeamId).toBe("49B5PS2NA3");
  });

  it("uses the Mac's Icon Composer icon", () => {
    expect(resolve(root, ios.icon)).toBe(resolve(root, "../desktop/resources/icon.icon"));
    expect(existsSync(join(root, ios.icon, "icon.json"))).toBe(true);
  });

  // only the system's HTTPS so far; plan 373 says when this must be looked at again (Stage 1's crypto)
  it("declares no non-exempt encryption, through Expo's own key", () => {
    expect(ios.config.usesNonExemptEncryption).toBe(false);
    expect(ios.infoPlist.ITSAppUsesNonExemptEncryption).toBeUndefined();
  });

  // plan 380 §1: the phone trusts exactly the keys production signs with (the desktop's release bakes the same file)
  it("points Pro at production, with production's public keys", () => {
    const production = JSON.parse(readFileSync(join(root, "../cloud/production-public-key.json"), "utf8"));
    expect(expo.extra.cloud).toEqual({ cloudUrl: "https://cloud.terno.app", entitlementKeys: production });
  });
  // plan 381: iOS's app refresh, and the module's identifier, which iOS refuses to schedule unless it's listed; no push
  // entitlement (local notifications need none), so plan 373's unsigned archive keeps working
  it("declares background fetch and the refresh task's identifier, with no push entitlement", () => {
    expect(ios.infoPlist.UIBackgroundModes).toEqual(["fetch"]);
    expect(ios.infoPlist.BGTaskSchedulerPermittedIdentifiers).toEqual(["dev.terno.mobile.refresh"]);
    const swift = readFileSync(join(root, "modules/terno-lifecycle/ios/LifecycleCenter.swift"), "utf8");
    expect(swift).toContain('let refreshIdentifier = "dev.terno.mobile.refresh"');
    expect(ios.entitlements?.["aps-environment"]).toBeUndefined();
    expect(JSON.stringify(expo.plugins)).not.toContain("expo-notifications");
  });
  // plan 396: the reel's sounds play in front only; expo-audio's plugin otherwise asks for the microphone, background
  // audio (a mode App Review questions) and Android's recording and foreground services
  it("plays sound without the microphone or background audio", () => {
    const entry = expo.plugins.find((p: unknown) => Array.isArray(p) && p[0] === "expo-audio");
    expect(entry?.[1]).toEqual({ microphonePermission: false, recordAudioAndroid: false, enableBackgroundPlayback: false, enableBackgroundRecording: false });
  });
});
