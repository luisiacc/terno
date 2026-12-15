/**
 * Plan 468: the files a Finder copy holds, pasted into a draft. Chromium hands the page only the first file, and none
 * when it can't read them (it offers their name as text and their icon instead), so main reads the clipboard's file
 * list and the files. Only for a paste the user made (⌘V, or the Edit menu just used), in that window, and the page sees
 * names and types under a snapshot id, never a path: it reads only what the clipboard held at that paste.
 */
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { basename } from "node:path";
import { clipboard, ipcMain, type IpcMainEvent, type IpcMainInvokeEvent, type Menu, type WebContents } from "electron";
import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENT_COUNT } from "@terno/core";

/** macOS bridges every item's public.file-url into this one list of paths (a property list) */
const FILENAMES = 'electron application/osclipboard;format="NSFilenamesPboardType"';
/** from the keystroke (or the menu closing) to the page's paste event */
export const GRANT_MS = 2_000;
/** how long the page's paste waits for the clipboard's list: past it, the paste is the page's own, as before */
export const LIST_WAIT_MS = 500;
/** a pasted batch stays readable this long (macOS may ask for folder access first) */
export const BATCH_MS = 10 * 60_000;
/** a page's batches still being read (pastes in a row): the oldest beyond this goes */
export const MAX_BATCHES = 8;
const MAX_LIST_CHARS = 1 << 20;

export type ClipboardListing =
  | { snapshot: number; files: { name: string; type: string }[] }
  /** the clipboard holds files Terno couldn't list (a list it can't read, or more files than a message carries) */
  | { error: "unreadable" }
  | { error: "too-many"; count: number };

export type ClipboardFileRead =
  | { status: "ok"; name: string; type: string; bytes: ArrayBuffer }
  | { status: "folder" | "gone" | "denied" | "failed"; name: string }
  | { status: "too-large"; name: string; size: number };

export type BoundedRead = { kind: "file"; bytes: Uint8Array } | { kind: "folder" } | { kind: "other" } | { kind: "too-large"; size: number };

export interface ClipboardFilesDeps {
  /** NSFilenamesPboardType's property list, or null when the clipboard holds no files */
  fileList(): Promise<string | null>;
  read(path: string, limit: number): Promise<BoundedRead>;
  now(): number;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
  if (e[0] !== "#") return ENTITIES[e] ?? m;
  const code = e[1]!.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
});
const PLIST = /^<\?xml version="1\.0" encoding="UTF-8"\?>\s*<!DOCTYPE plist PUBLIC "-\/\/Apple\/\/DTD PLIST 1\.0\/\/EN" "http:\/\/www\.apple\.com\/DTDs\/PropertyList-1\.0\.dtd">\s*<plist version="1\.0">\s*(?:<array>((?:\s*<string>[^<]*<\/string>)*)\s*<\/array>|<array\/>)\s*<\/plist>\s*$/;

/** The absolute paths of NSFilenamesPboardType's property list; null for anything that isn't exactly such a list. */
export function filenamesFromPlist(xml: string): string[] | null {
  if (xml.length > MAX_LIST_CHARS) return null;
  const m = PLIST.exec(xml);
  if (!m) return null;
  const paths = [...(m[1] ?? "").matchAll(/<string>([^<]*)<\/string>/g)].map((s) => decode(s[1]!));
  return paths.every((p) => p.startsWith("/") && !p.includes("\0") && basename(p) !== "") ? paths : null;
}

