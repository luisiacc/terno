// Packages Terno for Windows (plan 365): one per-user NSIS installer per architecture (x64 and arm64), from the same
// staging app as macOS and Linux, and the channel file the updater reads (latest.yml / nightly.yml) listing both.
// Each architecture's Electron is downloaded and checked by electron-builder; the only native piece is the agents'
// bridge, compiled with llvm-mingw (TERNO_MINGW: its bin folder).
//
// Signing (TERNO_WIN_SIGN=1, what a release sets) goes through Azure Artifact Signing, which runs on Windows only:
// RELEASING.md → Windows lists the AZURE_* variables. Unsigned, it packages anywhere electron-builder runs (a Mac
// too), for looking at the output; an unsigned copy never updates itself (the updater requires the publisher).
// TERNO_WIN_ARCH=x64 (or arm64) packages one architecture.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Arch, build, Platform } from "electron-builder";
import { assertFuses } from "./fuses.mjs";
import { assertWinExecutable } from "./mcp-bridge.mjs";
import { archiveProblems, installerEntries, WIN_7Z_FILTER } from "./nsis-archive.mjs";
import { commonConfig, commonResources, productName, publisher, release, root, shipped, stageApp, stageBridges, stampMinimumVersion, testBuild, uploadReleaseMaps, version } from "./package-stage.mjs";
import { channelZips, WIN_ARCHES, winChannelFile, winPackages } from "./release-assets.mjs";
import { createHash } from "node:crypto";

if (testBuild) throw new Error("update test builds are macOS only");
const wanted = (process.env.TERNO_WIN_ARCH || WIN_ARCHES.map((a) => a.arch).join(",")).split(",").map((a) => a.trim());
const arches = WIN_ARCHES.filter((a) => wanted.includes(a.arch));
if (arches.length !== wanted.length) throw new Error(`TERNO_WIN_ARCH: only ${WIN_ARCHES.map((a) => a.arch).join(" and ")}`);

/** Azure Artifact Signing's settings, from the environment; null when this build isn't signed. */
export function azureSigning(env) {
  if (env.TERNO_WIN_SIGN !== "1") return null;
  const names = ["AZURE_SIGN_ENDPOINT", "AZURE_SIGN_ACCOUNT", "AZURE_SIGN_PROFILE", "AZURE_SIGN_PUBLISHER", "AZURE_TENANT_ID", "AZURE_CLIENT_ID", "AZURE_CLIENT_SECRET"];
  const missing = names.filter((n) => !env[n]?.trim());
  if (missing.length) throw new Error(`TERNO_WIN_SIGN=1 but ${missing.join(", ")} ${missing.length > 1 ? "are" : "is"} missing (RELEASING.md → Windows)`);
  return { endpoint: env.AZURE_SIGN_ENDPOINT, codeSigningAccountName: env.AZURE_SIGN_ACCOUNT, certificateProfileName: env.AZURE_SIGN_PROFILE, publisherName: env.AZURE_SIGN_PUBLISHER };
}

const signing = azureSigning(process.env);
if (signing && process.platform !== "win32") throw new Error("Azure signing runs on Windows: package unsigned elsewhere (unset TERNO_WIN_SIGN)");

await uploadReleaseMaps();
// the installer's unpacker is older than 7-Zip's ARM64 filter, which 7-Zip would choose for arm64's programs: they'd be
// left out of the install without an error (nsis-archive.mjs; checked below)
process.env.ELECTRON_BUILDER_7Z_FILTER = WIN_7Z_FILTER;
const stage = stageApp({ homepage: "https://terno.app" });
// plan 293: the agents' command for each architecture
stageBridges("win32", arches.map((a) => a.arch));

await build({
  targets: Platform.WINDOWS.createTarget(["nsis"], ...arches.map((a) => Arch[a.arch])),
  projectDir: stage,
  publish: "never",
  config: {
    ...commonConfig("win32"),
    directories: { output: release, buildResources: join(root, "resources") },
    // the window's and the tray's icon (Windows takes the executable's for the taskbar and Start)
    extraResources: [...commonResources, { from: join(root, "resources/icon.png"), to: "icon.png" }],
    win: {
      executableName: productName,
      icon: join(root, "resources/icon.png"),
      legalTrademarks: `Terno is a trademark of ${publisher}`,
      requestedExecutionLevel: "asInvoker",
      // Smart App Control checks every library on its own: Electron's DLLs are signed with the app
      ...(signing ? { azureSignOptions: signing, signExts: [".dll"] } : {}),
    },
    nsis: {
      // per user, no wizard, no admin prompt: %LOCALAPPDATA%\Programs\Terno, then Terno starts
      oneClick: true,
      perMachine: false,
      runAfterFinish: true,
      // one installer per architecture (electron-updater picks by process.arch), not one holding both
      buildUniversalInstaller: false,
      artifactName: "${productName}-${version}-win-${arch}-setup.${ext}",
      shortcutName: productName,
      createDesktopShortcut: true,
      createStartMenuShortcut: true,
      // uninstalling keeps the profile: unsent drafts, queued sends and settings have no other copy
      deleteAppDataOnUninstall: false,
      include: join(root, "resources/installer.nsh"),
    },
  },
});

