import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { constants as fsConstants, type Dirent, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { mkdir, open, rename, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { constants, Script } from "node:vm";

/**
 * Plan 156: runs a CommonJS bundle through V8's code cache. Compiling `backend.cjs` takes about 350 ms in Electron's
 * utility process and 8 ms with the cache, and the whole launch waits for it. No code is deferred: the bundle runs at
 * once, in full. The file holds compiled code of our own bundle and nothing of the user's.
 *
 * Which cache a build may use is one rule: **a cache's file name says what it was compiled for**, this version of the app
 * and a hash of the code V8 compiles, `<version>-<sha256>.v8cache`, and its folder holds nothing else. So after an update:
 *   1. the new version looks for its own name, which the old one never wrote, so it can't read the old one's code,
 *      even if the bundle's bytes didn't change;
 *   2. everything else in the folder is deleted, before anything is compiled;
 *   3. it compiles, as a first launch does, and writes the one file of its own.
 * The version is what makes an update start clean. The hash is for two builds of one version (a local rebuild): V8
 * checks only its own version and flags and the source's length, never its content.
 *
 * The file starts with an HMAC-SHA-256 of its name and what follows, checked before V8 sees it: a release V8 doesn't
 * check its data, so one flipped byte would take the whole process down rather than be refused, and bytecode written by
 * anything but this app would run as Terno's own code, around the signature and the asar's integrity (plan 426). The key
 * is sealed in the keychain (`loadCacheKey`) and reaches the engine only as main's first message, never in its
 * arguments or environment, which other processes can read.
 */

/** More than V8 makes of any bundle here: a bigger file isn't ours. */
const MAX_BYTES = 64 * 1024 * 1024;
const CHECKSUM_BYTES = 32;
const KEY_BYTES = 32;
const checksum = (key: Buffer, name: string, data: Buffer): Buffer => createHmac("sha256", key).update(name).update("\0").update(data).digest();

const PREFIX = "(function (exports, require, module, __filename, __dirname) { ";
const SUFFIX = "\n})";

/** Only ever this folder's own entries: a link goes, and what it points to stays. What can't go is harmless: nothing reads another name. */
function deleteAllBut(dir: string, name: string): void {
  let entries: Dirent[];
  try {
    if (!lstatSync(dir).isDirectory()) {
      rmSync(dir, { force: true });
      return;
    }
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name === name && entry.isFile()) continue;
    try {
      rmSync(join(dir, entry.name), { recursive: true, force: true });
    } catch {
      // the next launch tries again
    }
  }
}

function readCache(path: string, name: string, key: Buffer): Buffer | "damaged" | undefined {
  try {
    if (statSync(path).size > MAX_BYTES) return "damaged";
    const file = readFileSync(path);
    if (file.length < CHECKSUM_BYTES) return "damaged";
    const data = file.subarray(CHECKSUM_BYTES);
    return timingSafeEqual(file.subarray(0, CHECKSUM_BYTES), checksum(key, name, data)) ? data : "damaged";
  } catch {
    return undefined;
  }
}

/** One whole file or none: a window can't read half of it, and two writers can't mix. */
function writeCache(path: string, name: string, key: Buffer, data: Buffer): void {
  const temp = `${path}.${process.pid}.tmp`;
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(temp, Buffer.concat([checksum(key, name, data), data]), { flag: "wx", mode: 0o600 });
    renameSync(temp, path);
  } catch {
    rmSync(temp, { force: true });
  }
}

export type CacheOutcome = "accepted" | "rejected" | "none";

/**
 * Runs `file`, through the cache for its own build when `cache` says where those live and which version this is. Only
 * the cache's own steps may fail quietly; the bundle runs once, outside them, so its errors stay its own. Written
 * `writeAfterMs` later, once what the first screen needs is compiled too, and only when no valid cache was used.
 */
export function runBundle(file: string, cache?: { dir: string; version: string; key: Buffer }, writeAfterMs = 2000): CacheOutcome {
  // one read: what's compiled and what names it can't come from two builds, even if an update replaces the file
  const code = PREFIX + readFileSync(file, "utf8") + SUFFIX;
  // without a whole key there's no cache: nothing is read or written
  const keyed = cache && cache.key.length === KEY_BYTES ? cache : undefined;
  const name = keyed && `${keyed.version}-${createHash("sha256").update(code).digest("hex")}.v8cache`;
  const path = keyed && name ? join(keyed.dir, name) : undefined;
  if (keyed && name) deleteAllBut(keyed.dir, name);
  const read = path && name ? readCache(path, name, keyed!.key) : undefined;
  const cachedData = read === "damaged" ? undefined : read;
  const script = new Script(code, {
    filename: file,
    // the wrapper isn't in the file: its first line keeps its own columns, for stack traces and source maps
    columnOffset: -PREFIX.length,
    cachedData,
    importModuleDynamically: constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
  });
  const outcome: CacheOutcome = read === "damaged" ? "rejected" : !cachedData ? "none" : script.cachedDataRejected === false ? "accepted" : "rejected";
  if (outcome !== "accepted" && path && name) {
    setTimeout(() => {
      try {
        writeCache(path, name, keyed!.key, script.createCachedData());
      } catch {
        // the next launch compiles, as this one did
      }
    }, writeAfterMs).unref();
  }
  const run = script.runInThisContext() as (e: unknown, r: NodeJS.Require, m: { exports: unknown }, f: string, d: string) => void;
  const module = { exports: {} };
  run.call(module.exports, module.exports, createRequire(file), module, file, dirname(file));
  return outcome;
}

