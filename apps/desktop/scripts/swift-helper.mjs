// The Mac's own small programs beside the app (Resources/bin): the Contacts reader (plan 328) and Apple's speech
// recognition (plan 587), each one Swift file in native/. Per Mac architecture (plan 359), at the app's minimum macOS.
// The packager compiles them beside the agents' bridge (electron-builder signs them with the app); a dev build compiles
// them into dist/native/ when swiftc exists (a cached copy per source, so a rebuild doesn't wait on swiftc).
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MACOS_MIN } from "./mcp-bridge.mjs";
import { macArch } from "./release-assets.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** the Mac architecture this machine builds for by default (a dev build's helpers run here) */
export const hostMacArch = () => (process.arch === "x64" ? "x64" : "arm64");

/** A helper: its name in Resources/bin, its source, and any swiftc flags of its own. */
export const swiftHelper = (name, flags = []) => ({ name, source: join(root, `native/${name}.swift`), flags });

/** swiftc's arguments for a helper (`out`: the executable) for a Mac architecture (Node's name; the host's by default). */
export function swiftArguments({ source, flags }, out, arch = hostMacArch()) {
  return ["-O", ...flags, "-target", `${macArch(arch).clang}-apple-macos${MACOS_MIN}`, "-o", out, source];
}

/** Compiles a helper to `out` (stripped) for `arch`; returns `out`. */
export function buildSwiftHelper(helper, out, arch = hostMacArch()) {
  mkdirSync(dirname(out), { recursive: true });
  execFileSync("swiftc", swiftArguments(helper, out, arch), { stdio: "inherit" });
  execFileSync("strip", ["-x", out]);
  return out;
}

/**
 * A dev build's copy in `dist/native/<name>`: compiled once per version of the source into node_modules' cache and
 * copied from there; null (that run goes without it) off macOS, without swiftc, or
 * with an SDK older than the helper needs.
 */
export function devSwiftHelper(helper, dist, { platform = process.platform } = {}) {
  if (platform !== "darwin") return null;
  if (spawnSync("swiftc", ["--version"], { stdio: "ignore" }).status !== 0) return null;
  const hash = createHash("sha256").update(readFileSync(helper.source)).update(helper.flags.join()).update(MACOS_MIN).update(hostMacArch()).digest("hex").slice(0, 16);
  const cached = join(root, "node_modules/.cache/terno-native", `${helper.name}-${hash}`);
  try {
    if (!existsSync(cached)) buildSwiftHelper(helper, cached);
  } catch {
    return null;
  }
  const out = join(dist, "native", helper.name);
  mkdirSync(dirname(out), { recursive: true });
  copyFileSync(cached, out);
  return out;
}

/** Where an .app keeps a helper. */
export const macHelperPath = (app, { name }) => join(app, "Contents/Resources/bin", name);

/** Whether this Mac runs `arch`'s code: its own, or Intel's under Rosetta (plan 359) */
export function canRun(arch) {
  if (arch === hostMacArch()) return true;
  return arch === "x64" && spawnSync("arch", ["-x86_64", "/usr/bin/true"], { stdio: "ignore" }).status === 0;
}

/**
 * Runs a packaged helper once to see that it works. An Intel one runs under Rosetta (a Mac without it throws rather
 * than skip the run); an Intel Mac can never run Apple silicon code (releases build on Apple silicon, which runs both): null.
 */
export function runMacHelper(file, args, arch) {
  if (canRun(arch)) return execFileSync(file, args, { encoding: "utf8", timeout: 60_000 }).trim();
  if (arch === "x64") throw new Error(`this Mac can't run Intel code to check ${file}: install Rosetta (softwareupdate --install-rosetta --agree-to-license)`);
  return null;
}
