/**
 * What every e2e run needs and seldom changes, the renderer's build and the seeded mailbox, kept under a hash of all that
 * shapes it: an unchanged tree reuses it, a changed one makes it again. In the temp directory, so checkouts with the same
 * sources share one (as the perf gates' mailboxes do, packages/db/src/test/perf-mailbox.ts).
 */
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const KEEP = 8;
/** longer than any run serves one */
const IN_USE_MS = 12 * 60 * 60_000;

/**
 * A hash of the files git knows under `paths` (git pathspecs; new files too, ignored ones not), of what pnpm really installed
 * (its own lockfile, which a stale install doesn't share with pnpm-lock.yaml), and of `salt`. Without git (an extracted
 * archive) there is no telling what changed: a key no other run has.
 * @param {string[]} paths
 * @param {unknown} salt
 */
export function inputsKey(paths, salt, root = ROOT) {
  let listed;
  try {
    listed = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...paths], { cwd: root, encoding: "utf8", maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return randomUUID();
  }
  const files = [...new Set(listed.split("\0").filter(Boolean))].sort();
  if (!files.length) throw new Error(`no e2e inputs under ${paths.join(", ")}`);
  const hash = createHash("sha256").update(JSON.stringify([process.version, process.platform, process.arch, salt]));
  for (const file of [...files, "node_modules/.pnpm/lock.yaml"]) {
    const path = join(root, file);
    // deleted but still in git's index; or a linked folder, which git lists as a file (a worktree's node_modules)
    if (!statSync(path, { throwIfNoEntry: false })?.isFile()) continue;
    const content = readFileSync(path);
    hash.update(`\0${file}\0${content.length}\0`).update(content);
  }
  return hash.digest("hex").slice(0, 20);
}

/**
 * The directory `build` filled for this key, now or in an earlier run. Built aside and renamed in, so no run sees half of
 * one. `keyNow` is asked again after a build: sources edited meanwhile may be in it, so it's this run's alone, under no key.
 * @param {string} kind
 * @param {() => string} keyNow
 * @param {(dir: string) => void | Promise<void>} build
 */
export async function kept(kind, keyNow, build, base = tmpdir()) {
  const key = keyNow();
  const root = join(base, `terno-e2e-${kind}`);
  const dir = join(root, key);
  mkdirSync(root, { recursive: true });
  if (!existsSync(dir)) {
    const scratch = mkdtempSync(join(root, "making-"));
    try {
      await build(scratch);
      if (keyNow() !== key) return scratch;
      renameSync(scratch, dir);
    } catch (error) {
      rmSync(scratch, { recursive: true, force: true });
      // two runs made it at once and the other was first: its copy is the same
      if (!existsSync(dir)) throw error;
    }
  }
  const now = new Date();
  utimesSync(dir, now, now);
  evict(root);
  return dir;
}

/** Keeps the last few used, and any used recently: another run may be reading it. */
function evict(root) {
  const used = readdirSync(root).flatMap((name) => {
    try {
      return [{ path: join(root, name), at: statSync(join(root, name)).mtimeMs }];
    } catch {
      return []; // another run evicted it meanwhile
    }
  }).sort((a, b) => b.at - a.at);
  for (const old of used.slice(KEEP)) {
    // asked again: another run may have just taken it up
    const at = statSync(old.path, { throwIfNoEntry: false })?.mtimeMs ?? Date.now();
    if (Date.now() - at > IN_USE_MS) rmSync(old.path, { recursive: true, force: true });
  }
}
