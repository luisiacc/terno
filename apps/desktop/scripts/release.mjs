// `pnpm release`: starts the release on GitHub (plans 126 and 189, .github/workflows/release.yml, set up per
// RELEASING.md), which runs this same script there, one phase per job:
//
//   build-mac     the signed, notarized apps (Apple silicon and Intel) and their update files (macOS runner)
//   build-linux   the deb and rpm packages, x64 and arm64 (Linux runner)
//   build-win     the signed NSIS installers, x64 and arm64 (Windows runner; plan 365, only when the repository's
//                 TERNO_RELEASE_WINDOWS variable is 1)
//   draft         every platform's files in one DRAFT release (the only phase that writes to GitHub)
//   build-store   the Microsoft Store's unsigned MSIX packages, x64 and arm64, of a published stable release (Windows
//                 runner; plan 368, store.yml, started by `pnpm release:store v<x.y.z>`)
//
// `pnpm release --local` builds macOS on this Mac and drafts it (macOS only). A stable release reaches users only
// when the maintainer reviews the draft and publishes it: each Mac architecture's zip, blockmap and DMG, the channel
// file (latest-mac.yml, or nightly-mac.yml for an x.y.z-nightly.n version), and the Linux packages. A nightly (plan 257) is started
// only by .github/workflows/nightly.yml and publishes itself as a prerelease that is never "Latest".
// Never run by tests.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assertFuses } from "./fuses.mjs";
import { assertLinuxBridge, assertMacBridge, assertWinExecutable } from "./mcp-bridge.mjs";
import { assertNightlyVersion, deleteFailedDraft, dispatch, isMainTip, KEEP_NIGHTLIES, publishNightly, pruneNightlies, STEP_ENV, storeTreeProblems, tagExists } from "./release-ci.mjs";
import { storePackageName } from "./store-manifest.mjs";
import { channelOf, channelZips, LINUX_ARCHES, linuxPackages, MAC_ARCHES, macPackages, releaseAssets, releasePlatforms, WIN_ARCHES, winChannelFile, winPackages } from "./release-assets.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const repo = join(root, "..", "..");
const REPO = "luisiacc/terno";

const fail = (message) => {
  console.error(`✗ ${message}`);
  process.exit(1);
};

if (process.env.TERNO_TEST_BUILD) fail("TERNO_TEST_BUILD is set: a release is never a test build");
const version = process.env.TERNO_VERSION || JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
const prerelease = /-/.test(version);
const channel = channelOf(version);
if (prerelease && channel !== "nightly") fail(`${version}: only stable (x.y.z) and nightly (x.y.z-nightly.n) versions are released`);

const run = (cmd, args, o = {}) => spawnSync(cmd, args, { encoding: "utf8", ...o });
const ci = process.env.GITHUB_ACTIONS === "true";
// plan 257: nightlies are numbered and published by the Nightly workflow alone, so they only ever go up (Codex review)
if (prerelease && !ci) fail(`${version}: nightlies are numbered for you: run \`pnpm release:nightly\` (RELEASING.md)`);
const phase = process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : null;
const sha = ci ? process.env.GITHUB_SHA : execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();

/** a build step, in a release's environment (STEP_ENV) */
const step = (cmd, args, cwd, env = {}) => {
  const o = { cwd, stdio: "inherit", env: { ...process.env, ...env, ...STEP_ENV } };
  // plan 365: on Windows pnpm is a .cmd, which Node starts only through a shell (fixed words here, nothing to escape)
  const r = process.platform === "win32" && cmd === "pnpm" ? spawnSync([cmd, ...args].join(" "), { ...o, shell: true }) : spawnSync(cmd, args, o);
  if (r.status !== 0) fail(`${cmd} ${args.join(" ")} failed`);
};
const out = join(root, "release");
// the packagers would write elsewhere, and this would check and draft what's here (Codex review)
if (process.env.TERNO_PACKAGE_OUT) fail("TERNO_PACKAGE_OUT is set: a release packages into apps/desktop/release");

/**
 * Plan 283: `check(dir)` in a scratch directory that's gone afterwards; what users get can't be started with a
 * debugger, so a check that throws stops the release (after the cleanup).
 */
