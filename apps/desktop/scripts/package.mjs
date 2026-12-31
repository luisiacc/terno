// Packages Terno for macOS, Apple silicon and Intel (plan 359): a self-contained
// staging app (bundles only, no node_modules), electron-builder for each
// architecture's .app and update artifacts (zip, blockmap, one latest-mac.yml /
// nightly-mac.yml listing both zips), signed with one stable identity (plan 11
// §8.1), verified, then each one's drag-to-install DMG (plan 226).
//
// TERNO_MAC_ARCH=arm64 (or x64) packages one architecture; a test build packages
// only this Mac's.
//
// Signing: TERNO_SIGN_IDENTITY ("-" = ad-hoc), else a "Developer ID
// Application" identity, else "Apple Development", else ad-hoc. Squirrel
// accepts an update only when the new bundle satisfies the running one's
// designated requirement, which needs the same certificate every time; an
// ad-hoc build can't update itself (it says so in Settings). A Developer ID
// adds the hardened runtime, and notarization when APPLE_* credentials are
// set (APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID, or
// APPLE_API_KEY + APPLE_API_KEY_ID + APPLE_API_ISSUER).
//
// Test builds (TERNO_TEST_BUILD, see build.mjs) get their own bundle id and
// cache names (Squirrel's ShipIt state, electron-updater's cache) so they
// never touch a real Terno's, a generic feed, and no DMG.
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdtempSync, readFileSync, readlinkSync, rmSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, Platform, Arch } from "electron-builder";
import { dmgConfig } from "../src/dmg-layout.ts";
import { dmgProblems, hasCustomIconFlag, withMounted, withRetries } from "../src/dmg-mount.ts";
import { assertFuses } from "./fuses.mjs";
import { armFirst, channelOf, channelZips, MAC_ARCHES, macArch, macPackages } from "./release-assets.mjs";
import { builderIdentity } from "./sign-identity.mjs";
import { assertMacBridge } from "./mcp-bridge.mjs";
import { assertMacContacts, CONTACTS } from "./contacts-helper.mjs";
import { assertMacUsage, macUsage } from "./mac-usage.mjs";
import { assertMacSpeech, SPEECH } from "./speech-helper.mjs";
import { appId, commonConfig, commonResources, macElectronDist, productName, release, root, shipped, stageApp, stageBridges, stageSwiftHelpers, stageUsage, stampMinimumVersion, testBuild, uploadReleaseMaps, version } from "./package-stage.mjs";

/** The identity to sign with: explicit, else the best one in the keychain, else ad-hoc ("-"). */
function pickIdentity() {
  const explicit = process.env.TERNO_SIGN_IDENTITY;
  if (explicit) return explicit;
  let listed = "";
  try {
    listed = execFileSync("security", ["find-identity", "-v", "-p", "codesigning"], { encoding: "utf8", timeout: 15_000 });
  } catch {
    return "-";
  }
  const names = [...listed.matchAll(/^\s*\d+\)\s+[0-9A-F]{40}\s+"([^"]+)"/gm)].map((m) => m[1]);
  return names.find((n) => n.startsWith("Developer ID Application:")) ?? names.find((n) => n.startsWith("Apple Development:")) ?? "-";
}

/**
 * Fails fast instead of hanging: codesign waits forever on a keychain prompt
 * in a non-interactive shell. A throwaway binary is signed under a timeout.
 */
