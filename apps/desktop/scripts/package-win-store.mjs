// Packages Terno for the Microsoft Store (plan 368): one MSIX per architecture (x64 and arm64), unsigned, which
// Partner Center signs after certification. The app is the same one the NSIS installer carries (win-app.mjs), built
// by electron-builder's `dir` target; the package adds its manifest (store-manifest.mjs), its tile pictures and
// terno-package.exe (native/terno-package.c: the package's identity and its startup task), and leaves out the NSIS
// updater's file. Packing needs Windows' makeappx (TERNO_MAKEAPPX, or the newest Windows SDK's); elsewhere this
// stops at the layouts, which makeappx packs as they are (`makeappx pack /d <layout> /p <file>`).
//
// The identity comes from apps/desktop/store.json (Partner Center → the app → Product identity); TERNO_STORE_TEST_IDENTITY=1
// uses a test one for sideloading (never uploaded). Stable versions only: a nightly never goes to the Store.
// TERNO_WIN_ARCH=x64 (or arm64) packages one architecture.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Arch, build, Platform } from "electron-builder";
import { assertWinExecutable, bridgeCompiler } from "./mcp-bridge.mjs";
import { release, root, stageApp, stageBridges, testBuild, uploadReleaseMaps, version } from "./package-stage.mjs";
import { msixProblems, storeIdentity, storeManifest, storePackageName, storeVersion, writeLayout, zipNames } from "./store-manifest.mjs";
import { assertWinApp, wantedArches, winAppConfig } from "./win-app.mjs";

if (testBuild) throw new Error("update test builds are macOS only");
if (process.env.TERNO_WIN_SIGN === "1") throw new Error("the Store signs its packages: unset TERNO_WIN_SIGN");
storeVersion(version);
const test = process.env.TERNO_STORE_TEST_IDENTITY === "1";
const configFile = join(root, "store.json");
const identity = storeIdentity(existsSync(configFile) ? JSON.parse(readFileSync(configFile, "utf8")) : null, { test });
const arches = wantedArches(process.env);
// shell-facing text is the product name alone, the same in every language Windows shows it in (Codex code review #7)
const description = identity.displayName;

const fail = (message) => {
  throw new Error(`Store package check: ${message}`);
};

/** Windows' makeappx: TERNO_MAKEAPPX, or the newest Windows SDK's for this machine; null off Windows without one. */
function findMakeappx(env = process.env) {
  if (env.TERNO_MAKEAPPX) return env.TERNO_MAKEAPPX;
  if (process.platform !== "win32") return null;
  const bin = join(env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Windows Kits", "10", "bin");
  const host = process.arch === "arm64" ? "arm64" : "x64";
  const versions = existsSync(bin) ? readdirSync(bin).filter((v) => /^10\.\d+\.\d+\.\d+$/.test(v)) : [];
  versions.sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  for (const v of versions.reverse()) if (existsSync(join(bin, v, host, "makeappx.exe"))) return join(bin, v, host, "makeappx.exe");
  throw new Error("no makeappx.exe: install the Windows SDK, or set TERNO_MAKEAPPX");
}

await uploadReleaseMaps();
const stage = stageApp({ homepage: "https://terno.app" });
stageBridges("win32", arches.map((a) => a.arch));

await build({
  targets: Platform.WINDOWS.createTarget(["dir"], ...arches.map((a) => Arch[a.arch])),
  projectDir: stage,
  publish: "never",
  config: { ...winAppConfig(null), directories: { output: release, buildResources: join(root, "resources") } },
});

const makeappx = findMakeappx();
for (const a of arches) {
  const unpacked = join(release, a.unpacked);
  assertWinApp(unpacked, a.arch, fail);
  const layout = writeLayout({ unpacked, assets: join(root, "resources", "appx"), out: join(release, `store-${a.arch}`), manifest: storeManifest({ identity, version, arch: a.arch, description }) });
  // the package's helper, compiled like the bridge (llvm-mingw, static) but only into this package
  const helper = join(layout, "app", "resources", "bin", "terno-package.exe");
  const cc = bridgeCompiler({ os: "win32", arch: a.arch });
  execFileSync(cc.cc, [...cc.flags, "-o", helper, join(root, "native", "terno-package.c"), "-lruntimeobject"], { stdio: "inherit" });
  assertWinExecutable(helper, { arch: a.arch, console: true });
  if (!makeappx) {
    console.log(`✓ the Store layout for ${a.arch}: ${layout} (pack it on Windows: makeappx pack /d <layout> /p ${storePackageName(version, a.arch)})`);
    continue;
  }
  const file = join(release, storePackageName(version, a.arch));
  rmSync(file, { force: true });
  execFileSync(makeappx, ["pack", "/o", "/d", layout, "/p", file], { stdio: "inherit" });
  const problems = msixProblems(zipNames(readFileSync(file)));
  if (problems.length) fail(`${storePackageName(version, a.arch)}: ${problems.join("; ")}`);
  console.log(`✓ ${storePackageName(version, a.arch)} (${identity.identityName}, unsigned: the Store signs it)`);
}