function verify(check) {
  const dir = mkdtempSync(join(tmpdir(), "terno-release-check-"));
  let problem = null;
  try {
    check(dir);
  } catch (error) {
    problem = error.message;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (problem) fail(problem);
}

/** Runs `cmd`, throwing `message` unless it succeeds. */
function must(cmd, args, message, o = {}) {
  const r = run(cmd, args, o);
  if (r.status !== 0) throw new Error(`${message}: ${(r.stderr ?? "").trim()}`);
  return r;
}

/** The signed apps and their update files, one per Mac architecture (plan 359), checked; never touches GitHub. */
function buildMac() {
  if (process.platform !== "darwin") fail("build-mac runs on a Mac");
  if (process.env.TERNO_MAC_ARCH) fail("TERNO_MAC_ARCH is set: a release packages every Mac architecture");
  step("pnpm", ["build"], repo);
  step("node", [join(here, "package.mjs")], root);
  for (const a of MAC_ARCHES) checkMacApp(join(out, a.dir, "Terno.app"), join(out, macPackages(version, a.arch)[0]), a.arch);
  checkFiles([out], ["mac"]);
}

/** One architecture's app and the update zip users download, as a release must ship them. */
function checkMacApp(app, zip, arch) {
  const signature = run("codesign", ["-dv", "--verbose=2", app]).stderr;
  if (/Signature=adhoc|TeamIdentifier=not set/.test(signature)) fail("this build is ad-hoc signed: it couldn't update itself, and updates to it would be refused. Sign with a stable identity (TERNO_SIGN_IDENTITY).");
  if (!/Authority=Developer ID Application/.test(signature)) {
    if (ci) fail("not signed with a Developer ID: check MAC_CERT_P12 (RELEASING.md)");
    console.warn("! not signed with a Developer ID: users must bypass Gatekeeper the first time (updates after that need nothing)");
  }
  // a release from GitHub is always notarized: Gatekeeper must open it without a warning
  if (ci && !/source=Notarized Developer ID/.test(run("spctl", ["-a", "-vv", "-t", "exec", app]).stderr)) fail(`the ${arch} app isn't notarized: check the APPLE_API_* secrets (RELEASING.md)`);
  if (!existsSync(join(app, "Contents/Resources/app-update.yml"))) fail(`app-update.yml missing from the ${arch} app`);
  // plan 283: the app, the hardened runtime that keeps a native debugger out, and the update zip users download
  // (package.mjs checks the DMG's copy): fused for users, the zip's copy still sealed by its signature
  verify((dir) => {
    assertFuses(app, { platform: "darwin", shipped: true });
    // plan 293: the agents' bridge, in the app and in the zip, signed as the app is
    const developerId = /Authority=Developer ID Application/.test(signature);
    assertMacBridge(app, { signed: true, hardened: developerId, arch });
    if (/Authority=Developer ID Application/.test(signature)) {
      if (!/flags=0x[0-9a-f]*\(runtime\)/.test(signature)) throw new Error(`the ${arch} app isn't signed with the hardened runtime`);
      const plist = join(dir, "entitlements.plist");
      must("codesign", ["-d", "--entitlements", plist, "--xml", app], "couldn't read the app's entitlements");
      const entitlements = existsSync(plist) ? JSON.parse(must("plutil", ["-convert", "json", "-o", "-", plist], "couldn't read the app's entitlements").stdout) : {};
      if (entitlements["com.apple.security.get-task-allow"] === true) throw new Error(`the ${arch} app may be debugged (get-task-allow)`);
    }
    must("ditto", ["-x", "-k", zip, dir], `couldn't unpack ${zip}`);
    must("codesign", ["--verify", "--deep", "--strict", join(dir, "Terno.app")], `the app in ${zip} doesn't verify`);
    assertFuses(join(dir, "Terno.app"), { platform: "darwin", shipped: true });
    assertMacBridge(join(dir, "Terno.app"), { signed: true, hardened: developerId, arch });
  });
}

/** The deb and rpm packages for both architectures, checked by package-linux.mjs; never touches GitHub. */
function buildLinux() {
  if (process.platform !== "linux") fail("build-linux runs on Linux");
  step("pnpm", ["build"], repo);
  step("node", [join(here, "package-linux.mjs")], root);
  // plan 283: the executable inside each package users download (CI checks the installed copy too, release.yml)
  // plan 293: and the agents' bridge beside it, executable, for that architecture
  const installed = (dir, arch) => {
    assertFuses(join(dir, "opt/Terno/terno"), { platform: "linux", shipped: true });
    assertLinuxBridge(join(dir, "opt/Terno/resources/bin/terno-mcp"), { arch, electron: join(dir, "opt/Terno/terno") });
  };
  for (const a of LINUX_ARCHES) {
    const [deb, rpm] = linuxPackages(version, a.arch).map((f) => join(out, f));
    verify((dir) => {
      must("dpkg-deb", ["-x", deb, dir], `couldn't unpack ${deb}`);
      installed(dir, a.arch);
    });
    verify((dir) => {
      must("sh", ["-c", 'rpm2cpio "$1" | cpio -idm --quiet', "sh", rpm], `couldn't unpack ${rpm}`, { cwd: dir });
      installed(dir, a.arch);
    });
  }
  checkFiles([out], ["linux"]);
}

/**
 * Plan 365: both Windows installers, signed through Azure and checked by package-win.mjs; then the executables users
 * run, fused for users, with a valid Authenticode signature by Terno's publisher. Never touches GitHub.
 */
function buildWin() {
  if (process.platform !== "win32") fail("build-win runs on Windows");
  if (process.env.TERNO_WIN_ARCH) fail("TERNO_WIN_ARCH is set: a release packages every Windows architecture");
  step("pnpm", ["build"], repo);
  step("node", [join(here, "package-win.mjs")], root, { TERNO_WIN_SIGN: "1" });
  const publisher = process.env.AZURE_SIGN_PUBLISHER;
  for (const a of WIN_ARCHES) {
    const dir = join(out, a.unpacked);
    verify(() => {
      assertFuses(join(dir, "Terno.exe"), { platform: "win32", shipped: true });
      assertWinExecutable(join(dir, "resources/bin/terno-mcp.exe"), { arch: a.arch, console: true });
      for (const file of [join(dir, "Terno.exe"), join(dir, "resources/bin/terno-mcp.exe"), join(out, winPackages(version, a.arch)[0])]) checkAuthenticode(file, publisher);
    });
  }
  checkFiles([out], ["windows"]);
}

/**
 * Plan 368: the Microsoft Store's packages (store.yml, after the release is published): one unsigned MSIX per
 * architecture, the Store's identity from apps/desktop/store.json, the version the release's commit says. The Store
 * signs them after certification. Never touches GitHub.
 */
function buildStore() {
  if (process.platform !== "win32") fail("build-store runs on Windows (makeappx)");
  if (prerelease) fail(`${version}: only stable releases go to the Store`);
  if (process.env.TERNO_VERSION) fail("TERNO_VERSION is set: the Store's packages are the version the release's commit says");
  for (const name of ["TERNO_WIN_ARCH", "TERNO_STORE_TEST_IDENTITY", "TERNO_WIN_SIGN"]) if (process.env[name]) fail(`${name} is set: a Store release packages every architecture, with the Store's identity, unsigned`);
  const tree = storeTreeProblems(execFileSync("git", ["status", "--porcelain", "--untracked-files=normal"], { cwd: repo, encoding: "utf8" }));
  if (tree.length) fail(tree[0]);
  step("pnpm", ["build"], repo);
  step("node", [join(here, "package-win-store.mjs")], root);
  for (const a of WIN_ARCHES) {
    verify(() => {
      const app = join(out, `store-${a.arch}`, "app");
      assertFuses(join(app, "Terno.exe"), { platform: "win32", shipped: true });
      assertWinExecutable(join(app, "resources/bin/terno-package.exe"), { arch: a.arch, console: true });
      if (!existsSync(join(out, storePackageName(version, a.arch)))) throw new Error(`${storePackageName(version, a.arch)} is missing`);
    });
  }
}

/** Throws unless Windows says `file` has a valid signature whose subject's CN is `publisher`. */
function checkAuthenticode(file, publisher) {
  // the path reaches PowerShell as data (an environment variable), never inside the script
  const script = "[Console]::OutputEncoding = [Text.Encoding]::UTF8; $s = Get-AuthenticodeSignature -LiteralPath $env:TERNO_SIGNATURE_FILE; @{ status = [int]$s.Status; subject = $s.SignerCertificate.Subject } | ConvertTo-Json -Compress";
  const powershell = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const r = must(powershell, ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], `couldn't read ${file}'s signature`, { env: { ...process.env, TERNO_SIGNATURE_FILE: file } });
  const sig = JSON.parse(r.stdout);
  if (sig.status !== 0) throw new Error(`${file} isn't validly signed (status ${sig.status})`);
  const cn = /(?:^|,\s*)CN=("(?:[^"]|"")*"|[^,]*)/.exec(sig.subject ?? "")?.[1]?.replace(/^"(.*)"$/, "$1");
  if (cn !== publisher) throw new Error(`${file} is signed by ${sig.subject}, not ${publisher}`);
  console.log(`✓ ${file}: signed by ${publisher}`);
}