/**
 * Main's side: where a backend's cache lives, and this app's version. A backend that dies without being asked starts
 * again with none, and so does every later one this session (a Retry too, and however long it ran: the restart policy's
 * count resets), so bad bytecode can't keep the mail engine down. The next launch writes a new one.
 */
export class EngineCache {
  private off = false;
  private readonly dir: string;
  private readonly version: string;
  /** plan 426: the cache's key, once main has it (none: no cache, the engine compiles) */
  key: Buffer | null = null;
  constructor(dir: string, version: string) {
    this.dir = dir;
    this.version = version;
  }
  args(): string[] {
    return this.off || !this.key ? [] : [this.dir, this.version];
  }
  /** main's first message to an engine forked with `args()`: the key, which only it may know */
  message(): { type: "code-cache-key"; key: string } | null {
    return this.off || !this.key ? null : { type: "code-cache-key", key: this.key.toString("base64") };
  }
  crashed(): void {
    this.off = true;
    try {
      rmSync(this.dir, { recursive: true, force: true });
    } catch {
      // off for this session anyway; a new launch that fails on it ends up here again
    }
  }
}

/** What main uses of Electron's safeStorage for the cache's key (the async API). */
export interface CacheKeyStorage {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(plain: string): Promise<Buffer>;
  /** `shouldReEncrypt`: it opened only through a fallback (an older or a public key), so anyone could have sealed it */
  decryptStringAsync(blob: Buffer): Promise<{ result: string; shouldReEncrypt?: boolean }>;
  /** Linux only: what seals (`basic_text`: a fixed key anyone has) */
  getSelectedStorageBackend?(): string;
}

/** a sealed key is a few hundred bytes: anything larger, or not a plain file, isn't one */
const SEALED_MAX_BYTES = 4096;

/** the sealed key as written, or null (none, too large, not a regular file: never a FIFO or a link to wait on) */
async function readSealed(path: string): Promise<Buffer | null> {
  try {
    const file = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0));
    try {
      const st = await file.stat();
      return st.isFile() && st.size <= SEALED_MAX_BYTES ? await file.readFile() : null;
    } finally {
      await file.close();
    }
  } catch {
    return null;
  }
}

/** seals a new key at `path`: a fresh temporary file of its own (never one already there), then renamed over */
async function sealKey(path: string, storage: CacheKeyStorage, key: Buffer): Promise<boolean> {
  const temp = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(temp, await storage.encryptStringAsync(key.toString("hex")), { mode: 0o600, flag: "wx" });
    await rename(temp, path);
    return true;
  } catch {
    await rm(temp, { force: true }).catch(() => {});
    return false;
  }
}

/**
 * Plan 426: the code cache's key, sealed in the keychain at `path` (beside the cache's folder, which keeps only its one
 * file). One that's missing or doesn't open is made again and used at once, while it's sealed (`sealed`): the old cache
 * then fails its check and is compiled anew, as a first launch's. Null without a keychain, or with one whose key anyone
 * has (Linux's basic_text): no cache at all.
 */
export async function loadCacheKey(path: string, storage: CacheKeyStorage): Promise<{ key: Buffer; sealed: Promise<boolean> } | null> {
  try {
    if (!(await storage.isAsyncEncryptionAvailable())) return null;
    const backend = process.platform === "linux" ? storage.getSelectedStorageBackend?.() : undefined;
    if (backend === "basic_text" || backend === "unknown") return null;
  } catch {
    return null;
  }
  const blob = await readSealed(path);
  if (blob) {
    try {
      const opened = await storage.decryptStringAsync(blob);
      const key = Buffer.from(opened.result, "hex");
      // plan 426 (Codex's critique): one that didn't open with this keychain's own key isn't proof Terno made it
      if (key.length === KEY_BYTES && !opened.shouldReEncrypt) return { key, sealed: Promise.resolve(true) };
    } catch {
      // it doesn't open: a new one
    }
  }
  // (a first launch's engine needn't wait for the keychain to seal it: the cache it writes is checked under it)
  const key = randomBytes(KEY_BYTES);
  return { key, sealed: sealKey(path, storage, key) };
}
