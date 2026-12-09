/** Plan 366's VM run: the arm64 installer left out Terno.exe, its DLLs and the bridge (7-Zip's ARM64 filter). */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error: a build script (plain .mjs)
import { archiveOffsets, archiveProblems, listedEntries, WIN_7Z_FILTER } from "../scripts/nsis-archive.mjs";

// `7za l -slt` of an arm64 app archive as electron-builder's 7-Zip made it before the fix (cut down)
const SLT = `
Path = app-arm64.7z
Type = 7z
Physical Size = 100322777

----------
Path = resources
Folder = +
Method =

Path = resources/app.asar
Folder = -
Method = LZMA2:20

Path = Terno.exe
Folder = -
Method = ARM64 LZMA2:20 LZMA:20 BCJ2

Path = ffmpeg.dll
Folder = -
Method = ARM64 LZMA2:20

Path = resources/bin/terno-mcp.exe
Folder = -
Method = ARM64 LZMA2:20
`;

describe("what the Windows installer can unpack", () => {
  it("reads each file's path and method, not the archive's own entry", () => {
    expect(listedEntries(SLT)).toEqual([
      { path: "resources", method: "", folder: true },
      { path: "resources/app.asar", method: "LZMA2:20", folder: false },
      { path: "Terno.exe", method: "ARM64 LZMA2:20 LZMA:20 BCJ2", folder: false },
      { path: "ffmpeg.dll", method: "ARM64 LZMA2:20", folder: false },
      { path: "resources/bin/terno-mcp.exe", method: "ARM64 LZMA2:20", folder: false },
    ]);
  });

  it("names every program packed with a filter the installer's unpacker doesn't know (what the VM lost)", () => {
    const problems = archiveProblems(listedEntries(SLT), ["Terno.exe", "resources/bin/terno-mcp.exe"]);
    expect(problems).toEqual([
      "Terno.exe is packed with ARM64, which the installer can't unpack",
      "ffmpeg.dll is packed with ARM64, which the installer can't unpack",
      "resources/bin/terno-mcp.exe is packed with ARM64, which the installer can't unpack",
    ]);
  });

  it("passes x86's filters and plain LZMA, and names a required file that's missing", () => {
    const fixed = SLT.replace(/ARM64 /g, "BCJ2 ");
    expect(archiveProblems(listedEntries(fixed), ["Terno.exe", "resources/bin/terno-mcp.exe"])).toEqual([]);
    expect(archiveProblems(listedEntries(fixed), ["resources/mcp/SKILL.md"])).toEqual(["resources/mcp/SKILL.md isn't in the installer"]);
  });

  it("names a coder the cut-down unpacker lacks, not only a filter (Codex review: no Deflate, BZip2 or PPMd in it)", () => {
    const deflated = SLT.replace(/ARM64 /g, "BCJ2 ").replace("Method = LZMA2:20\n", "Method = Deflate\n");
    expect(archiveProblems(listedEntries(deflated), [])).toEqual(["resources/app.asar is packed with DEFLATE, which the installer can't unpack"]);
  });

  it("asks electron-builder for a filter its unpacker decodes, which electron-builder accepts", () => {
    expect(WIN_7Z_FILTER).toBe("BCJ2");
    expect(archiveProblems([{ path: "Terno.exe", method: `${WIN_7Z_FILTER} LZMA2:20`, folder: false }], [])).toEqual([]);
    // electron-builder refuses any other value of ELECTRON_BUILDER_7Z_FILTER than its list
    const archive = readFileSync(join(require.resolve("app-builder-lib/out/targets/archive.js", { paths: [require.resolve("electron-builder")] })), "utf8");
    expect(archive).toMatch(new RegExp(`ALLOWED_7Z_FILTERS = new Set\\(\\[[^\\]]*"${WIN_7Z_FILTER}"`));
    expect(archive).toContain("process.env.ELECTRON_BUILDER_7Z_FILTER");
  });

  it("finds where an archive starts inside an installer", () => {
    const sig = [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c];
    const installer = Buffer.from([1, 2, 3, ...sig, 9, 9, ...sig, 0]);
    expect(archiveOffsets(installer)).toEqual([3, 11]);
    expect(archiveOffsets(Buffer.from([1, 2, 3]))).toEqual([]);
  });
});