/** Where each of the release's files is, across `dirs`; fails on a missing or doubled one. */
function checkFiles(dirs, platforms) {
  const want = releaseAssets(version, platforms);
  const found = new Map();
  for (const dir of dirs) {
    for (const f of existsSync(dir) ? readdirSync(dir) : []) {
      if (!want.includes(f)) continue;
      if (found.has(f)) fail(`${f} is in both ${dirname(found.get(f))} and ${dir}`);
      found.set(f, join(dir, f));
    }
  }
  const missing = want.filter((f) => !found.has(f));
  if (missing.length) fail(`missing artifacts: ${missing.join(", ")}`);
  if (platforms.includes("mac")) {
    const yml = readFileSync(found.get(`${channel}-mac.yml`), "utf8");
    if (!new RegExp(`^version: ${version.replace(/\./g, "\\.")}$`, "m").test(yml)) fail(`${channel}-mac.yml doesn't describe ${version}`);
    // plan 359: every architecture's zip in the list the updater picks from, as it is on disk, so each Mac gets its own
    const listed = channelZips(yml);
    const zips = MAC_ARCHES.map((a) => macPackages(version, a.arch)[0]);
    if (listed.map((f) => f.url).sort().join() !== [...zips].sort().join()) fail(`${channel}-mac.yml lists ${listed.map((f) => f.url).join(", ")}, not ${zips.join(", ")}`);
    // the Apple silicon zip first, and the old `path` naming it: what copies from before plan 359 read the size from
    if (listed[0]?.url !== macPackages(version, "arm64")[0] || !new RegExp(`^path: ${listed[0].url.replace(/\./g, "\\.")}$`, "m").test(yml)) fail(`${channel}-mac.yml doesn't list the Apple silicon zip first`);
    for (const f of listed) {
      const bytes = readFileSync(found.get(f.url));
      if (f.size !== bytes.length || f.sha512 !== createHash("sha512").update(bytes).digest("base64")) fail(`${channel}-mac.yml's size or sha512 for ${f.url} isn't the file's`);
    }
  }
  if (platforms.includes("windows")) {
    // plan 365: both installers in the list the updater picks from, as they are on disk
    const name = winChannelFile(version);
    const yml = readFileSync(found.get(name), "utf8");
    if (!new RegExp(`^version: ${version.replace(/\./g, "\\.")}$`, "m").test(yml)) fail(`${name} doesn't describe ${version}`);
    const listed = channelZips(yml, ".exe");
    const installers = WIN_ARCHES.map((a) => winPackages(version, a.arch)[0]);
    if (listed.map((f) => f.url).sort().join() !== [...installers].sort().join()) fail(`${name} lists ${listed.map((f) => f.url).join(", ")}, not ${installers.join(", ")}`);
    for (const f of listed) {
      const bytes = readFileSync(found.get(f.url));
      if (f.size !== bytes.length || f.sha512 !== createHash("sha512").update(bytes).digest("base64")) fail(`${name}'s size or sha512 for ${f.url} isn't the file's`);
    }
  }
  return want.map((f) => found.get(f));
}

