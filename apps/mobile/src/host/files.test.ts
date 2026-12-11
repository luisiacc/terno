import { describe, expect, it } from "vitest";
import { platformFiles, type FileEntry, type FileSystem } from "./files";

/** A file system in a map, whose writes or moves can be made to fail. */
function fakeFs(fail: { write?: boolean; move?: boolean } = {}, expoMove = false) {
  const files = new Map<string, Uint8Array>();
  const dirs = new Set<string>();
  let n = 0;
  const fs: FileSystem = {
    file(path): FileEntry {
      return {
        get exists() {
          return files.has(path);
        },
        bytes: async () => files.get(path)!,
        async write(bytes) {
          if (fail.write) throw new Error("disk full");
          files.set(path, bytes.slice());
        },
        async move(to, { overwrite }) {
          if (fail.move) throw new Error("move failed");
          const target = to.path;
          if (!overwrite && files.has(target)) throw new Error("exists");
          // Expo's: the old file goes first, and the new one is moved in a moment later
          if (expoMove) {
            files.delete(target);
            await new Promise((resolve) => setTimeout(resolve, 5));
          }
          files.set(target, files.get(path)!);
          files.delete(path);
        },
        delete: () => void files.delete(path),
        path,
      };
    },
    makeDirectory: (path) => void dirs.add(path),
    uuid: () => `0000000${++n}-uuid`,
  };
  return { fs, files, dirs };
}

describe("plan 376: the phone's cache files", () => {
  it("reads nothing for a missing file, then what was written, replaced whole", async () => {
    const { fs, files, dirs } = fakeFs();
    const p = platformFiles(fs);
    expect(await p.read("/data/terno.db.search")).toBeNull();
    await p.replace("/data/terno.db.search", Uint8Array.from([1, 2]));
    await p.replace("/data/terno.db.search", Uint8Array.from([3]));
    expect([...(await p.read("/data/terno.db.search"))!]).toEqual([3]);
    expect([...files.keys()]).toEqual(["/data/terno.db.search"]);
    expect(dirs.has("/data")).toBe(true);
    await p.remove("/data/terno.db.search");
    await p.remove("/data/terno.db.search");
    expect(await p.read("/data/terno.db.search")).toBeNull();
  });

  it("a failed replace keeps the old bytes and leaves no temporary file", async () => {
    const ok = fakeFs();
    await platformFiles(ok.fs).replace("/d/f", Uint8Array.from([1]));
    for (const fail of [{ write: true }, { move: true }]) {
      const broken = fakeFs(fail);
      broken.files.set("/d/f", Uint8Array.from([1]));
      await expect(platformFiles(broken.fs).replace("/d/f", Uint8Array.from([2]))).rejects.toThrow();
      expect([...broken.files.keys()]).toEqual(["/d/f"]);
      expect([...broken.files.get("/d/f")!]).toEqual([1]);
    }
  });

  it("Astra's review of step 3 (5): a read while a replace moves the file in (Expo deletes the old one first) waits for it", async () => {
    const { fs, files } = fakeFs({}, true);
    files.set("/d/f", Uint8Array.from([1]));
    const p = platformFiles(fs);
    const replacing = p.replace("/d/f", Uint8Array.from([2]));
    await new Promise((resolve) => setTimeout(resolve, 1));
    const read = await p.read("/d/f");
    await replacing;
    expect([...read!]).toEqual([2]);
  });

  it("a failed call doesn't stop the next on the same path", async () => {
    const broken = fakeFs({ write: true });
    const p = platformFiles(broken.fs);
    const failing = p.replace("/d/f", Uint8Array.from([2]));
    const reading = p.read("/d/f");
    await expect(failing).rejects.toThrow("disk full");
    expect(await reading).toBeNull();
  });
});
