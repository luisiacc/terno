import { LOCALE_IDS } from "@terno/i18n";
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
});