/**
 * The draft release with every platform's files; the one phase that writes to GitHub. A nightly (plan 257, only ever
 * built on GitHub) then publishes itself and prunes old nightlies; a stable release waits for review.
 */
function draft(dirs, platforms) {
  const files = checkFiles(dirs, platforms);
  const nightly = prerelease;
  if (run("gh", ["release", "view", `v${version}`, "--repo", REPO]).status === 0) fail(`v${version} already exists on ${REPO}: bump the version in apps/desktop/package.json`);
  if (tagExists(version)) fail(`the tag v${version} already exists on ${REPO} without a release: bump the version, or delete the tag if it's a leftover`);
  if (nightly) {
    try {
      assertNightlyVersion(version, JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version);
    } catch (e) {
      fail(e.message);
    }
  }
  const args = ["release", "create", `v${version}`, "--repo", REPO, "--draft", "--title", `Terno ${version}`, "--generate-notes", ...(ci ? ["--target", sha] : []), ...(prerelease ? ["--prerelease"] : []), ...files];
  const created = run("gh", args, { stdio: ["ignore", "pipe", "inherit"] });
  if (created.status !== 0) fail(`gh release create failed (nothing was published)${deleteFailedDraft(version) ? "; its unfinished draft was removed, so running the release again is safe" : ""}`);
  if (nightly) {
    try {
      publishNightly(version);
    } catch (e) {
      fail(e.message);
    }
    console.log(`\n✓ published nightly v${version} (${platforms.join(" and ")}): copies on the Nightly channel see it on their next check`);
    // pruning never fails a nightly that is already out
    try {
      const kept = pruneNightlies();
      if (kept.length) console.warn(`! couldn't remove ${kept.join(", ")} (the newest ${KEEP_NIGHTLIES} nightlies are kept); delete them on the Releases page`);
    } catch (e) {
      console.warn(`! old nightlies weren't pruned: ${e.message}`);
    }
    return;
  }
  console.log(`\n✓ draft release v${version} (${prerelease ? "nightly, prerelease" : "stable"}, ${platforms.join(" and ")}): ${created.stdout.trim()}`);
  console.log("  Review the notes and assets, then publish it: until then no copy of Terno sees it.");
}

