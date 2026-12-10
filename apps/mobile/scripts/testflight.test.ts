import { describe, expect, it } from "vitest";
import { archiveArgs, buildNumber, exportArgs, exportOptions, iconProblem, KEY_VARS, preflight, TEAM_ID } from "./testflight-steps.mjs";

const env = { APPLE_API_KEY: "/keys/AuthKey_TEST.p8", APPLE_API_KEY_ID: "KEYID", APPLE_API_ISSUER: "issuer-uuid" };
const ok = { env, exists: () => true, dirty: false, xcode: "Xcode 26.4" };

describe("TestFlight steps (plan 373)", () => {
  it("numbers builds by the UTC minute, always rising", () => {
    expect(buildNumber(new Date(Date.UTC(2026, 11, 10, 20, 5)))).toBe("202612102005");
    expect(Number(buildNumber(new Date(Date.UTC(2027, 0, 1, 0, 0))))).toBeGreaterThan(Number(buildNumber(new Date(Date.UTC(2026, 11, 31, 23, 59)))));
  });

  it("refuses to start without the key, without its file, with uncommitted work, or on an Xcode older than Expo's", () => {
    expect(preflight(ok)).toEqual([]);
    for (const name of KEY_VARS) expect(preflight({ ...ok, env: { ...env, [name]: "" } })[0]).toContain(name);
    expect(preflight({ ...ok, exists: () => false })[0]).toContain(env.APPLE_API_KEY);
    expect(preflight({ ...ok, dirty: true })[0]).toContain("uncommitted");
    expect(preflight({ ...ok, xcode: "Xcode 26.1.1" })[0]).toContain("Update Xcode");
    expect(preflight({ ...ok, xcode: "Xcode 27.0" })).toEqual([]);
  });

  it("signs and uploads with the key at an absolute path, leaving the team to the app target", () => {
    const relative = { ...env, APPLE_API_KEY: "keys/AuthKey_TEST.p8" };
    const archive = archiveArgs({ workspace: "ios/Terno.xcworkspace", scheme: "Terno", archivePath: "/o/Terno.xcarchive", env: relative });
    for (const args of [archive, exportArgs({ archivePath: "/o/Terno.xcarchive", exportPath: "/o/export", optionsPath: "/o/E.plist", env: relative })]) {
      expect(args).toContain("-allowProvisioningUpdates");
      const at = args.indexOf("-authenticationKeyPath");
      expect(args[at + 1]!.startsWith("/")).toBe(true);
      expect(args.slice(at + 2, at + 6)).toEqual(["-authenticationKeyID", env.APPLE_API_KEY_ID, "-authenticationKeyIssuerID", env.APPLE_API_ISSUER]);
    }
    expect(archive).toEqual(expect.arrayContaining(["generic/platform=iOS", "Release", "archive"]));
    // a build setting on the command line reaches every Pods target too
    expect(archive.some((a) => a.startsWith("DEVELOPMENT_TEAM=") || a.startsWith("CODE_SIGN_STYLE="))).toBe(false);
  });

  it("exports for the App Store, uploads, keeps our build number, internal testing only", () => {
    const plist = exportOptions();
    expect(plist).toContain("<key>method</key>\n\t<string>app-store-connect</string>");
    expect(plist).toContain("<key>destination</key>\n\t<string>upload</string>");
    expect(plist).toContain(`<key>teamID</key>\n\t<string>${TEAM_ID}</string>`);
    expect(plist).toContain("<key>manageAppVersionAndBuildNumber</key>\n\t<false/>");
    expect(plist).toContain("<key>testFlightInternalTestingOnly</key>\n\t<true/>");
  });

  it("checks the archived icon compiled from the Icon Composer file", () => {
    const info = { CFBundleIcons: { CFBundlePrimaryIcon: { CFBundleIconName: "icon" } } };
    expect(iconProblem(info, true)).toBeNull();
    expect(iconProblem(info, false)).toContain("Assets.car");
    expect(iconProblem({ CFBundleIcons: { CFBundlePrimaryIcon: { CFBundleIconName: "AppIcon" } } }, true)).toContain("AppIcon");
    expect(iconProblem({}, true)).toContain("missing");
  });
});
