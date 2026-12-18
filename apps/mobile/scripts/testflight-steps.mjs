// Plans 373 and 492. A local export needs no App Store Connect credentials.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, relative } from "node:path";
import { parseArgs } from "node:util";
import plugins from "expo/config-plugins";
import plist from "plist";

export const TEAM_ID = "49B5PS2NA3"; // Luisiacc LLC; app.json's ios.appleTeamId puts it on the app target only
export const KEY_VARS = ["APPLE_API_KEY", "APPLE_API_KEY_ID", "APPLE_API_ISSUER"];
/** Expo 58's precompiled modules are built by Xcode 26.4's Swift; an older Xcode's ExpoModulesJSI beside them can crash on a device */
export const MIN_XCODE = [26, 4];

/** CFBundleVersion for an upload made at `date`: the UTC minute as YYYYMMDDHHmm, so each upload is higher than the last. */
export function buildNumber(date) {
  const p = (n) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())}${p(date.getUTCHours())}${p(date.getUTCMinutes())}`;
}

/**
 * What stops an upload before it starts, in plain words, or [] when nothing does. `exists(path)`, `dirty`, `xcode`
 * (`xcodebuild -version`'s first line) and `checkout` (the repository's root) are the caller's, so this stays pure.
 * Names a variable, never its value: APPLE_API_KEY may hold the key itself by mistake.
 */
export function preflight({ env, exists, dirty, xcode, checkout, exportOnly }) {
  const problems = [];
  const missing = KEY_VARS.filter((name) => !env[name]);
  const key = env.APPLE_API_KEY;
  if (!exportOnly && missing.length) problems.push(`Set ${missing.join(", ")}: an App Store Connect team API key with the Admin role (plan 373).`);
  else if (key && !isAbsolute(key)) problems.push("APPLE_API_KEY must be the absolute path of the key's .p8 file, not the key itself or a relative path.");
  else if (key && isInside(checkout, key)) problems.push("Keep the .p8 key outside the checkout. Prebuild replaces apps/mobile/ios and would delete a key stored there.");
  else if (!exportOnly && !exists(key)) problems.push("There's no file at APPLE_API_KEY's path. Check the path of the key's .p8 file.");
  if (dirty) problems.push("The working tree has uncommitted changes. Commit them first, so the build matches a commit.");
  const [major = 0, minor = 0] = (/(\d+)\.(\d+)/.exec(xcode) ?? []).slice(1).map(Number);
  if (major < MIN_XCODE[0] || (major === MIN_XCODE[0] && minor < MIN_XCODE[1]))
    problems.push(`${xcode || "Xcode"} is older than ${MIN_XCODE.join(".")}. Expo 58's precompiled modules come from Xcode ${MIN_XCODE.join(".")}, and mixing them with an older build can crash the app on a phone. Update Xcode, then run this again.`);
  return problems;
}

