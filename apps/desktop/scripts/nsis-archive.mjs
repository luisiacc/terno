// Plan 365, found in the Windows VM (plan 366's tests): what an NSIS installer can unpack. electron-builder's installer
// unpacks the app with the Nsis7z plugin, which is older than 7-Zip's ARM64 filter (23.01). Since electron-builder's 7-Zip
// is newer, it picks that filter for every ARM64 program on its own, and the arm64 installer then installed Terno's
// folders without Terno.exe, its DLLs or the agents' bridge (no error: the plugin skips what it can't decode). The
// packaging names a filter the plugin knows (WIN_7Z_FILTER, through electron-builder's ELECTRON_BUILDER_7Z_FILTER), and
// checks each installer's archive: every method one the plugin decodes, and the app's own files in it.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** The filter for the app's programs: x86's, which the plugin decodes (on ARM64 code it only costs a little size). */
export const WIN_7Z_FILTER = "BCJ2";

/**
 * The coders and filters known to unpack through electron-builder's Nsis7z plugin: what its 7-Zip packs with x86's
 * filters. The plugin is a cut-down 7-Zip without PPMd, BZip2 or Deflate (Codex review), so a method is listed only once seen.
 */
const NSIS7Z_METHODS = new Set(["COPY", "LZMA", "LZMA2", "BCJ", "BCJ2"]);

const SIGNATURE = Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]);

/** Where a 7z archive may start in an installer: NSIS stores electron-builder's app archive as it is. */
export function archiveOffsets(installer) {
  const offsets = [];
  for (let at = installer.indexOf(SIGNATURE); at !== -1; at = installer.indexOf(SIGNATURE, at + 1)) offsets.push(at);
  return offsets;
}

/** `7za l -slt`'s entries: each file's path and method. */
export function listedEntries(slt) {
  const entries = [];
  let current = null;
  for (const line of slt.split(/\r?\n/)) {
    const m = /^(Path|Method|Folder) = (.*)$/.exec(line);
    if (!m) continue;
    if (m[1] === "Path") entries.push((current = { path: m[2], method: "", folder: false }));
    else if (current && m[1] === "Method") current.method = m[2];
    else if (current && m[1] === "Folder") current.folder = m[2] === "+";
  }
  // the first "Path" is the archive itself
  return entries.slice(1);
}

/** What the installer can't install: files whose method the plugin can't decode, and the app's files that are missing. */
export function archiveProblems(entries, required) {
  const problems = [];
  for (const e of entries) {
    if (e.folder) continue;
    const unknown = e.method.split(/\s+/).filter(Boolean).map((part) => part.split(":")[0].toUpperCase()).filter((name) => !NSIS7Z_METHODS.has(name));
    if (unknown.length) problems.push(`${e.path} is packed with ${unknown.join(", ")}, which the installer can't unpack`);
  }
  const paths = new Set(entries.map((e) => e.path.replace(/\\/g, "/")));
  for (const f of required) if (!paths.has(f)) problems.push(`${f} isn't in the installer`);
  return problems;
}

/** electron-builder's own 7-Zip (the one that made the archive). */
async function sevenZip() {
  const builder = createRequire(createRequire(import.meta.url).resolve("electron-builder"));
  return builder("app-builder-lib/out/toolsets/7zip.js").getPath7za();
}

/** The app archive in `installerPath`, listed; throws when there's none 7-Zip can read. */
export async function installerEntries(installer, installerPath) {
  const bin = await sevenZip();
  const dir = mkdtempSync(join(tmpdir(), "terno-nsis-"));
  try {
    for (const at of archiveOffsets(installer)) {
      const file = join(dir, "app.7z");
      writeFileSync(file, installer.subarray(at));
      // the slice runs to the installer's end: 7-Zip warns about the data after the archive (exit 1) and lists it
      const run = spawnSync(bin, ["l", "-slt", file], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
      if (run.status !== 0 && run.status !== 1) continue;
      const entries = listedEntries(run.stdout);
      if (entries.length) return entries;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  throw new Error(`no app archive found in ${installerPath}`);
}