/** The type a browser gives a file of this name (the common ones; else "", stored as application/octet-stream). */
const TYPES: ReadonlyMap<string, string> = new Map([
  ["png", "image/png"], ["jpg", "image/jpeg"], ["jpeg", "image/jpeg"], ["gif", "image/gif"], ["webp", "image/webp"],
  ["heic", "image/heic"], ["heif", "image/heif"], ["tif", "image/tiff"], ["tiff", "image/tiff"], ["bmp", "image/bmp"],
  ["svg", "image/svg+xml"], ["pdf", "application/pdf"], ["txt", "text/plain"], ["md", "text/markdown"], ["csv", "text/csv"],
  ["rtf", "application/rtf"], ["html", "text/html"], ["htm", "text/html"], ["json", "application/json"], ["xml", "application/xml"],
  ["ics", "text/calendar"], ["vcf", "text/vcard"], ["zip", "application/zip"], ["gz", "application/gzip"],
  ["doc", "application/msword"], ["docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  ["xls", "application/vnd.ms-excel"], ["xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  ["ppt", "application/vnd.ms-powerpoint"], ["pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
  ["mp3", "audio/mpeg"], ["m4a", "audio/mp4"], ["wav", "audio/wav"], ["mp4", "video/mp4"], ["mov", "video/quicktime"],
]);
export const typeOf = (name: string): string => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? (TYPES.get(name.slice(dot + 1).toLowerCase()) ?? "") : "";
};

/**
 * A file's bytes, from the handle opened (never a second lookup of the path), never past `limit`. Opened without
 * blocking (a named pipe would wait for a writer), and only a regular file is read.
 */
export async function readBounded(path: string, limit: number, openFile: typeof open = open): Promise<BoundedRead> {
  const fh = await openFile(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const s = await fh.stat();
    if (s.isDirectory()) return { kind: "folder" };
    if (!s.isFile()) return { kind: "other" };
    if (s.size > limit) return { kind: "too-large", size: s.size };
    // one byte more than it said: a file growing meanwhile is caught, still within the limit's reach
    const buf = new Uint8Array(s.size + 1);
    let n = 0;
    while (n < buf.length) {
      const { bytesRead } = await fh.read(buf, n, buf.length - n, n);
      if (!bytesRead) break;
      n += bytesRead;
    }
    // changed while read (grown, or cut short): never part of a file attached as if whole
    if (n !== s.size) return { kind: "other" };
    return { kind: "file", bytes: buf.subarray(0, n) };
  } finally {
    await fh.close();
  }
}

type Listed = { paths: string[] } | { error: "unreadable" };

export class ClipboardFiles {
  /** per window's page: a paste the user just made, its clipboard list read (from the keystroke on, or when asked) */
  private readonly grants = new Map<number, { at: number; listed: () => Promise<Listed> }>();
  /** per window's page: the files of its recent pastes, by snapshot */
  private readonly batches = new Map<number, Map<number, { at: number; paths: string[] }>>();
  private next = 1;

  constructor(private readonly deps: ClipboardFilesDeps) {}

  /**
   * The user pasted (⌘V, `early`: the clipboard's list is read now, for the page's paste event to come) or may have
   * (the Edit menu closed: read only if a paste carrying files asks).
   */
  grant(page: number, early: boolean): void {
    let listing: Promise<Listed> | null = null;
    const listed = () => (listing ??= this.deps.fileList().then(
      (xml): Listed => {
        if (xml === null) return { paths: [] };
        const paths = filenamesFromPlist(xml);
        return paths ? { paths } : { error: "unreadable" };
      },
      (): Listed => ({ error: "unreadable" }),
    ));
    if (early) void listed();
    this.grants.set(page, { at: this.deps.now(), listed });
  }

  /** The page went (navigated, closed): nothing of it stays readable. */
  forget(page: number): void {
    this.grants.delete(page);
    this.batches.delete(page);
  }

  /** The files of the paste the user just made in this page; none without one (the page's own paste then). */
  async list(page: number): Promise<ClipboardListing> {
    const none = { snapshot: 0, files: [] };
    const grant = this.grants.get(page);
    this.grants.delete(page);
    if (!grant || this.deps.now() - grant.at > GRANT_MS) return none;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), LIST_WAIT_MS); });
    const listed = await Promise.race([grant.listed(), late]).finally(() => clearTimeout(timer));
    if (!listed) return none;
    if ("error" in listed) return listed;
    if (!listed.paths.length) return none;
    if (listed.paths.length > MAX_ATTACHMENT_COUNT) return { error: "too-many", count: listed.paths.length };
    const snapshot = this.next++;
    const mine = this.batches.get(page) ?? new Map<number, { at: number; paths: string[] }>();
    mine.set(snapshot, { at: this.deps.now(), paths: listed.paths });
    for (const old of mine.keys()) if (mine.size > MAX_BATCHES) mine.delete(old);
    this.batches.set(page, mine);
    return { snapshot, files: listed.paths.map((p) => ({ name: basename(p), type: typeOf(basename(p)) })) };
  }

  /** One file of one of this page's recent pastes: what it is, and its bytes when mail can carry it. Null: not one of them. */
  async read(page: number, snapshot: unknown, index: unknown): Promise<ClipboardFileRead | null> {
    const batch = typeof snapshot === "number" ? this.batches.get(page)?.get(snapshot) : undefined;
    if (!batch) return null;
    if (this.deps.now() - batch.at > BATCH_MS) {
      this.batches.get(page)!.delete(snapshot as number);
      return null;
    }
    if (typeof index !== "number" || !Number.isInteger(index)) return null;
    const path = batch.paths[index];
    if (path === undefined) return null;
    const name = basename(path);
    try {
      const r = await this.deps.read(path, MAX_ATTACHMENT_BYTES);
      if (r.kind === "folder") return { status: "folder", name };
      if (r.kind === "too-large") return { status: "too-large", name, size: r.size };
      if (r.kind === "other") return { status: "failed", name };
      const bytes = r.bytes.buffer.slice(r.bytes.byteOffset, r.bytes.byteOffset + r.bytes.byteLength) as ArrayBuffer;
      return { status: "ok", name, type: typeOf(name), bytes };
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      return { status: code === "ENOENT" || code === "ENOTDIR" ? "gone" : code === "EPERM" || code === "EACCES" ? "denied" : "failed", name };
    }
  }
}

