import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyStoreSigning, DISTRIBUTION, IDENTITY } from "./with-store-signing.js";

const developer = () => ({ [IDENTITY]: '"iPhone Developer"' });

/** The shape `expo prebuild` makes: project-level Debug and Release lists, and the app target's own. */
function project() {
  const configs: Record<string, { isa: string; name: string; buildSettings: Record<string, string> }> = {
    projDebug: { isa: "XCBuildConfiguration", name: "Debug", buildSettings: developer() },
    projRelease: { isa: "XCBuildConfiguration", name: "Release", buildSettings: developer() },
    appDebug: { isa: "XCBuildConfiguration", name: "Debug", buildSettings: { DEVELOPMENT_TEAM: "49B5PS2NA3" } },
    appRelease: { isa: "XCBuildConfiguration", name: "Release", buildSettings: { DEVELOPMENT_TEAM: "49B5PS2NA3" } },
  };
  const lists = {
    projList: { buildConfigurations: [{ value: "projDebug" }, { value: "projRelease" }] },
    appList: { buildConfigurations: [{ value: "appDebug" }, { value: "appRelease" }] },
  };
  const targets = { app: { productType: '"com.apple.product-type.application"', buildConfigurationList: "appList" }, app_comment: "Terno" };
  return { configs, pbxNativeTargetSection: () => targets, pbxXCConfigurationList: () => lists, pbxXCBuildConfigurationSection: () => configs };
}

describe("Release builds sign for the App Store (plan 373)", () => {
  it("sets Apple Distribution on the app target's Release only, so the archive needs no registered device", () => {
    const p = project();
    applyStoreSigning(p);
    expect(p.configs.appRelease!.buildSettings[IDENTITY]).toBe(DISTRIBUTION);
    // Debug builds on a phone stay development; the project-level defaults that Pods inherit stay as Expo made them
    expect(p.configs.appDebug!.buildSettings[IDENTITY]).toBeUndefined();
    expect(p.configs.projRelease!.buildSettings).toEqual(developer());
    expect(p.configs.projDebug!.buildSettings).toEqual(developer());
  });

  it("is one of the app's config plugins", () => {
    const app = JSON.parse(readFileSync(join(import.meta.dirname, "../app.json"), "utf8"));
    expect(app.expo.plugins).toContain("./plugins/with-store-signing");
  });
});
