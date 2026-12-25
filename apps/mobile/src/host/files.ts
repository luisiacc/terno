import type { PlatformFiles } from "@terno/store";

/** The few file calls the engine's caches need, as expo-file-system's File gives them (a fake under Node). */
export interface FileEntry {
  /** its absolute path */
  readonly path: string;
  readonly exists: boolean;
  bytes(): Promise<Uint8Array>;
  write(bytes: Uint8Array): Promise<void> | void;
  /** moves it to `to`'s path */
  move(to: FileEntry, options: { overwrite: boolean }): Promise<void>;
  delete(): void;
}

export interface DirectoryEntry {
  readonly name: string;
  /** true for a non-directory file entry (on hosts with lstat, regular files only) */
  readonly isFile: boolean;
}

export interface FileSystem {
  /** the entry at an absolute path */
  file(path: string): FileEntry;
  /** makes a directory and its parents; nothing if it's there */
  makeDirectory(path: string): void;
  /** direct entries in a directory (empty if it doesn't exist) */
  listDirectory?(path: string): readonly DirectoryEntry[];
  uuid(): string;
}

const parent = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";
const base = (path: string) => {
  const i = path.lastIndexOf("/");
  return i >= 0 ? path.slice(i + 1) : path;
};
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Plan 376 §4: `Platform.files` on the phone, for caches beside the database (the instant search's snapshot). A replace
 * writes a temporary file in the same directory and moves it over the old one; it isn't synced, as on the desktop
 * (`nodeFiles`): these caches are verified and rebuilt.
 *
 * Expo's move over a file deletes it first (on iOS and on Android), so the swap isn't one step: the calls on a path run
 * one after another here, and a read never falls between the delete and the move (Astra's review of step 3, 5). A move
 * that fails between the two loses the old cache, which costs a rebuild, never mail.
 */
export function platformFiles(fs: FileSystem): PlatformFiles {
  const queues = new Map<string, Promise<unknown>>();
  /** `work` after every earlier call on `path`, whatever became of them */
  const serially = <T>(path: string, work: () => Promise<T>): Promise<T> => {
    const run = (queues.get(path) ?? Promise.resolve()).then(work, work);
    const settled = run.catch(() => {});
    queues.set(path, settled);
    void settled.then(() => {
      if (queues.get(path) === settled) queues.delete(path);
    });
    return run;
  };
  return {
    read: (path) =>
      serially(path, async () => {
        const f = fs.file(path);
        return f.exists ? f.bytes() : null;
      }),
    replace: (path, bytes) =>
      serially(path, async () => {
        fs.makeDirectory(parent(path));
        const tmp = fs.file(`${path}.${fs.uuid().slice(0, 8)}.tmp`);
        try {
          await tmp.write(bytes);
          await tmp.move(fs.file(path), { overwrite: true });
        } catch (error) {
          if (tmp.exists) tmp.delete();
          throw error;
        }
      }),
    remove: (path) =>
      serially(path, async () => {
        const f = fs.file(path);
        if (f.exists) f.delete();
      }),
    // plan 557: mobile is single-process and serially(path) prevents any concurrent replace(path)
    clean: (path) =>
      serially(path, async () => {
        if (!fs.listDirectory || !path || path.endsWith("/")) return;
        const name = base(path);
        if (!name) return;
        const dir = parent(path);
        const pattern = new RegExp(`^${escapeRegExp(name)}\\.[0-9a-fA-F]{8}\\.tmp$`);
        let entries: readonly DirectoryEntry[];
        try {
          entries = fs.listDirectory(dir);
        } catch {
          return;
        }
        for (const entry of entries) {
          if (!entry.isFile || !pattern.test(entry.name)) continue;
          try {
            const f = fs.file(`${path}${entry.name.slice(name.length)}`);
            if (f.exists) f.delete();
          } catch {
            // ignore vanished or unreadable temp files
          }
        }
      }),
  };
}