/** The clipboard's file list (macOS only: elsewhere Chromium hands the page the files itself). */
async function fileList(): Promise<string | null> {
  if (process.platform !== "darwin" || !(await clipboard.has(FILENAMES))) return null;
  for (const item of await clipboard.read()) {
    if (item.types.includes(FILENAMES)) return (await item.getType(FILENAMES)).text();
  }
  return null;
}

/** ⌘V (⇧⌘V, ⌥⇧⌘V): a paste the user makes; Ctrl on Windows and Linux */
export const pasteKey = (input: Pick<Electron.Input, "type" | "key" | "meta" | "control">, platform: NodeJS.Platform): boolean =>
  input.type === "keyDown" && input.key.toLowerCase() === "v" && (platform === "darwin" ? input.meta : input.control);

export interface ClipboardFilesHost {
  /** a window's page: pastes there can be its files */
  watch(contents: WebContents): void;
  /** the app menu: its Edit menu's Paste is a paste the user makes too */
  watchMenu(menu: Menu): void;
}

export function registerClipboardFiles(deps: { trusted(event: IpcMainEvent | IpcMainInvokeEvent): boolean }): ClipboardFilesHost {
  const files = new ClipboardFiles({ fileList, read: (path, limit) => readBounded(path, limit), now: Date.now });
  let focused: WebContents | null = null;
  // sync: the page decides within its paste event whether the paste is these files (only for a paste carrying files)
  ipcMain.on("terno:clipboard-files", (event) => {
    if (!deps.trusted(event)) return void (event.returnValue = { snapshot: 0, files: [] });
    void files.list(event.sender.id).then((listing) => { event.returnValue = listing; });
  });
  ipcMain.handle("terno:clipboard-file-read", (event, snapshot: unknown, index: unknown) => (deps.trusted(event) ? files.read(event.sender.id, snapshot, index) : null));
  return {
    watch(contents) {
      const id = contents.id;
      contents.on("before-input-event", (_event, input) => { if (pasteKey(input, process.platform)) files.grant(id, true); });
      contents.on("focus", () => { focused = contents; });
      contents.on("did-start-navigation", (_e, _url, inPlace, mainFrame) => { if (mainFrame && !inPlace) files.forget(id); });
      contents.once("destroyed", () => { files.forget(id); if (focused === contents) focused = null; });
    },
    watchMenu(menu) {
      const edit = menu.items.find((item) => item.submenu?.items.some((i) => i.role === "paste"))?.submenu;
      // the menu closes just before its Paste reaches the page; the clipboard is read only if that paste asks (another
      // choice, or none, reads nothing, and the grant lapses)
      edit?.on("menu-will-close", () => { if (focused && !focused.isDestroyed()) files.grant(focused.id, false); });
    },
  };
}
