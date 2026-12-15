import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { afterAll, describe, expect, it, vi } from "vitest";
import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENT_COUNT } from "@terno/core";

vi.mock("electron", () => ({ clipboard: {}, ipcMain: {} }));
const { BATCH_MS, ClipboardFiles, GRANT_MS, LIST_WAIT_MS, MAX_BATCHES, filenamesFromPlist, pasteKey, readBounded, typeOf } = await import("./clipboard-files");
type BoundedRead = import("./clipboard-files").BoundedRead;

const plist = (...paths: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<array>\n${paths.map((p) => `\t<string>${p}</string>`).join("\n")}\n</array>\n</plist>\n`;

const PAGE = 7;

function setup(o: { list?: string | null | (() => Promise<string | null>); files?: Record<string, BoundedRead | string> } = {}) {
  let now = 1_000;
  const reads: string[] = [];
  const listed = vi.fn(typeof o.list === "function" ? o.list : async () => (o.list === undefined ? plist(...Object.keys(o.files ?? {})) : o.list as string | null));
  const cf = new ClipboardFiles({
    fileList: listed,
    read: async (path) => {
      reads.push(path);
      const f = o.files?.[path];
      if (f === undefined) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      if (typeof f === "string") throw Object.assign(new Error(f), { code: f });
      return f;
    },
    now: () => now,
  });
  return { cf, reads, listed, advance: (ms: number) => void (now += ms) };
}
const file = (...b: number[]): BoundedRead => ({ kind: "file", bytes: new Uint8Array(b) });

describe("filenamesFromPlist (plan 468)", () => {
  it("reads every path, unescaping names", () => {
    expect(filenamesFromPlist(plist("/Users/a/Desktop/Q3 &amp; Q4.pdf", "/Users/a/notes &lt;draft&gt;.txt", "/Users/a/caf&#233;.png"))).toEqual([
      "/Users/a/Desktop/Q3 & Q4.pdf",
      "/Users/a/notes <draft>.txt",
      "/Users/a/café.png",
    ]);
    expect(filenamesFromPlist(plist())).toEqual([]);
  });
  it("refuses anything that isn't exactly such a list", () => {
    expect(filenamesFromPlist("report.pdf")).toBeNull();
    expect(filenamesFromPlist(plist("relative/name.txt"))).toBeNull();
    expect(filenamesFromPlist(plist("/a.txt").replace("<array>", "<dict><key>x</key><array>"))).toBeNull();
    expect(filenamesFromPlist(plist("/a.txt") + "<string>/etc/passwd</string>")).toBeNull();
    expect(filenamesFromPlist(plist("/a.txt", "/"))).toBeNull();
    expect(filenamesFromPlist(plist(`/${"a".repeat(1 << 20)}`))).toBeNull();
  });
});

describe("typeOf (plan 468)", () => {
  it("gives a browser's type by extension, else nothing", () => {
    expect(typeOf("Photo.JPG")).toBe("image/jpeg");
    expect(typeOf("report.pdf")).toBe("application/pdf");
    expect(typeOf("Makefile")).toBe("");
    expect(typeOf(".hidden")).toBe("");
  });
});

describe("pasteKey (plan 468)", () => {
  const key = (o: Partial<Electron.Input>) => ({ type: "keyDown", key: "v", meta: false, control: false, ...o }) as Electron.Input;
  it("is ⌘V on macOS (with ⇧ or ⌥ too) and Ctrl+V elsewhere, on key down only", () => {
    expect(pasteKey(key({ meta: true }), "darwin")).toBe(true);
    expect(pasteKey(key({ meta: true, key: "V" }), "darwin")).toBe(true);
    expect(pasteKey(key({ control: true }), "darwin")).toBe(false);
    expect(pasteKey(key({ meta: true, type: "keyUp" }), "darwin")).toBe(false);
    expect(pasteKey(key({ meta: true, key: "c" }), "darwin")).toBe(false);
    expect(pasteKey(key({ control: true }), "win32")).toBe(true);
  });
});

describe("ClipboardFiles (plan 468)", () => {
  it("lists nothing without a paste the user just made in that page", async () => {
    const { cf, listed, advance } = setup({ files: { "/u/a.pdf": file(1) } });
    expect(await cf.list(PAGE)).toEqual({ snapshot: 0, files: [] });
    expect(listed).not.toHaveBeenCalled();
    cf.grant(PAGE + 1, true);
    expect(await cf.list(PAGE)).toEqual({ snapshot: 0, files: [] });
    cf.grant(PAGE, true);
    advance(GRANT_MS + 1);
    expect(await cf.list(PAGE)).toEqual({ snapshot: 0, files: [] });
  });

  it("lists a paste's files by name and type, never a path, once per paste", async () => {
    const { cf } = setup({ files: { "/u/Desktop/a.pdf": file(1), "/u/b.png": file(2) } });
    cf.grant(PAGE, true);
    const listing = await cf.list(PAGE);
    expect(listing).toMatchObject({ files: [{ name: "a.pdf", type: "application/pdf" }, { name: "b.png", type: "image/png" }] });
    expect(JSON.stringify(listing)).not.toContain("/u/");
    expect(await cf.list(PAGE)).toEqual({ snapshot: 0, files: [] });
  });

  it("reads the clipboard at the keystroke, before the page asks", async () => {
    const { cf, listed } = setup({ files: { "/u/a.pdf": file(1) } });
    cf.grant(PAGE, true);
    expect(listed).toHaveBeenCalledTimes(1);
  });

  it("is none for a clipboard without files, and the page pastes as before", async () => {
    const { cf } = setup({ list: null });
    cf.grant(PAGE, true);
    expect(await cf.list(PAGE)).toEqual({ snapshot: 0, files: [] });
  });

  it("says a list it can't read, or one past what a message carries, rather than nothing", async () => {
    const broken = setup({ list: "<plist>junk" });
    broken.cf.grant(PAGE, true);
    expect(await broken.cf.list(PAGE)).toEqual({ error: "unreadable" });
    const failing = setup({ list: async () => { throw new Error("pasteboard"); } });
    failing.cf.grant(PAGE, true);
    expect(await failing.cf.list(PAGE)).toEqual({ error: "unreadable" });
    const many = Array.from({ length: MAX_ATTACHMENT_COUNT + 1 }, (_, i) => `/u/${i}.txt`);
    const lots = setup({ list: plist(...many) });
    lots.cf.grant(PAGE, true);
    expect(await lots.cf.list(PAGE)).toEqual({ error: "too-many", count: MAX_ATTACHMENT_COUNT + 1 });
  });

  it("waits a bounded time for the clipboard: past it, the page's own paste", async () => {
    vi.useFakeTimers();
    try {
      const { cf } = setup({ list: () => new Promise(() => {}) });
      cf.grant(PAGE, true);
      const listing = cf.list(PAGE);
      await vi.advanceTimersByTimeAsync(LIST_WAIT_MS);
      expect(await listing).toEqual({ snapshot: 0, files: [] });
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads a listed file with its type, as its own bytes", async () => {
    const pooled = new Uint8Array(new ArrayBuffer(16), 4, 3);
    pooled.set([7, 8, 9]);
    const { cf } = setup({ files: { "/u/a.png": { kind: "file", bytes: pooled } } });
    cf.grant(PAGE, true);
    const { snapshot } = (await cf.list(PAGE)) as { snapshot: number };
    const r = await cf.read(PAGE, snapshot, 0);
    expect(r).toMatchObject({ status: "ok", name: "a.png", type: "image/png" });
    expect([...new Uint8Array((r as { bytes: ArrayBuffer }).bytes)]).toEqual([7, 8, 9]);
  });

  it("says a folder, a missing file, one it may not read, one too big and anything else apart", async () => {
    const { cf } = setup({
      list: plist("/u/Folder", "/u/gone.txt", "/u/Desktop/secret.txt", "/u/movie.mov", "/u/pipe", "/u/odd"),
      files: { "/u/Folder": { kind: "folder" }, "/u/Desktop/secret.txt": "EPERM", "/u/movie.mov": { kind: "too-large", size: MAX_ATTACHMENT_BYTES + 1 }, "/u/pipe": { kind: "other" }, "/u/odd": "EIO" },
    });
    cf.grant(PAGE, true);
    const { snapshot } = (await cf.list(PAGE)) as { snapshot: number };
    const all = await Promise.all([0, 1, 2, 3, 4, 5].map((i) => cf.read(PAGE, snapshot, i)));
    expect(all).toEqual([
      { status: "folder", name: "Folder" },
      { status: "gone", name: "gone.txt" },
      { status: "denied", name: "secret.txt" },
      { status: "too-large", name: "movie.mov", size: MAX_ATTACHMENT_BYTES + 1 },
      { status: "failed", name: "pipe" },
      { status: "failed", name: "odd" },
    ]);
  });

  it("reads only its own page's recent pastes, each while it is read, and nothing once the page has gone", async () => {
    const { cf, reads, advance } = setup({ files: { "/u/a.txt": file(1), "/u/b.txt": file(2) } });
    cf.grant(PAGE, true);
    const first = (await cf.list(PAGE)) as { snapshot: number };
    // a second paste while the first is still being read: both stay readable (Codex review)
    cf.grant(PAGE, true);
    const second = (await cf.list(PAGE)) as { snapshot: number };
    expect(second.snapshot).not.toBe(first.snapshot);
    expect(await cf.read(PAGE + 1, second.snapshot, 0)).toBeNull();
    for (const index of [2, -1, 0.5, "0"]) expect(await cf.read(PAGE, second.snapshot, index)).toBeNull();
    expect(await cf.read(PAGE, String(second.snapshot), 0)).toBeNull();
    expect(await cf.read(PAGE, 999, 0)).toBeNull();
    expect(reads).toEqual([]);
    expect(await cf.read(PAGE, first.snapshot, 1)).toMatchObject({ status: "ok", name: "b.txt" });
    expect(await cf.read(PAGE, second.snapshot, 0)).toMatchObject({ status: "ok", name: "a.txt" });
    advance(BATCH_MS + 1);
    expect(await cf.read(PAGE, second.snapshot, 0)).toBeNull();
    cf.grant(PAGE, true);
    const again = (await cf.list(PAGE)) as { snapshot: number };
    cf.forget(PAGE);
    expect(await cf.read(PAGE, again.snapshot, 0)).toBeNull();
  });

  it("keeps a bounded number of a page's pastes", async () => {
    const { cf } = setup({ files: { "/u/a.txt": file(1) } });
    const snapshots: number[] = [];
    for (let i = 0; i <= MAX_BATCHES; i++) {
      cf.grant(PAGE, true);
      snapshots.push(((await cf.list(PAGE)) as { snapshot: number }).snapshot);
    }
    expect(await cf.read(PAGE, snapshots[0], 0)).toBeNull();
    expect(await cf.read(PAGE, snapshots.at(-1), 0)).toMatchObject({ status: "ok" });
  });

  it("the Edit menu closing reads nothing until a paste asks (another choice reads nothing)", async () => {
    const { cf, listed, advance } = setup({ files: { "/u/a.txt": file(1) } });
    cf.grant(PAGE, false);
    expect(listed).not.toHaveBeenCalled();
    advance(GRANT_MS + 1);
    expect(await cf.list(PAGE)).toEqual({ snapshot: 0, files: [] });
    expect(listed).not.toHaveBeenCalled();
    cf.grant(PAGE, false);
    expect(await cf.list(PAGE)).toMatchObject({ files: [{ name: "a.txt" }] });
    expect(listed).toHaveBeenCalledTimes(1);
  });
});

describe("readBounded (plan 468)", () => {
  const dir = mkdtempSync(join(tmpdir(), "terno-paste-"));
  afterAll(() => { try { chmodSync(join(dir, "secret.txt"), 0o600); } catch { /* not made */ } rmSync(dir, { recursive: true, force: true }); });

  it("reads a regular file's bytes", async () => {
    writeFileSync(join(dir, "a.txt"), "hello");
    const r = await readBounded(join(dir, "a.txt"), 100);
    expect(r.kind).toBe("file");
    expect(Buffer.from((r as { bytes: Uint8Array }).bytes).toString()).toBe("hello");
  });

  it("refuses a file cut short while it is read (never attached as if whole)", async () => {
    const { open } = await import("node:fs/promises");
    writeFileSync(join(dir, "short.bin"), Buffer.alloc(10));
    // truncated between its stat and its read: the read stops after 4 of its 10 bytes
    const cut = (async (...args: Parameters<typeof open>) => {
      const handle = await open(...args);
      const read = handle.read.bind(handle) as (b: Uint8Array, o: number, l: number, p: number) => Promise<{ bytesRead: number }>;
      let calls = 0;
      Object.assign(handle, { read: async (b: Uint8Array, o: number, l: number, p: number) => (calls++ ? { bytesRead: 0, buffer: b } : read(b, o, Math.min(l, 4), p)) });
      return handle;
    }) as typeof open;
    expect(await readBounded(join(dir, "short.bin"), 100, cut)).toEqual({ kind: "other" });
    expect((await readBounded(join(dir, "short.bin"), 100)).kind).toBe("file");
  });

  it("never reads past the limit", async () => {
    writeFileSync(join(dir, "big.bin"), Buffer.alloc(101));
    expect(await readBounded(join(dir, "big.bin"), 100)).toEqual({ kind: "too-large", size: 101 });
  });

  it("says a folder, and doesn't wait on a named pipe", async () => {
    mkdirSync(join(dir, "Folder"));
    expect(await readBounded(join(dir, "Folder"), 100)).toEqual({ kind: "folder" });
    execFileSync("mkfifo", [join(dir, "pipe")]);
    expect(await readBounded(join(dir, "pipe"), 100)).toEqual({ kind: "other" });
  });

  it("throws the system's error for a file it may not read, or one that's gone", async () => {
    writeFileSync(join(dir, "secret.txt"), "s");
    chmodSync(join(dir, "secret.txt"), 0);
    await expect(readBounded(join(dir, "secret.txt"), 100)).rejects.toMatchObject({ code: "EACCES" });
    await expect(readBounded(join(dir, "nothing.txt"), 100)).rejects.toMatchObject({ code: "ENOENT" });
  });
});
