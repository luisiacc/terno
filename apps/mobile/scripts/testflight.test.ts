import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import plist from "plist";
import { describe, expect, it } from "vitest";
import { archiveArgs, buildNumber, BUNDLE_ID, distribution, distributions, testflightCommand, iconProblem, KEY_VARS, preflight, productOf, PROFILE, signedEntitlements, signedProblem, TARGETS, TEAM_ID, withDistribution } from "./testflight-steps.mjs";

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
      for (const exportOnly of [true, false])
        expect(preflight({ ...ok, exportOnly, env: { ...env, APPLE_API_KEY: inside } })[0]).toContain("outside the checkout");
    expect(preflight({ ...ok, env: { ...env, APPLE_API_KEY: "/repo/terno-keys/AuthKey_TEST.p8" } })).toEqual([]);
  });

  const der = Buffer.from("test distribution certificate");
  const hash = createHash("sha1").update(der).digest("hex").toUpperCase();
  const identities = `1) ${"A".repeat(40)} "Apple Development: Other"\n  2) ${hash} "Apple Distribution: Test"`;
  const entitlements = {
    "aps-environment": "production", "application-identifier": TEAM_ID + "." + BUNDLE_ID,
    "com.apple.developer.team-identifier": TEAM_ID, "get-task-allow": false, "beta-reports-active": true,
    "keychain-access-groups": [`${TEAM_ID}.${BUNDLE_ID}`, `${TEAM_ID}.${BUNDLE_ID}.notice`],
  };
  const profile = {
    UUID: "profile", Name: PROFILE, Platform: ["iOS"], TeamIdentifier: [TEAM_ID], ExpirationDate: new Date(1000),
    DeveloperCertificates: [der], Entitlements: entitlements,
  };
  const [app, notice] = TARGETS as [(typeof TARGETS)[number], (typeof TARGETS)[number]];
  // plan 540 stage 3: the notification extension's: no push, its own App ID, only the shared Keychain group
  const noticeEntitlements = { "application-identifier": `${TEAM_ID}.${notice.bundle}`, "com.apple.developer.team-identifier": TEAM_ID, "get-task-allow": false, "beta-reports-active": true, "keychain-access-groups": [`${TEAM_ID}.${notice.bundle}`] };
  const noticeProfile = { ...profile, UUID: "notice-profile", Name: notice.profile, Entitlements: noticeEntitlements };
  const signing = [{ ...app, uuid: profile.UUID, hash }, { ...notice, uuid: noticeProfile.UUID, hash }];

  it("selects only an unexpired App Store push profile and its local distribution certificate", () => {
    expect(distribution([profile], identities, 500)).toEqual({ uuid: profile.UUID, hash });
    for (const invalid of [
      { Name: "Other" }, { Platform: ["MacOS"] }, { TeamIdentifier: ["OTHER"] }, { ExpirationDate: new Date(500) },
      { ProvisionedDevices: ["phone"] }, { ProvisionsAllDevices: true }, { DeveloperCertificates: [Buffer.from("other")] },
      { Entitlements: { ...entitlements, "beta-reports-active": false } },
    ]) expect(() => distribution([{ ...profile, ...invalid }], identities, 500)).toThrow(PROFILE);
    expect(() => distribution([profile], identities.replace("Distribution", "Development"), 500)).toThrow(PROFILE);
  });

  it("plan 540 stage 3: the notification extension is signed with its own profile, on the app's certificate", () => {
    // a profile's Keychain groups are the team's wildcard
    const wild = (p: typeof profile | typeof noticeProfile) => ({ ...p, Entitlements: { ...p.Entitlements, "keychain-access-groups": [`${TEAM_ID}.*`] } });
    expect(distributions([wild(profile), wild(noticeProfile)], identities, 500)).toEqual(signing);
    expect(() => distributions([profile], identities, 500)).toThrow(notice.profile);
    const other = Buffer.from("another distribution certificate");
    const both = `${identities}\n  3) ${createHash("sha1").update(other).digest("hex").toUpperCase()} "Apple Distribution: Other"`;
    expect(() => distributions([profile, { ...noticeProfile, DeveloperCertificates: [other] }], both, 500)).toThrow("different certificates");
    // a certificate being replaced: the app's newer profile is on the new one, which the extension's isn't yet (second Codex review 10)
    const renewed = { ...profile, UUID: "renewed", ExpirationDate: new Date(2000), DeveloperCertificates: [other] };
    expect(distributions([renewed, profile, noticeProfile], both, 500)).toEqual(signing);
    const noticeToo = { ...noticeProfile, UUID: "notice-renewed", ExpirationDate: new Date(2000), DeveloperCertificates: [other] };
    expect(distributions([profile, noticeProfile, renewed, noticeToo], both, 500).map((s) => s.uuid)).toEqual(["renewed", "notice-renewed"]);
    expect(signing.map((s) => productOf("/x/Terno.app", s))).toEqual(["/x/Terno.app", "/x/Terno.app/PlugIns/TernoNotice.appex"]);
    expect(signedProblem(noticeEntitlements, notice)).toBeNull();
    expect(signedProblem(entitlements, notice)).toContain(notice.bundle);
    // the shared group first would put the app's secrets where the extension reads
    for (const groups of [undefined, [...entitlements["keychain-access-groups"]].reverse(), [`${TEAM_ID}.${BUNDLE_ID}`]])
      expect(signedProblem({ ...entitlements, "keychain-access-groups": groups })).toContain("Keychain groups");
    expect(signedProblem({ ...noticeEntitlements, "keychain-access-groups": entitlements["keychain-access-groups"] }, notice)).toContain("Keychain groups");
  });

  it("requests XML even when codesign defaults to human-readable text", () => {
    const read = (cmd: string, args: string[]) => {
      expect(cmd).toBe("codesign");
      expect(args).toEqual(["-d", "--entitlements", "-", "--xml", "Terno.app"]);
      return plist.build(entitlements);
    };
    expect(signedEntitlements("Terno.app", read)).toEqual(entitlements);
    expect(signedProblem(signedEntitlements("Terno.app", () => ""))).toContain("production");
  });

  it("rejects debug signatures and missing or mismatched push entitlements on distribution builds", () => {
    expect(signedProblem(entitlements)).toBeNull();
    for (const invalid of [
      { "aps-environment": undefined }, { "aps-environment": "development" }, { "get-task-allow": true },
      { "application-identifier": TEAM_ID + ".*" }, { "com.apple.developer.team-identifier": "OTHER" },
    ]) expect(signedProblem({ ...entitlements, ...invalid })).toContain("production");
  });

  it("limits manual signing to the Release configurations of the app and its extension and restores the project if archiving fails", () => {
    const dir = mkdtempSync(join(tmpdir(), "terno-signing-"));
    try {
      const filepath = join(dir, "project.pbxproj");
      writeFileSync(filepath, "original");
      const configurations = {
        debug: { isa: "XCBuildConfiguration", name: "Debug", buildSettings: {} },
        release: { isa: "XCBuildConfiguration", name: "Release", buildSettings: { PRODUCT_BUNDLE_IDENTIFIER: BUNDLE_ID } },
        notice: { isa: "XCBuildConfiguration", name: "Release", buildSettings: { PRODUCT_BUNDLE_IDENTIFIER: `"${notice.bundle}"` } },
        other: { isa: "XCBuildConfiguration", name: "Release", buildSettings: {} },
      };
      const project = {
        filepath, writeSync: () => "modified",
        pbxNativeTargetSection: () => ({ a: { name: "Terno", buildConfigurationList: "app" }, a_comment: "Terno", b: { name: '"TernoNotice"', buildConfigurationList: "notice" } }),
        pbxXCConfigurationList: () => ({ app: { buildConfigurations: [{ value: "debug" }, { value: "release" }] }, notice: { buildConfigurations: [{ value: "notice" }] } }),
        pbxXCBuildConfigurationSection: () => configurations,
      };
      expect(() => withDistribution(project, signing, () => {
        expect(readFileSync(filepath, "utf8")).toBe("modified");
        expect(configurations.release.buildSettings).toMatchObject({
          CODE_SIGN_STYLE: "Manual", CODE_SIGN_IDENTITY: hash, DEVELOPMENT_TEAM: TEAM_ID, PROVISIONING_PROFILE_SPECIFIER: profile.UUID,
        });
        expect(configurations.notice.buildSettings).toMatchObject({ CODE_SIGN_IDENTITY: hash, PROVISIONING_PROFILE_SPECIFIER: noticeProfile.UUID });
        expect(configurations.debug.buildSettings).toEqual({});
        expect(configurations.other.buildSettings).toEqual({});
        throw new Error("archive failed");
      })).toThrow("archive failed");
      expect(readFileSync(filepath, "utf8")).toBe("original");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps credentials and provisioning updates out of the archive and local export", () => {
    const archivePath = "/o/Terno.xcarchive";
    const archive = archiveArgs({ workspace: "ios/Terno.xcworkspace", scheme: "Terno", archivePath });
    expect(archive).toEqual(expect.arrayContaining(["generic/platform=iOS", "Release", "archive"]));
    expect(archive.some((a) => a.includes("=") && a !== "generic/platform=iOS" || a.startsWith("-authentication") || a === "-allowProvisioningUpdates")).toBe(false);
    expect(preflight({ ...ok, exportOnly: true, env: {} })).toEqual([]);
    expect(() => testflightCommand(["--export-only=false"], env)).toThrow();
  });

  it("ties credentials to the parsed upload destination and strips them from all child environments", () => {
    const paths = { archivePath: "/o/Terno.xcarchive", exportPath: "/o/export", optionsPath: "/o/E.plist", signing };
    for (const local of [true, false]) {
      const command = testflightCommand(local ? ["--export-only"] : [], { ...env, LANG: "en_US.UTF-8" });
      expect(command.buildEnv).toEqual({ LANG: "en_US.UTF-8" });
      expect(command.exportOnly).toBe(local);
      const { args, options } = command.prepareExport(paths);
      expect(plist.parse(options)).toEqual({
        method: "app-store-connect", destination: local ? "export" : "upload", teamID: TEAM_ID, signingStyle: "manual",
        signingCertificate: hash, provisioningProfiles: { [BUNDLE_ID]: profile.UUID, [notice.bundle]: noticeProfile.UUID }, uploadSymbols: true,
        manageAppVersionAndBuildNumber: false, testFlightInternalTestingOnly: true,
      });
      const expected = ["-exportArchive", "-archivePath", paths.archivePath, "-exportPath", paths.exportPath, "-exportOptionsPlist", paths.optionsPath];
      if (!local) expected.push("-allowProvisioningUpdates", "-authenticationKeyPath", env.APPLE_API_KEY, "-authenticationKeyID", env.APPLE_API_KEY_ID, "-authenticationKeyIssuerID", env.APPLE_API_ISSUER);
      expect(args).toEqual(expected);
    }
  });

  it("checks the archived icon compiled from the Icon Composer file", () => {
    const info = { CFBundleIcons: { CFBundlePrimaryIcon: { CFBundleIconName: "icon" } } };
    expect(iconProblem(info, true)).toBeNull();
    expect(iconProblem(info, false)).toContain("Assets.car");
    expect(iconProblem({ CFBundleIcons: { CFBundlePrimaryIcon: { CFBundleIconName: "AppIcon" } } }, true)).toContain("AppIcon");
    expect(iconProblem({}, true)).toContain("missing");
  });
});
