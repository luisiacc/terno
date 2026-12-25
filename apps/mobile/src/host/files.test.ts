import { describe, expect, it } from "vitest";
import { platformFiles, type DirectoryEntry, type FileEntry, type FileSystem } from "./files";

/** A file system in a map, whose writes or moves can be made to fail or pause. */
function fakeFs(fail: { write?: boolean; move?: boolean; list?: boolean } = {}, expoMove = false) {
  const files = new Map<string, Uint8Array>();
  const dirs = new Set<string>();
  const nonFiles = new Set<string>();
  const lookedUp: string[] = [];
  const deleted: string[] = [];
  let listed = 0;
  let beforeMove: (() => Promise<void>) | null = null;
  let n = 0;
  const fs: FileSystem = {
    file(path): FileEntry {
      lookedUp.push(path);
      return {
        get exists() {
          return files.has(path) || nonFiles.has(path);
        },
        bytes: async () => files.get(path)!,
        async write(bytes) {
          if (fail.write) throw new Error("disk full");
          files.set(path, bytes.slice());
        },
        async move(to, { overwrite }) {
          if (beforeMove) await beforeMove();
          if (fail.move) throw new Error("move failed");
          const target = to.path;
          if (!overwrite && files.has(target)) throw new Error("exists");
          const src = files.get(path);
          if (!src) throw new Error("missing source temp");
          // Expo's: the old file goes first, and the new one is moved in a moment later
          if (expoMove) {
            files.delete(target);
            await new Promise((resolve) => setTimeout(resolve, 5));
          }
          files.set(target, src);
          files.delete(path);
        },
        delete: () => {
          deleted.push(path);
          files.delete(path);
          nonFiles.delete(path);
        },
        path,
      };
    },
    makeDirectory: (path) => void dirs.add(path),
    listDirectory(dir): DirectoryEntry[] {
      listed++;
      if (fail.list) throw new Error("cannot list");
      const prefix = dir === "/" ? "/" : `${dir}/`;
      const out: DirectoryEntry[] = [];
      for (const path of files.keys()) {
        if (!path.startsWith(prefix)) continue;
        const rest = path.slice(prefix.length);
        if (!rest || rest.includes("/")) continue;
        out.push({ name: rest, isFile: true });
      }
      for (const path of nonFiles) {
        if (!path.startsWith(prefix)) continue;
        const rest = path.slice(prefix.length);
        if (!rest || rest.includes("/")) continue;
        out.push({ name: rest, isFile: false });
      }
      return out;
    },
    uuid: () => `0000000${++n}-uuid`,
  };
  return { fs, files, dirs, nonFiles, lookedUp, deleted, get listed() { return listed; }, setBeforeMove: (fn: (() => Promise<void>) | null) => { beforeMove = fn; } };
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

  it("plan 557: clean removes orphaned temp files matching the writer pattern and ignores unrelated or non-file entries", async () => {
    const { fs, files, nonFiles, lookedUp, deleted } = fakeFs();
    const target = "/data/terno.db.search";
    const nonFileMatch = `${target}.aabbccdd.tmp`;
    files.set(target, Uint8Array.from([1, 2, 3]));
    files.set(`${target}.deadbeef.tmp`, Uint8Array.from([9]));
    files.set(`${target}.01234567.tmp`, Uint8Array.from([9]));
    files.set(`${target}.CAFEBABE.tmp`, Uint8Array.from([9]));
    files.set("/data/other.tmp", Uint8Array.from([4]));
    files.set(`${target}.tmp`, Uint8Array.from([5]));
    files.set(`${target}.deadbeef.bak`, Uint8Array.from([6]));
    files.set(`${target}.nothex88.tmp`, Uint8Array.from([7]));
    files.set(`${target}.1234.deadbeef.tmp`, Uint8Array.from([8]));
    files.set("/data/sub/terno.db.search.deadbeef.tmp", Uint8Array.from([10]));
    nonFiles.add(nonFileMatch);

    const p = platformFiles(fs);
    await p.clean!(target);

    expect([...files.keys()].sort()).toEqual([
      "/data/other.tmp",
      "/data/sub/terno.db.search.deadbeef.tmp",
      target,
      `${target}.1234.deadbeef.tmp`,
      `${target}.deadbeef.bak`,
      `${target}.nothex88.tmp`,
      `${target}.tmp`,
    ]);
    expect(nonFiles.has(nonFileMatch)).toBe(true);
    expect(lookedUp).not.toContain(nonFileMatch);
    expect(deleted).not.toContain(nonFileMatch);
  });

  it("plan 557: clean serializes with replace on the same path and swallows listing errors", async () => {
    const f = fakeFs({}, true);
    let moveReached!: () => void;
    let releaseMove!: () => void;
    const atMove = new Promise<void>((r) => {
      moveReached = r;
    });
    f.setBeforeMove(
      () =>
        new Promise<void>((r) => {
          releaseMove = r;
          moveReached();
        }),
    );
    const p = platformFiles(f.fs);
    const replacing = p.replace("/data/terno.db.search", Uint8Array.from([4, 5]));
    // wait until replace has written its .tmp file and is paused before move()
    await atMove;
    const inFlightTmp = "/data/terno.db.search.00000001.tmp";
    expect(f.files.has(inFlightTmp)).toBe(true);

    const cleaning = p.clean!("/data/terno.db.search");
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    // clean must wait behind replace: it must neither list nor delete the in-flight temp file
    expect(f.listed).toBe(0);
    expect(f.files.has(inFlightTmp)).toBe(true);

    releaseMove();
    await Promise.all([replacing, cleaning]);
    expect(f.listed).toBe(1);
    expect([...(await p.read("/data/terno.db.search"))!]).toEqual([4, 5]);
    expect([...f.files.keys()]).toEqual(["/data/terno.db.search"]);

    const broken = fakeFs({ list: true });
    const pb = platformFiles(broken.fs);
    await expect(pb.clean!("/data/terno.db.search")).resolves.toBeUndefined();
    await pb.replace("/data/terno.db.search", Uint8Array.from([7]));
    expect([...(await pb.read("/data/terno.db.search"))!]).toEqual([7]);
  });
});