function assertCanSign(identity) {
  if (identity === "-") return;
  const dir = mkdtempSync(join(tmpdir(), "terno-signcheck-"));
  try {
    const probe = join(dir, "probe");
    copyFileSync("/usr/bin/true", probe);
    const r = spawnSync("codesign", ["--force", "--sign", identity, "--timestamp=none", probe], { encoding: "utf8", timeout: 30_000 });
    if (r.error?.code === "ETIMEDOUT" || r.signal) {
      throw new Error(
        `codesign didn't answer within 30 s with "${identity}": the keychain is probably asking for permission. Unlock the login keychain and allow codesign to use the key (or set TERNO_SIGN_IDENTITY=- for an ad-hoc build that can't update itself).`,
      );
    }
    if (r.status !== 0) throw new Error(`codesign can't sign with "${identity}": ${r.stderr.trim()}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Plan 19: the icon macOS shows: Assets.car's "Icon" on macOS 26, the .icns elsewhere. */
function assertIcon(app) {
  const info = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", join(app, "Contents/Info.plist")], { encoding: "utf8" }));
  if (info.CFBundleIconName !== "Icon" || info.CFBundleIconFile !== "icon.icns") throw new Error(`unexpected icon keys: CFBundleIconName=${info.CFBundleIconName} CFBundleIconFile=${info.CFBundleIconFile}`);
  for (const f of ["Assets.car", "icon.icns"]) if (!existsSync(join(app, "Contents/Resources", f))) throw new Error(`${f} missing from the app's Resources`);
}

/** dmgProblems' view of a real mounted volume */
const mountedVolume = {
  isDir: (p) => existsSync(p) && lstatSync(p).isDirectory(),
  link: (p) => (lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink() ? readlinkSync(p) : null),
  exists: (p) => existsSync(p),
  list: (p) => readdirSync(p),
  customIcon: (p) => {
    try {
      return hasCustomIconFlag(execFileSync("xattr", ["-px", "com.apple.FinderInfo", p], { encoding: "utf8" }));
    } catch {
      return false;
    }
  },
};

/** plan 335: the app's default notification style (Info.plist) */
const ALERT_STYLE_KEY = "NSUserNotificationAlertStyle";
const identity = pickIdentity();
const developerId = identity.startsWith("Developer ID Application:");
const notarize = developerId && Boolean((process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD && process.env.APPLE_TEAM_ID) || (process.env.APPLE_API_KEY && process.env.APPLE_API_KEY_ID && process.env.APPLE_API_ISSUER));
assertCanSign(identity);
// plan 126: a release built on GitHub ships only notarized (RELEASING.md lists the secrets)
if (process.env.GITHUB_ACTIONS === "true" && process.env.TERNO_RELEASE === "1" && !testBuild && !notarize) throw new Error(`a release on GitHub must be notarized: ${developerId ? "set APPLE_API_KEY, APPLE_API_KEY_ID and APPLE_API_ISSUER" : "no Developer ID Application identity in the keychain"}`);
console.log(`signing with ${identity === "-" ? "an ad-hoc signature (this build can't update itself)" : identity}${developerId ? `, hardened runtime${notarize ? ", notarized" : ", not notarized (no APPLE_* credentials)"}` : ""}`);

/** the architectures this run packages: TERNO_MAC_ARCH's, a test build this Mac's, else every one Terno ships */
const host = process.arch === "x64" ? "x64" : "arm64";
const wanted = process.env.TERNO_MAC_ARCH ? process.env.TERNO_MAC_ARCH.split(",").map((a) => a.trim()) : testBuild ? [host] : MAC_ARCHES.map((a) => a.arch);
const arches = wanted.map((a) => macArch(a));

await uploadReleaseMaps();
const stage = stageApp();
// plan 293: the agents' command, compiled before electron-builder signs the bundle around it
stageBridges("darwin", wanted);
// plans 328 and 587: the Contacts reader and Apple's speech recognition beside it, and why the app asks for Contacts and
// the microphone, in each language (from the i18n catalog)
stageSwiftHelpers([CONTACTS, SPEECH], wanted);
const usage = await macUsage();
const usageStrings = stageUsage(usage);

await build({
  // the zip target builds the .app too; with a publish config it also writes the channel file (one, listing every
  // architecture's zip), the blockmaps and Resources/app-update.yml (electron-updater needs it, even with a feed set in code)
  targets: Platform.MAC.createTarget(["zip"], ...arches.map((a) => Arch[a.arch])),
  projectDir: stage,
  publish: "never",
  config: {
    ...commonConfig("darwin"),
    electronDist: macElectronDist,
    directories: { output: release, buildResources: join(root, "resources") },
    extraResources: [
      ...commonResources,
      // plan 19: the macOS 26 (Liquid Glass) icon, compiled by `pnpm brand` from resources/icon.icon
      { from: join(root, "resources/Assets.car"), to: "Assets.car" },
      ...usageStrings,
    ],
    artifactName: "${productName}-${version}-${arch}-mac.${ext}",
    mac: {
      category: "public.app-category.productivity",
      // the grid-drawn .icns (Finder before the catalog loads, the DMG, older systems);
      // CFBundleIconName points macOS at Assets.car's "Icon", the name actool gave it
      icon: join(root, "resources/icon.icns"),
      // plans 328 and 587: why Terno asks for Contacts and the microphone (the prompts' text; each language's .lproj holds it too). Plan 335: notifications are
      // Alerts by default (Electron documents a button only for that style: a code's Copy); System Settings can change it
      extendInfo: { CFBundleIconName: "Icon", ...usage.en, [ALERT_STYLE_KEY]: "alert" },
      identity: builderIdentity(identity),
      hardenedRuntime: developerId,
      entitlements: developerId ? join(root, "resources/entitlements.mac.plist") : undefined,
      entitlementsInherit: developerId ? join(root, "resources/entitlements.mac.plist") : undefined,
      gatekeeperAssess: false,
      notarize,
      darkModeSupport: true,
    },
  },
});

/** plans 328 and 587: the Contacts reader and the speech helper too, and the reasons and entitlements the prompts need */
function assertHelpers(app, arch) {
  assertMacContacts(app, { signed: identity !== "-", hardened: developerId, arch });
  assertMacSpeech(app, { signed: identity !== "-", hardened: developerId, arch });
  assertMacUsage(app, { hardened: developerId, usage });
}

/** Every check one architecture's app must pass, read back from what was built */
function assertApp(app, arch) {
  execFileSync("codesign", ["--verify", "--deep", "--strict", "--verbose=2", app], { stdio: "inherit" });
  if (identity !== "-") {
    // the designated requirement Squirrel compares updates against: the identifier and the certificate, never a cdhash
    const requirement = execFileSync("codesign", ["-d", "-r-", app], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    if (!requirement.includes(`identifier "${appId}"`) || !/certificate leaf|anchor apple generic/.test(requirement)) throw new Error(`unexpected designated requirement:\n${requirement}`);
  }
  // plan 359: thin, of its own architecture (an Intel copy with arm64 code, or a universal one, is a packaging slip)
  const lipo = execFileSync("lipo", ["-archs", join(app, "Contents/MacOS", productName)]).toString().trim();
  if (lipo !== macArch(arch).lipo) throw new Error(`${app}: architecture ${lipo}, not ${macArch(arch).lipo}`);
  if (!existsSync(join(app, "Contents/Resources/app-update.yml"))) throw new Error("app-update.yml missing: electron-updater can't run without it");
  assertIcon(app);
  // plan 283: what electron-builder flipped, read back from the signed binary
  assertFuses(app, { platform: "darwin", shipped });
  // plan 293: the agents' bridge, signed as the app is
  assertMacBridge(app, { signed: identity !== "-", hardened: developerId, arch });
  assertHelpers(app, arch);
  // plan 335: Alerts by default, read back from the built app (without it a code's notification has no Copy)
  const alertStyle = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", join(app, "Contents/Info.plist")], { encoding: "utf8" }))[ALERT_STYLE_KEY];
  if (alertStyle !== "alert") throw new Error(`Info.plist's ${ALERT_STYLE_KEY} is ${JSON.stringify(alertStyle)}, not "alert"`);
}

const apps = arches.map((a) => ({ arch: a.arch, app: join(release, a.dir, `${productName}.app`) }));
for (const { arch, app } of apps) {
  if (!existsSync(app)) throw new Error(`the ${arch} app wasn't packaged at ${app}`);
  assertApp(app, arch);
}

// plan 257: exactly the version's channel (a nightly once wrote latest-mac.yml, which no Nightly copy reads)
const channelFile = `${channelOf(version)}-mac.yml`;
const channelFiles = readdirSync(release).filter((f) => /^[a-z]+-mac\.yml$/.test(f));
if (channelFiles.length !== 1 || channelFiles[0] !== channelFile) throw new Error(`expected only ${channelFile}, the packager wrote ${channelFiles.join(", ") || "no channel file"}`);

// plan 359: the Apple silicon zip first (what copies from before read the update's size from), `path` naming it
writeFileSync(join(release, channelFile), armFirst(readFileSync(join(release, channelFile), "utf8")));
stampMinimumVersion(channelFile);

// plan 359: the channel file lists exactly the zips this run built, one per architecture (the updater picks by name)
const listed = channelZips(readFileSync(join(release, channelFile), "utf8")).map((f) => f.url).sort();
const zips = wanted.map((a) => macPackages(version, a)[0]).sort();
if (listed.join() !== zips.join()) throw new Error(`${channelFile} lists ${listed.join(", ") || "no zip"}, not ${zips.join(", ")}`);

// a test build makes one only when asked (TERNO_PACKAGE_DMG=1, plan 226's real run of the move)
if (process.env.TERNO_PACKAGE_DMG === "1" || (!testBuild && process.env.TERNO_PACKAGE_DMG !== "0")) {
  const channel = readFileSync(join(release, channelFile));
  for (const { arch, app } of apps) {
    // plan 226: the drag-to-install window, made from the finished app (prepackaged: nothing is packed or signed again),
    // so a busy hdiutil on a hosted runner costs one DMG retry, never another notarization
    const dmg = join(release, macPackages(version, arch)[2]);
    await withRetries(
      () =>
        build({
          targets: Platform.MAC.createTarget(["dmg"], Arch[arch]),
          projectDir: stage,
          prepackaged: app,
          publish: "never",
          config: { ...commonConfig("darwin"), electronDist: macElectronDist, directories: { output: release, buildResources: join(root, "resources") }, dmg: dmgConfig(join(root, "resources")) },
        }),
      { tries: 3, waitMs: 5_000, label: `the ${arch} DMG`, cleanup: () => rmSync(dmg, { force: true }) },
    );
    if (!existsSync(dmg)) throw new Error(`the ${arch} DMG isn't at ${dmg}`);
    if (!readFileSync(join(release, channelFile)).equals(channel)) throw new Error(`the DMG step changed ${channelFile}: the update contract is the zip's alone`);
    if (existsSync(`${dmg}.blockmap`)) throw new Error("the DMG step wrote a blockmap: the DMG is a download, never an update");
    withMounted(dmg, true, (volume) => {
      const problems = dmgProblems(volume, productName, mountedVolume);
      if (problems.length) throw new Error(`the DMG isn't a drag-to-install window: ${problems.join("; ")}`);
      // plan 283: the copy people download, fused as the app is; plan 293: its bridge signed as the app is; plan 359: its own architecture
      const inside = join(volume, `${productName}.app`);
      const lipo = execFileSync("lipo", ["-archs", join(inside, "Contents/MacOS", productName)]).toString().trim();
      if (lipo !== macArch(arch).lipo) throw new Error(`${dmg} holds a ${lipo} app, not ${macArch(arch).lipo}`);
      assertFuses(inside, { platform: "darwin", shipped });
      assertMacBridge(inside, { signed: identity !== "-", hardened: developerId, arch });
      assertHelpers(inside, arch);
    });
    console.log(`\n✓ ${dmg}`);
  }
}
for (const { app } of apps) console.log(`✓ ${app}`);
console.log(`✓ ${join(release, channelFile)}`);
