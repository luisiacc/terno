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

export interface FileSystem {
  /** the entry at an absolute path */
  file(path: string): FileEntry;
  /** makes a directory and its parents; nothing if it's there */
  makeDirectory(path: string): void;
  uuid(): string;
}

const parent = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";

/**
 * Plan 376 §4: `Platform.files` on the phone, for caches beside the database (the instant search's snapshot). A replace
 * writes a temporary file in the same directory and moves it over the old one, so a reader sees the old bytes or the
 * new, never a mix; it isn't synced, as on the desktop (`nodeFiles`): these caches are verified and rebuilt.
 */
export function platformFiles(fs: FileSystem): PlatformFiles {
  return {
    async read(path) {
      const f = fs.file(path);
      return f.exists ? f.bytes() : null;
    },
    async replace(path, bytes) {
      fs.makeDirectory(parent(path));
      const tmp = fs.file(`${path}.${fs.uuid().slice(0, 8)}.tmp`);
      try {
        await tmp.write(bytes);
        await tmp.move(fs.file(path), { overwrite: true });
      } catch (error) {
        if (tmp.exists) tmp.delete();
        throw error;
      }
    },
    async remove(path) {
      const f = fs.file(path);
      if (f.exists) f.delete();
    },
  };
}
