/** Plan 366's VM run: a Windows sign-out ended Terno without a quit, and the next start said "Terno quit unexpectedly". */
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { diagPaths, runMarker } from "./store";

vi.mock("electron", () => ({ app: { isPackaged: true, on: vi.fn() }, BrowserWindow: {}, crashReporter: {}, dialog: {}, ipcMain: {}, shell: {} }));
const { mainDiag } = await import("./main");

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function opened(): string {
  const dir = mkdtempSync(join(tmpdir(), "terno-diag-"));
  dirs.push(dir);
  const paths = diagPaths(dir);
  mkdirSync(paths.diag, { recursive: true });
  // what open() sets: the profile's diagnostics folders
  (mainDiag as unknown as { paths: typeof paths }).paths = paths;
  runMarker.write(paths.diag, { session: "s1", version: "1.1.0", build: "1.1.0+a", startedAt: 1 });
  return paths.diag;
}

it("Windows ending the session leaves no run marker: the next start doesn't report an unexpected quit", () => {
  const diag = opened();
  expect(runMarker.read(diag)).not.toBeNull();
  mainDiag.endRun("session-end");
  expect(runMarker.read(diag)).toBeNull();
});

it("a quit still ends the run the same way", () => {
  const diag = opened();
  mainDiag.endRun("quit");
  expect(runMarker.read(diag)).toBeNull();
});