// the jobs of .github/workflows/release.yml
if (phase === "build-mac") buildMac();
else if (phase === "build-linux") buildLinux();
else if (phase === "build-win") buildWin();
else if (phase === "build-store") buildStore();
else if (phase === "draft") {
  // release.mjs draft <dir>…: the packages each build job uploaded, downloaded by the draft job; Windows' are required
  // exactly when the repository's TERNO_RELEASE_WINDOWS turns them on (plan 365)
  const dirs = process.argv.slice(3).map((d) => resolve(d));
  if (!dirs.length) fail("draft needs the directories the builds' files are in");
  draft(dirs, releasePlatforms(process.env));
} else if (phase) fail(`unknown phase ${phase}: build-mac, build-linux, build-win, build-store or draft`);
else {
  // the maintainer's command: checks, then GitHub builds (or this Mac, with --local)
  if (run("gh", ["auth", "status"]).status !== 0) fail("gh isn't signed in: run `gh auth login` first");
  if (run("gh", ["repo", "view", REPO, "--json", "name"]).status !== 0) fail(`can't see ${REPO} with gh`);
  if (run("gh", ["release", "view", `v${version}`, "--repo", REPO]).status === 0) fail(`v${version} already exists on ${REPO}: bump the version in apps/desktop/package.json`);
  if (tagExists(version)) fail(`the tag v${version} already exists on ${REPO} without a release: bump the version, or delete the tag if it's a leftover`);
  const dirty = execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], { cwd: repo, encoding: "utf8" }).trim();
  if (dirty && process.env.TERNO_RELEASE_ALLOW_DIRTY !== "1") fail("the working tree has changes: commit them (or TERNO_RELEASE_ALLOW_DIRTY=1)");

  if (process.argv.includes("--local")) {
    buildMac();
    draft([out], ["mac"]);
  } else {
    if (dirty) fail("GitHub builds the commit, not your changes: commit them first");
    if (!isMainTip(sha)) fail(`${sha.slice(0, 10)} isn't the tip of GitHub's main: GitHub builds main's tip, so push your commits (or pull theirs), then run this again`);
    let url;
    try {
      url = dispatch({ sha, version: process.env.TERNO_VERSION });
    } catch (e) {
      fail(`${e.message}\n  Is the workflow on main, and is the "release" environment set up? See RELEASING.md`);
    }
    console.log(`\n✓ building v${version} from ${sha.slice(0, 10)} on GitHub (macOS and Linux)${url ? `: ${url}` : " (see the Actions tab)"}`);
    console.log(`  Follow it with \`gh run watch --repo ${REPO}\`, or close this: it runs without you.`);
    console.log("  When it's done, the draft release is waiting for your review on GitHub's Releases page.");
    console.log("  Publishing it also builds the Microsoft Store's packages and submits them to Partner Center (Actions → Microsoft Store).");
  }
}
