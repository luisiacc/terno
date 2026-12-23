// Plans 373 and 492. Run testflight --export-only to sign and inspect locally, without uploading.
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import plugins from "expo/config-plugins";
import plist from "plist";
import { archiveArgs, buildNumber, distributions, testflightCommand, iconProblem, preflight, productOf, signedEntitlements, signedProblem, withDistribution } from "./testflight-steps.mjs";

const { exportOnly, buildEnv, prepareExport } = testflightCommand(process.argv.slice(2), process.env);
const app = join(dirname(fileURLToPath(import.meta.url)), "..");
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { cwd: app, env: buildEnv, stdio: "inherit", ...opts });
const read = (cmd, args) => execFileSync(cmd, args, { cwd: app, env: buildEnv, encoding: "utf8" }).trim();
const info = (path) => JSON.parse(read("plutil", ["-convert", "json", "-o", "-", path]));
const profile = (path) => plist.parse(read("security", ["cms", "-D", "-i", path]));

function installedSigning() {
  const dir = join(homedir(), "Library/Developer/Xcode/UserData/Provisioning Profiles");
  const profiles = [];
  for (const file of existsSync(dir) ? readdirSync(dir) : []) {
    if (!file.endsWith(".mobileprovision")) continue;
    try { profiles.push(profile(join(dir, file))); } catch { /* Ignore unreadable profiles for other apps. */ }
  }
  return distributions(profiles, read("security", ["find-identity", "-v", "-p", "codesigning"]), Date.now());
}

// A locked keychain can otherwise hang the entire archive.
function assertCanSign([{ hash }]) {
  const dir = mkdtempSync(join(tmpdir(), "terno-signcheck-"));
  try {
    const probe = join(dir, "probe");
    copyFileSync("/usr/bin/true", probe);
    const r = spawnSync("codesign", ["--force", "--sign", hash, "--timestamp=none", probe], { env: buildEnv, encoding: "utf8", timeout: 30_000 });
    if (r.error?.code === "ETIMEDOUT" || r.signal) throw new Error("Unlock the login keychain and allow codesign to use the Apple Distribution identity.");
    if (r.status !== 0) throw new Error(`Can't sign with the Apple Distribution identity. ${r.stderr.trim()}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function checkSignature(app, signing) {
  for (const target of signing) {
    const built = productOf(app, target);
    run("codesign", ["--verify", "--strict", built]);
    const problem = signedProblem(signedEntitlements(built, read), target);
    if (problem) throw new Error(problem);
    if (profile(join(built, "embedded.mobileprovision")).UUID !== target.uuid)
      throw new Error(`${target.target} was signed with a different provisioning profile.`);
    if (info(join(built, "Info.plist")).CFBundleVersion !== build) throw new Error(`${target.target} doesn't have the upload's build number.`);
  }
}

const problems = preflight({
  env: process.env,
  exportOnly,
  exists: existsSync,
  dirty: read("git", ["status", "--porcelain"]) !== "",
  xcode: read("xcodebuild", ["-version"]).split("\n")[0] ?? "",
  checkout: read("git", ["rev-parse", "--show-toplevel"]),
});
if (problems.length) {
  for (const p of problems) console.error(`✗ ${p}`);
  process.exit(1);
}
const signing = installedSigning();
assertCanSign(signing);

// CocoaPods fails outright without a UTF-8 locale, which a non-interactive shell may not have
run("npx", ["expo", "prebuild", "--platform", "ios", "--clean"], { env: { ...buildEnv, CI: "1", LANG: "en_US.UTF-8", LC_ALL: "en_US.UTF-8" } });
if (!existsSync(join(app, "ios/Terno.xcworkspace"))) throw new Error("prebuild made no Terno.xcworkspace: CocoaPods didn't run. Run `pod install` in apps/mobile/ios and look at its error.");
if (info("ios/Terno/Terno.entitlements")["aps-environment"] !== "development")
  throw new Error("Expected the generated app to declare the development push entitlement.");

// prebuild writes app.json's buildNumber into Info.plist as a literal, so the upload's number goes there
const build = buildNumber(new Date());
for (const plist of ["ios/Terno/Info.plist", "ios/TernoNotice/TernoNotice-Info.plist"]) run("/usr/libexec/PlistBuddy", ["-c", `Set :CFBundleVersion ${build}`, plist]);
const version = read("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleShortVersionString", "ios/Terno/Info.plist"]);

const out = mkdtempSync(join(tmpdir(), "terno-testflight-"));
const archivePath = join(out, "Terno.xcarchive");
const exportPath = join(out, "export");
const optionsPath = join(out, "ExportOptions.plist");
const { args, options } = prepareExport({ archivePath, exportPath, optionsPath, signing });
writeFileSync(optionsPath, options);
try {
  withDistribution(plugins.IOSConfig.XcodeUtils.getPbxproj(app), signing, () => {
    run("xcodebuild", archiveArgs({ workspace: "ios/Terno.xcworkspace", scheme: "Terno", archivePath }));
  });
  const built = join(archivePath, "Products/Applications/Terno.app");
  checkSignature(built, signing);
  const icon = iconProblem(info(join(built, "Info.plist")), existsSync(join(built, "Assets.car")));
  if (icon) throw new Error(icon);
  run("xcodebuild", args);
  if (exportOnly) {
    const unpacked = join(out, "inspect");
    run("ditto", ["-x", "-k", join(exportPath, "Terno.ipa"), unpacked]);
    checkSignature(join(unpacked, "Payload/Terno.app"), signing);
    rmSync(unpacked, { recursive: true, force: true });
  }
} catch (e) {
  console.error(`\n✗ ${e instanceof Error ? e.message : e}\n  The archive and logs are in ${out}`);
  process.exit(1);
}
if (exportOnly) {
  console.log(`Verified Terno ${version} (${build}) with production push. Local export at ${exportPath}`);
} else {
  rmSync(out, { recursive: true, force: true });
  console.log(`Uploaded Terno ${version} (${build}). It shows in App Store Connect → Terno → TestFlight once Apple has processed it (10–30 minutes).`);
}
