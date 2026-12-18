// Plan 373: build the iPhone app on this Mac and upload it to TestFlight. `pnpm --filter @terno/mobile testflight`.
// Needs an App Store Connect team API key with the Admin role in APPLE_API_KEY (the .p8 file's path), APPLE_API_KEY_ID
// and APPLE_API_ISSUER; only xcodebuild reads the key file. Only Apple receives the build.
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { archiveArgs, buildNumber, certificatesByHash, entitlementsProblem, exportArgs, exportOptions, iconProblem, preflight, signingIdentities, TEAM_ID, teamOf } from "./testflight-steps.mjs";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { cwd: app, stdio: "inherit", ...opts });
const read = (cmd, args) => execFileSync(cmd, args, { cwd: app, encoding: "utf8" }).trim();
const plist = (path) => JSON.parse(read("plutil", ["-convert", "json", "-o", "-", path]));

/** The keychain's signing identity for our team, if any: an Apple Development certificate may belong to another team. */
function teamIdentity() {
  const pems = certificatesByHash(read("security", ["find-certificate", "-a", "-Z", "-p"]));
  return signingIdentities(read("security", ["find-identity", "-v", "-p", "codesigning"])).find(({ hash }) => {
    const pem = pems.get(hash);
    return pem && teamOf(execFileSync("openssl", ["x509", "-noout", "-subject", "-nameopt", "RFC2253"], { input: pem, encoding: "utf8" })) === TEAM_ID;
  });
}

/**
 * codesign waits forever on a keychain prompt in a non-interactive shell: sign a throwaway binary under a timeout
 * first. The export signs in Apple's cloud, but a local identity of our team, if one exists, may be used instead.
 */
function assertCanSign() {
  const identity = teamIdentity();
  if (!identity) return; // none for our team yet: Xcode makes one with the key
  const dir = mkdtempSync(join(tmpdir(), "terno-signcheck-"));
  try {
    const probe = join(dir, "probe");
    copyFileSync("/usr/bin/true", probe);
    // by fingerprint: two certificates can share a name
    const r = spawnSync("codesign", ["--force", "--sign", identity.hash, "--timestamp=none", probe], { encoding: "utf8", timeout: 30_000 });
    if (r.error?.code === "ETIMEDOUT" || r.signal) throw new Error(`codesign didn't answer within 30 s: unlock the login keychain and allow codesign to use "${identity.name}".`);
    if (r.status !== 0) throw new Error(`codesign can't sign with "${identity.name}": ${r.stderr.trim()}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const problems = preflight({
  env: process.env,
  exists: existsSync,
  dirty: read("git", ["status", "--porcelain"]) !== "",
  xcode: read("xcodebuild", ["-version"]).split("\n")[0] ?? "",
  checkout: read("git", ["rev-parse", "--show-toplevel"]),
});
if (problems.length) {
  for (const p of problems) console.error(`✗ ${p}`);
  process.exit(1);
}
assertCanSign();

// CocoaPods fails outright without a UTF-8 locale, which a non-interactive shell may not have
run("npx", ["expo", "prebuild", "--platform", "ios", "--clean"], { env: { ...process.env, CI: "1", LANG: "en_US.UTF-8", LC_ALL: "en_US.UTF-8" } });
if (!existsSync(join(app, "ios/Terno.xcworkspace"))) throw new Error("prebuild made no Terno.xcworkspace: CocoaPods didn't run. Run `pod install` in apps/mobile/ios and look at its error.");
const entitlements = entitlementsProblem(plist("ios/Terno/Terno.entitlements"));
if (entitlements) throw new Error(entitlements);

// prebuild writes app.json's buildNumber into Info.plist as a literal, so the upload's number goes there
const build = buildNumber(new Date());
run("/usr/libexec/PlistBuddy", ["-c", `Set :CFBundleVersion ${build}`, "ios/Terno/Info.plist"]);
const version = read("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleShortVersionString", "ios/Terno/Info.plist"]);

// the archive and the export's logs live outside the checkout; kept on failure for Packaging.log, removed on success
const out = mkdtempSync(join(tmpdir(), "terno-testflight-"));
const archivePath = join(out, "Terno.xcarchive");
const optionsPath = join(out, "ExportOptions.plist");
writeFileSync(optionsPath, exportOptions());
try {
  const env = process.env;
  run("xcodebuild", archiveArgs({ workspace: "ios/Terno.xcworkspace", scheme: "Terno", archivePath, env }));
  const built = join(archivePath, "Products/Applications/Terno.app");
  const signed = execFileSync("codesign", ["-d", "--entitlements", ":-", built], { encoding: "utf8" });
  const problem = entitlementsProblem(JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", "-"], { input: signed, encoding: "utf8" })));
  if (problem) throw new Error(problem);
  const icon = iconProblem(plist(join(built, "Info.plist")), existsSync(join(built, "Assets.car")));
  if (icon) throw new Error(icon);
  run("xcodebuild", exportArgs({ archivePath, exportPath: join(out, "export"), optionsPath, env }));
} catch (e) {
  console.error(`\n✗ ${e instanceof Error ? e.message : e}\n  The archive and logs are in ${out}`);
  process.exit(1);
}
rmSync(out, { recursive: true, force: true });
console.log(`\n✓ Uploaded Terno ${version} (${build}). It shows in App Store Connect → Terno → TestFlight once Apple has processed it (10–30 minutes).`);