const fail = (message) => {
  throw new Error(`Windows package check: ${message}`);
};

for (const a of arches) {
  // the app itself, per architecture: the right Electron, the bundles, the agents' bridge and skill, the License
  const dir = join(release, a.unpacked);
  for (const f of [`${productName}.exe`, "resources/app.asar", "resources/bin/terno-mcp.exe", "resources/mcp/SKILL.md", "resources/LICENSE", "resources/icon.png", "resources/app-update.yml"]) {
    if (!existsSync(join(dir, f))) fail(`${a.unpacked}/${f} is missing`);
  }
  assertWinExecutable(join(dir, `${productName}.exe`), { arch: a.arch, console: false });
  // plan 283: what the installer carries
  assertFuses(join(dir, `${productName}.exe`), { platform: "win32", shipped });
  // plan 293: its bridge runs where its Electron does, as a console program agents talk to through stdio
  assertWinExecutable(join(dir, "resources/bin/terno-mcp.exe"), { arch: a.arch, console: true });
  // the updater checks every update against this publisher: a signed build names it, an unsigned one can't update
  const updateConfig = readFileSync(join(dir, "resources/app-update.yml"), "utf8");
  if (signing && !updateConfig.includes(`publisherName:`)) fail(`${a.unpacked}'s app-update.yml names no publisher`);
  for (const f of winPackages(version, a.arch)) if (!existsSync(join(release, f))) fail(`missing ${f}`);
  // NSIS's installer is a 32-bit x86 program on every architecture (Windows on Arm runs it emulated)
  assertWinExecutable(join(release, winPackages(version, a.arch)[0]), { arch: "x86", console: false });
  // what it installs: the app's files, each packed in a way the installer can unpack
  const installer = join(release, winPackages(version, a.arch)[0]);
  const problems = archiveProblems(await installerEntries(readFileSync(installer), installer), [`${productName}.exe`, "resources/app.asar", "resources/bin/terno-mcp.exe"]);
  if (problems.length) fail(`${winPackages(version, a.arch)[0]}: ${problems.join("; ")}`);
  console.log(`✓ ${winPackages(version, a.arch)[0]}`);
}

// plan 95: a required update reaches Windows too (the channel file carries minimumVersion)
stampMinimumVersion(winChannelFile(version));

// the channel file: every installer, as it is on disk (electron-updater checks the sha512 it downloads against it)
const channel = join(release, winChannelFile(version));
if (!existsSync(channel)) fail(`missing ${winChannelFile(version)}`);
const yml = readFileSync(channel, "utf8");
if (!new RegExp(`^version: ${version.replace(/\./g, "\\.")}$`, "m").test(yml)) fail(`${winChannelFile(version)} doesn't describe ${version}`);
const listed = channelZips(yml, ".exe");
const installers = arches.map((a) => winPackages(version, a.arch)[0]);
if (listed.map((f) => f.url).sort().join() !== [...installers].sort().join()) fail(`${winChannelFile(version)} lists ${listed.map((f) => f.url).join(", ")}, not ${installers.join(", ")}`);
for (const f of listed) {
  const bytes = readFileSync(join(release, f.url));
  if (f.size !== bytes.length || f.sha512 !== createHash("sha512").update(bytes).digest("base64")) fail(`${winChannelFile(version)}'s size or sha512 for ${f.url} isn't the file's`);
}
const extra = readdirSync(release).filter((f) => f.endsWith(".exe") && !installers.includes(f));
if (extra.length) fail(`unexpected installers: ${extra.join(", ")}`);
console.log(`✓ ${winChannelFile(version)} lists ${installers.join(" and ")}${signing ? "" : " (unsigned: these copies can't update themselves)"}`);
