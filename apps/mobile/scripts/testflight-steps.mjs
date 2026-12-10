// Plan 373: the pure parts of the TestFlight upload, apart from the commands that run them (testflight.mjs), so a
// unit test covers them. Nothing here reads the API key's contents: only whether its file exists.
import { resolve } from "node:path";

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
 * What stops an upload before it starts, in plain words, or [] when nothing does. `exists(path)`, `dirty` and `xcode`
 * (`xcodebuild -version`'s first line) are the caller's, so this stays pure. Names a variable or a path, never a key.
 */
export function preflight({ env, exists, dirty, xcode }) {
  const problems = [];
  const missing = KEY_VARS.filter((name) => !env[name]);
  if (missing.length) problems.push(`Set ${missing.join(", ")}: an App Store Connect team API key with the Admin role (plan 373).`);
  else if (!exists(env.APPLE_API_KEY)) problems.push(`APPLE_API_KEY points at a file that doesn't exist: ${env.APPLE_API_KEY}`);
  if (dirty) problems.push("The working tree has uncommitted changes. Commit them first, so the build matches a commit.");
  const [major = 0, minor = 0] = (/(\d+)\.(\d+)/.exec(xcode) ?? []).slice(1).map(Number);
  if (major < MIN_XCODE[0] || (major === MIN_XCODE[0] && minor < MIN_XCODE[1]))
    problems.push(`${xcode || "Xcode"} is older than ${MIN_XCODE.join(".")}. Expo 58's precompiled modules come from Xcode ${MIN_XCODE.join(".")}, and mixing them with an older build can crash the app on a phone. Update Xcode, then run this again.`);
  return problems;
}

/** The key flags every signing xcodebuild call takes; xcodebuild wants the key's path absolute. */
export function authArgs(env) {
  return ["-allowProvisioningUpdates", "-authenticationKeyPath", resolve(env.APPLE_API_KEY), "-authenticationKeyID", env.APPLE_API_KEY_ID, "-authenticationKeyIssuerID", env.APPLE_API_ISSUER];
}

/** The archive signs for development (automatic signing on the app target, team from app.json); the export re-signs for the store. */
export function archiveArgs({ workspace, scheme, archivePath, env }) {
  return ["-workspace", workspace, "-scheme", scheme, "-configuration", "Release", "-destination", "generic/platform=iOS", "-archivePath", archivePath, ...authArgs(env), "archive"];
}

/** The export makes the cloud-managed distribution certificate and the App Store profile, signs, and uploads. */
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

/** The archived app's icon, checked before upload: the Icon Composer file compiled into Assets.car as "icon". */
export function iconProblem(info, hasAssetsCar) {
  const name = info?.CFBundleIcons?.CFBundlePrimaryIcon?.CFBundleIconName;
  if (name !== "icon") return `The archived app's icon is ${name ? `"${name}"` : "missing"}, not the shared Icon Composer icon ("icon").`;
  if (!hasAssetsCar) return "The archived app has no Assets.car: the icon wasn't compiled.";
  return null;
}
