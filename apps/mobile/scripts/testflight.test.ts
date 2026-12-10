import { describe, expect, it } from "vitest";
import { archiveArgs, buildNumber, certificatesByHash, entitlementsProblem, exportArgs, exportOptions, iconProblem, KEY_VARS, preflight, signingIdentities, TEAM_ID, teamOf } from "./testflight-steps.mjs";

const env = { APPLE_API_KEY: "/keys/AuthKey_TEST.p8", APPLE_API_KEY_ID: "KEYID", APPLE_API_ISSUER: "issuer-uuid" };
const ok = { env, exists: () => true, dirty: false, xcode: "Xcode 26.4", checkout: "/repo/terno" };
// a made-up key, the mistake of pasting the .p8's contents instead of its path
const pasted = "-----BEGIN PRIVATE KEY-----\nMIGTAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBHkwdwIBAQQgFAKEFAKEFAKE\n-----END PRIVATE KEY-----";

describe("TestFlight steps (plan 373)", () => {
  it("numbers builds by the UTC minute, always rising", () => {
    expect(buildNumber(new Date(Date.UTC(2026, 11, 10, 20, 5)))).toBe("202612102005");
    expect(Number(buildNumber(new Date(Date.UTC(2027, 0, 1, 0, 0))))).toBeGreaterThan(Number(buildNumber(new Date(Date.UTC(2026, 11, 31, 23, 59)))));
  });

  it("refuses to start without the key, without its file, with uncommitted work, or on an Xcode older than Expo's", () => {
    expect(preflight(ok)).toEqual([]);
    for (const name of KEY_VARS) expect(preflight({ ...ok, env: { ...env, [name]: "" } })[0]).toContain(name);
    expect(preflight({ ...ok, exists: () => false })[0]).toContain("no file");
    expect(preflight({ ...ok, dirty: true })[0]).toContain("uncommitted");
    expect(preflight({ ...ok, xcode: "Xcode 26.1.1" })[0]).toContain("Update Xcode");
    expect(preflight({ ...ok, xcode: "Xcode 27.0" })).toEqual([]);
  });

  it("takes the key only as an absolute path outside the checkout, and never prints what APPLE_API_KEY holds", () => {
    for (const value of [pasted, "keys/AuthKey_TEST.p8", "AuthKey_TEST.p8"]) {
      const problems = preflight({ ...ok, env: { ...env, APPLE_API_KEY: value } });
      expect(problems[0]).toContain("absolute path");
      for (const line of value.split("\n")) expect(problems.join("\n")).not.toContain(line);
    }
    // prebuild --clean deletes apps/mobile/ios, key and all, after this check
    for (const inside of ["/repo/terno/apps/mobile/ios/AuthKey_TEST.p8", "/repo/terno/AuthKey_TEST.p8"])
      expect(preflight({ ...ok, env: { ...env, APPLE_API_KEY: inside } })[0]).toContain("outside the checkout");
    expect(preflight({ ...ok, env: { ...env, APPLE_API_KEY: "/repo/terno-keys/AuthKey_TEST.p8" } })).toEqual([]);
  });

  it("archives unsigned, so no registered device is needed, and signs and uploads in the export with the key", () => {
    const archive = archiveArgs({ workspace: "ios/Terno.xcworkspace", scheme: "Terno", archivePath: "/o/Terno.xcarchive" });
    expect(archive).toEqual(expect.arrayContaining(["generic/platform=iOS", "Release", "CODE_SIGNING_ALLOWED=NO", "archive"]));
    // automatic signing would archive for development, and a development profile needs a device on the team
    expect(archive).not.toContain("-authenticationKeyPath");
    // a team or style on the command line reaches every Pods target too
    expect(archive.some((a) => a.startsWith("DEVELOPMENT_TEAM=") || a.startsWith("CODE_SIGN_STYLE="))).toBe(false);
    const exported = exportArgs({ archivePath: "/o/Terno.xcarchive", exportPath: "/o/export", optionsPath: "/o/E.plist", env });
    expect(exported).toContain("-allowProvisioningUpdates");
    const at = exported.indexOf("-authenticationKeyPath");
    expect(exported.slice(at + 1, at + 6)).toEqual([env.APPLE_API_KEY, "-authenticationKeyID", env.APPLE_API_KEY_ID, "-authenticationKeyIssuerID", env.APPLE_API_ISSUER]);
  });

  it("stops before archiving once the app has entitlements an unsigned archive would drop", () => {
    expect(entitlementsProblem({})).toBeNull();
    expect(entitlementsProblem({ "aps-environment": "production" })).toContain("aps-environment");
  });

  it("exports for the App Store, uploads, keeps our build number, internal testing only", () => {
    const plist = exportOptions();
    expect(plist).toContain("<key>method</key>\n\t<string>app-store-connect</string>");
    expect(plist).toContain("<key>destination</key>\n\t<string>upload</string>");
    expect(plist).toContain(`<key>teamID</key>\n\t<string>${TEAM_ID}</string>`);
    expect(plist).toContain("<key>manageAppVersionAndBuildNumber</key>\n\t<false/>");
    expect(plist).toContain("<key>testFlightInternalTestingOnly</key>\n\t<true/>");
  });

  it("finds the keychain's signing certificates by fingerprint and tells their team", () => {
    const ours = "A".repeat(40);
    const theirs = "B".repeat(40);
    const identities = signingIdentities(
      `  1) ${theirs} "Apple Development: Someone (DA229N496G)"\n  2) ${"C".repeat(40)} "Developer ID Application: Luisiacc LLC (${TEAM_ID})"\n  3) ${ours} "Apple Development: Someone (DA229N496G)"\n     3 valid identities found`,
    );
    // same name, two certificates: only the fingerprint tells them apart
    expect(identities).toEqual([
      { hash: theirs, name: "Apple Development: Someone (DA229N496G)" },
      { hash: ours, name: "Apple Development: Someone (DA229N496G)" },
    ]);
    const pem = (body: string) => `-----BEGIN CERTIFICATE-----\n${body}\n-----END CERTIFICATE-----`;
    const pems = certificatesByHash(`SHA-256 hash: ${"0".repeat(64)}\nSHA-1 hash: ${theirs}\n${pem("THEIRS")}\nSHA-256 hash: ${"1".repeat(64)}\nSHA-1 hash: ${ours}\n${pem("OURS")}\n`);
    expect(pems.get(theirs)).toBe(pem("THEIRS"));
    expect(pems.get(ours)).toBe(pem("OURS"));
    expect(teamOf(`subject=UID=X,CN=Apple Development: Someone (DA229N496G),OU=75G23QY623,O=Someone,C=US\n`)).toBe("75G23QY623");
    expect(teamOf(`subject=UID=X,CN=Apple Development: Someone (DA229N496G),OU=${TEAM_ID},O=Luisiacc LLC,C=US`)).toBe(TEAM_ID);
    expect(teamOf("subject=CN=Nobody,C=US")).toBeNull();
  });

  it("checks the archived icon compiled from the Icon Composer file", () => {
    const info = { CFBundleIcons: { CFBundlePrimaryIcon: { CFBundleIconName: "icon" } } };
    expect(iconProblem(info, true)).toBeNull();
    expect(iconProblem(info, false)).toContain("Assets.car");
    expect(iconProblem({ CFBundleIcons: { CFBundlePrimaryIcon: { CFBundleIconName: "AppIcon" } } }, true)).toContain("AppIcon");
    expect(iconProblem({}, true)).toContain("missing");
  });
});
