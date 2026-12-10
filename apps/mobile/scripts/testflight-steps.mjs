// Plan 373: the pure parts of the TestFlight upload, apart from the commands that run them (testflight.mjs), so a
// unit test covers them. Nothing here reads the API key's contents: only whether its file exists.
import { isAbsolute, relative } from "node:path";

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
export function preflight({ env, exists, dirty, xcode, checkout }) {
  const problems = [];
  const missing = KEY_VARS.filter((name) => !env[name]);
  const key = env.APPLE_API_KEY;
  if (missing.length) problems.push(`Set ${missing.join(", ")}: an App Store Connect team API key with the Admin role (plan 373).`);
  else if (!isAbsolute(key)) problems.push("APPLE_API_KEY must be the absolute path of the key's .p8 file, not the key itself or a relative path.");
  else if (isInside(checkout, key)) problems.push("Keep the .p8 key outside the checkout: the build deletes and remakes apps/mobile/ios, and a key in the repository could be committed.");
  else if (!exists(key)) problems.push("There's no file at APPLE_API_KEY's path. Check the path of the key's .p8 file.");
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

/** The key flags every signing xcodebuild call takes; preflight has made sure the key's path is absolute. */
export function authArgs(env) {
  return ["-allowProvisioningUpdates", "-authenticationKeyPath", env.APPLE_API_KEY, "-authenticationKeyID", env.APPLE_API_KEY_ID, "-authenticationKeyIssuerID", env.APPLE_API_ISSUER];
}

/**
 * The archive is unsigned. With automatic signing Xcode always archives for development, and a development profile
 * needs a registered device, which the team doesn't have (testers install through TestFlight). The export signs for
 * the store with Apple's cloud-managed certificate. CODE_SIGNING_ALLOWED=NO on the command line reaches the Pods
 * too, which is harmless: they're static libraries and resource bundles that aren't signed anyway.
 */
export function archiveArgs({ workspace, scheme, archivePath }) {
  return ["-workspace", workspace, "-scheme", scheme, "-configuration", "Release", "-destination", "generic/platform=iOS", "-archivePath", archivePath, "CODE_SIGNING_ALLOWED=NO", "archive"];
}

/** The export makes the cloud-managed distribution certificate and the App Store profile, signs, and uploads. It
 * registers no App ID from an unsigned archive: `dev.terno.mobile` is registered in the developer portal. */
export function exportArgs({ archivePath, exportPath, optionsPath, env }) {
  return ["-exportArchive", "-archivePath", archivePath, "-exportPath", exportPath, "-exportOptionsPlist", optionsPath, ...authArgs(env)];
}

/**
 * ExportOptions.plist: sign for the App Store and upload straight to App Store Connect. Our build number stays (Xcode
 * would otherwise replace it with its own); internal testing only while the app runs on a stand-in mailbox.
 */
export function exportOptions() {
  const entries = {
    method: "app-store-connect",
    destination: "upload",
    teamID: TEAM_ID,
    signingStyle: "automatic",
    uploadSymbols: true,
    manageAppVersionAndBuildNumber: false,
    testFlightInternalTestingOnly: true,
  };
  const body = Object.entries(entries)
    .map(([k, v]) => `\t<key>${k}</key>\n\t${typeof v === "boolean" ? `<${v}/>` : `<string>${v}</string>`}`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n${body}\n</dict>\n</plist>\n`;
}

/** `security find-identity -v -p codesigning`'s Apple Development and Distribution identities, by certificate SHA-1. */
export function signingIdentities(text) {
  return [...text.matchAll(/^\s*\d+\) ([0-9A-F]{40}) "(Apple (?:Development|Distribution): [^"]+)"/gm)].map(([, hash, name]) => ({ hash, name }));
}

/** `security find-certificate -a -Z -p`'s certificates as PEM, by SHA-1. */
export function certificatesByHash(text) {
  const pems = new Map();
  for (const [, hash, pem] of text.matchAll(/^SHA-1 hash: ([0-9A-F]{40})\n(?:.*\n)*?(-----BEGIN CERTIFICATE-----\n[\s\S]*?-----END CERTIFICATE-----)/gm)) pems.set(hash, pem);
  return pems;
}

/** The team a signing certificate belongs to: its subject's OU (`openssl x509 -subject -nameopt RFC2253`). */
export function teamOf(subject) {
  return /(?:^|[=,])OU=([A-Z0-9]{10})(?=,|$)/m.exec(subject)?.[1] ?? null;
}

/**
 * An unsigned archive carries no entitlements: the export takes them from the archived binary's signature only. Fine
 * while the app has none; the day it has some (keychain groups, push, associated domains), the upload must stop
 * rather than ship a build without them. `entitlements` is the generated Terno.entitlements as JSON.
 */
export function entitlementsProblem(entitlements) {
  const keys = Object.keys(entitlements ?? {});
  if (!keys.length) return null;
  return `The app now has entitlements (${keys.join(", ")}), and this script's unsigned archive would drop them. Register an iPhone on the team and sign the archive automatically again (plan 373).`;
}

/** The archived app's icon, checked before upload: the Icon Composer file compiled into Assets.car as "icon". */
export function iconProblem(info, hasAssetsCar) {
  const name = info?.CFBundleIcons?.CFBundlePrimaryIcon?.CFBundleIconName;
  if (name !== "icon") return `The archived app's icon is ${name ? `"${name}"` : "missing"}, not the shared Icon Composer icon ("icon").`;
  if (!hasAssetsCar) return "The archived app has no Assets.car: the icon wasn't compiled.";
  return null;
}