const isInside = (dir, path) => {
  const rel = relative(dir, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

/** App Store distribution can sign this archive without a development device. */
export const BUNDLE_ID = "dev.terno.mobile";
export const PROFILE = "Terno App Store Push";

export function distribution(profiles, identities, now) {
  const hashes = new Set([...identities.matchAll(/^\s*\d+\) ([0-9A-F]{40}) "Apple Distribution: /gm)].map((m) => m[1]));
  for (const p of profiles.toSorted((a, b) => b.ExpirationDate - a.ExpirationDate)) {
    if (p.Name !== PROFILE || !(p.ExpirationDate > now) || !p.Platform?.includes("iOS") ||
        !p.TeamIdentifier?.includes(TEAM_ID) || p.ProvisionedDevices || p.ProvisionsAllDevices ||
        p.Entitlements?.["beta-reports-active"] !== true || signedProblem(p.Entitlements)) continue;
    for (const der of p.DeveloperCertificates) {
      // Match the local identity to the exact certificate Apple included with this app's profile.
      const hash = createHash("sha1").update(der).digest("hex").toUpperCase();
      if (hashes.has(hash)) return { uuid: p.UUID, hash };
    }
  }
  throw new Error(`Install the “${PROFILE}” App Store profile with push enabled for ${BUNDLE_ID} and its Apple Distribution identity (plan 492).`);
}

// Modern codesign displays a human-readable summary unless asked for a plist.
export function signedEntitlements(built, read) {
  const xml = read("codesign", ["-d", "--entitlements", "-", "--xml", built]);
  return xml ? plist.parse(xml) : null;
}

export function signedProblem(entitlements) {
  if (entitlements?.["aps-environment"] !== "production" || entitlements["application-identifier"] !== TEAM_ID + "." + BUNDLE_ID ||
      entitlements["com.apple.developer.team-identifier"] !== TEAM_ID || entitlements["get-task-allow"] !== false)
    return `Expected a distribution signature for ${BUNDLE_ID} with production aps-environment. Check the App Store profile.`;
  return null;
}

/** Global build settings would apply to every Pods target too. Restore the generated project even on failure. */
export function withDistribution(project, signing, archive) {
  const xcode = plugins.IOSConfig.XcodeUtils;
  const { target } = xcode.getApplicationNativeTarget({ project, projectName: "Terno" });
  const [, release] = xcode.getBuildConfigurationForListIdAndName(project, { configurationListId: target.buildConfigurationList, buildConfiguration: "Release" });
  if (release.buildSettings.PRODUCT_BUNDLE_IDENTIFIER !== BUNDLE_ID) throw new Error("Unexpected Terno bundle identifier.");
  Object.assign(release.buildSettings, {
    CODE_SIGN_STYLE: "Manual", CODE_SIGN_IDENTITY: signing.hash, DEVELOPMENT_TEAM: TEAM_ID, PROVISIONING_PROFILE_SPECIFIER: signing.uuid,
  });
  const original = readFileSync(project.filepath);
  try {
    writeFileSync(project.filepath, project.writeSync());
    archive();
  } finally {
    writeFileSync(project.filepath, original);
  }
}

export function archiveArgs({ workspace, scheme, archivePath }) {
  return ["-workspace", workspace, "-scheme", scheme, "-configuration", "Release", "-destination", "generic/platform=iOS", "-archivePath", archivePath, "archive"];
}

/** Derive the destination and the only command that needs API credentials from the same CLI option. */
export function testflightCommand(argv, env) {
  const { values } = parseArgs({ args: argv, options: { "export-only": { type: "boolean", default: false } } });
  const exportOnly = values["export-only"];
  const buildEnv = { ...env };
  for (const key of KEY_VARS) delete buildEnv[key];
  function prepareExport({ archivePath, exportPath, optionsPath, signing }) {
    const args = ["-exportArchive", "-archivePath", archivePath, "-exportPath", exportPath, "-exportOptionsPlist", optionsPath];
    if (!exportOnly) args.push("-allowProvisioningUpdates", "-authenticationKeyPath", env.APPLE_API_KEY, "-authenticationKeyID", env.APPLE_API_KEY_ID, "-authenticationKeyIssuerID", env.APPLE_API_ISSUER);
    const options = plist.build({
      method: "app-store-connect",
      destination: exportOnly ? "export" : "upload",
      teamID: TEAM_ID,
      signingStyle: "manual",
      signingCertificate: signing.hash,
      provisioningProfiles: { [BUNDLE_ID]: signing.uuid },
      uploadSymbols: true,
      manageAppVersionAndBuildNumber: false,
      testFlightInternalTestingOnly: true,
    });
    return { args, options };
  }
  return { exportOnly, buildEnv, prepareExport };
}

/** The archived app's icon, checked before upload: the Icon Composer file compiled into Assets.car as "icon". */
export function iconProblem(info, hasAssetsCar) {
  const name = info?.CFBundleIcons?.CFBundlePrimaryIcon?.CFBundleIconName;
  if (name !== "icon") return `The archived app's icon is ${name ? `"${name}"` : "missing"}, not the shared Icon Composer icon ("icon").`;
  if (!hasAssetsCar) return "The archived app has no Assets.car: the icon wasn't compiled.";
  return null;
}
