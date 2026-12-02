/**
 * Plan 328: photos from the Mac's Contacts. A source lists the contacts that have both an address and a thumbnail, one
 * line each in the helper's format (`{ "emails": [...], "image": "<base64>" }`, newest contacts first). The store keeps
 * them in memory only, never on disk (revision 1), within bounds (revision 2). The service owns the switch's lifecycle
 * (revision 7): one watcher, subscribed before the first listing; changes coalesce into one refresh, with one more if a
 * change arrives during it; results that went stale (turned off, forgotten, closed) are dropped; turning it off or losing
 * access purges at once (revision 10).
 */
import type { ContactsAccess, IconRef } from "@terno/core/rpc";
import { readIcon } from "./image";

/** Where the photos come from: the Mac's Contacts through main's helper, or the written demo's faces. */
export interface ContactPhotoSource {
  status(): Promise<ContactsAccess>;
  /** asks for access (macOS shows its prompt once), then says what it is */
  request(): Promise<ContactsAccess>;
  /** the contacts' lines, newest first, handed over in batches as they're read; each batch is awaited */
  list(each: (lines: string[]) => Promise<void>, signal: AbortSignal): Promise<void>;
  /** `onChange` once per change in Contacts until the returned function stops it */
  watch(onChange: () => void): () => void;
}

/** at most this many photos… */
export const MAX_PHOTOS = 2000;
/** …and this many bytes of them, the newest contacts first */
export const MAX_TOTAL_BYTES = 16 * 1024 * 1024;
/** a larger thumbnail is skipped (the contact keeps their initials) */
export const MAX_PHOTO_BYTES = 64 * 1024;
/** addresses kept per contact */
const MAX_EMAILS = 32;
/** a line longer than this can't be one contact within the bounds above */
export const MAX_LINE = Math.ceil(MAX_PHOTO_BYTES / 3) * 4 + MAX_EMAILS * 330 + 256;

/** lines checked between two yields (each one decoded and hashed: well under a millisecond) */
const SLICE_LINES = 16;

/** formats a browser draws as an <img>, and the only ones a contact's thumbnail comes in */
const PHOTO_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);

export interface ContactLine {
  emails: string[];
  /** the image as base64, kept as it came (icons.data hands it out as a data: URL without encoding it again) */
  data: string;
  mime: string;
  px: number;
  size: number;
}

function decode(base64: string): Uint8Array | null {
  try {
    const bin = atob(base64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** One line of a listing, checked: addresses that look like addresses, an image whose bytes say it is one. Null: skipped. */
export function parseContactLine(line: string): ContactLine | null {
  if (line.length > MAX_LINE) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const { emails, image } = raw as { emails?: unknown; image?: unknown };
  if (!Array.isArray(emails) || typeof image !== "string" || image.length === 0) return null;
  const kept = new Set<string>();
  for (const e of emails) {
    if (typeof e !== "string") continue;
    const email = e.trim().toLowerCase();
    if (email.length > 320 || !/^[^\s@]+@[^\s@]+$/.test(email)) continue;
    kept.add(email);
    if (kept.size === MAX_EMAILS) break;
  }
  if (kept.size === 0) return null;
  // the size before decoding: a thumbnail over the cap is never decoded
  if (Math.floor((image.length * 3) / 4) > MAX_PHOTO_BYTES + 2) return null;
  const bytes = decode(image);
  if (!bytes || bytes.length > MAX_PHOTO_BYTES) return null;
  const read = readIcon(bytes);
  if (typeof read === "string" || !PHOTO_MIMES.has(read.mime)) return null;
  return { emails: [...kept], data: image, mime: read.mime, px: read.px, size: bytes.length };
}

/** cyrb53: a fast 53-bit hash, so one photo keeps its id across refreshes and two contacts with the same one share it */
function hash(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** the prefix of a contact photo's id (website icons are `d:`) */
export const PHOTO_ID = "c:";

interface Photo {
  mime: string;
  data: string;
  px: number;
  size: number;
}

/** A listing being read: a new set of photos, built beside the one shown, which it shares unchanged photos with. */
export class PhotoSnapshot {
  readonly photos = new Map<string, Photo>();
  readonly addresses = new Map<string, string>();
  bytes = 0;
  /** a bound was reached: the rest of the listing is skipped */
  full = false;

  constructor(private readonly previous: ContactPhotoStore) {}

  add(line: string): void {
    if (this.full) return;
    const c = parseContactLine(line);
    if (!c) return;
    const id = PHOTO_ID + hash(c.data) + c.size.toString(36);
    if (!this.photos.has(id)) {
      if (this.photos.size >= MAX_PHOTOS || this.bytes + c.size > MAX_TOTAL_BYTES) {
        this.full = true;
        return;
      }
      // the photo already shown keeps its string: a refresh holds only what changed twice
      this.photos.set(id, this.previous.photo(id) ?? { mime: c.mime, data: c.data, px: c.px, size: c.size });
      this.bytes += c.size;
    }
    // a newer contact's photo wins an address two contacts share
    for (const email of c.emails) if (!this.addresses.has(email)) this.addresses.set(email, id);
  }
}

/** The photos shown now, in memory only: never written anywhere. */
export class ContactPhotoStore {
  private photos = new Map<string, Photo>();
  private addresses = new Map<string, string>();
  private total = 0;

  get size(): number {
    return this.photos.size;
  }

  get bytes(): number {
    return this.total;
  }

  photo(id: string): Photo | undefined {
    return this.photos.get(id);
  }

  ref(email: string): IconRef | null {
    const id = this.addresses.get(email.trim().toLowerCase());
    const p = id === undefined ? undefined : this.photos.get(id);
    return id !== undefined && p ? { id, v: 0, px: p.px, full: true, photo: true } : null;
  }

  dataUrl(id: string): string | null {
    const p = this.photos.get(id);
    return p ? `data:${p.mime};base64,${p.data}` : null;
  }

  replace(next: PhotoSnapshot): void {
    this.photos = next.photos;
    this.addresses = next.addresses;
    this.total = next.bytes;
  }

  clear(): void {
    this.photos = new Map();
    this.addresses = new Map();
    this.total = 0;
  }
}

export interface ContactPhotosOptions {
  /** the stored switch */
  on(): Promise<boolean>;
  /** access was lost while on: the switch goes off */
  turnOff(): Promise<void>;
  /**
   * the photos changed: every window asks again for what it shows; `gone`, they were purged (turned off, access lost,
   * forgotten), and every window drops the photos it holds at once rather than drawing them until an answer comes
   */
  changed(gone: boolean): void;
  yieldTurn(): Promise<void>;
  /** a listing that failed (never its text: it could name a contact) */
  failed?(error: unknown): void;
  /** a listing landed, and how long it took (diagnostics: nothing about the contacts, not even how many) */
  listed?(durationMs: number): void;
  now?(): number;
}

/** RpcError-free: the handler turns it into the caller's error */
export class NoContactsSource extends Error {
  constructor() {
    super("no contacts source");
    this.name = "NoContactsSource";
  }
}

export class ContactPhotos {
  readonly store = new ContactPhotoStore();
  private source: ContactPhotoSource | null;
  /** bumped by every purge: a listing that started before it lands nowhere */
  private generation = 0;
  private ctl = new AbortController();
  private unwatch: (() => void) | null = null;
  private refreshing: Promise<void> | null = null;
  private again = false;
  /** bumped by each enable and each turning off: an answer to an older request commits nothing */
  private request = 0;
  private closed = false;
  private rechecking: Promise<void> | null = null;

  constructor(
    source: ContactPhotoSource | null,
    private readonly o: ContactPhotosOptions,
  ) {
    this.source = source;
  }

  /** a source is installed (the host's capability) */
  get available(): boolean {
    return this.source !== null;
  }

  /** listening and listed (or listing) */
  get active(): boolean {
    return this.unwatch !== null;
  }

  /** Plan 328 revision 11: the desktop chooses the demo's source once the profile's edition is known, before start(). */
  use(source: ContactPhotoSource | null): void {
    if (this.active) this.purge();
    this.source = source;
  }

  /** A start: on, with a source, means watching and listed. */
  async start(): Promise<void> {
    if (this.source && (await this.o.on())) this.begin();
  }

  /** On now: subscribed first, so a change during the first listing is never missed, then listed. */
  begin(): void {
    if (!this.source || this.closed || this.unwatch) return;
    this.unwatch = this.source.watch(() => this.refresh());
    this.refresh();
  }

  /** Lists again: one refresh at a time, and one more if anything changed during it. */
  refresh(): void {
    if (!this.unwatch) return;
    if (this.refreshing) {
      this.again = true;
      return;
    }
    const run = this.list().finally(() => {
      if (this.refreshing === run) this.refreshing = null;
      if (this.again && this.unwatch) {
        this.again = false;
        this.refresh();
      }
    });
    this.refreshing = run;
  }

  /** settled when no refresh is running (tests) */
  async settled(): Promise<void> {
    while (this.refreshing) await this.refreshing;
  }

  private async list(): Promise<void> {
    const generation = this.generation;
    const source = this.source!;
    const snapshot = new PhotoSnapshot(this.store);
    const startedAt = this.o.now?.() ?? 0;
    try {
      await source.list(async (lines) => {
        for (let i = 0; i < lines.length; i++) {
          if (generation !== this.generation || snapshot.full) return;
          snapshot.add(lines[i]!);
          // thumbnails are checked a few at a time between other work, never a whole listing in one turn
          if ((i + 1) % SLICE_LINES === 0) await this.o.yieldTurn();
        }
        await this.o.yieldTurn();
      }, this.ctl.signal);
    } catch (error) {
      // what's shown stays; the next change or start lists again
      if (generation === this.generation) this.o.failed?.(error);
      return;
    }
    if (generation !== this.generation || this.closed) return;
    this.store.replace(snapshot);
    this.o.listed?.(Math.max(0, (this.o.now?.() ?? 0) - startedAt));
    this.o.changed(false);
  }

  /**
   * `contactPhotos.enable`: asks macOS (the prompt waits for the person, outside the settings queue); `commit` writes the
   * switch inside that queue, and checks `current()` there first: off or asked again meanwhile, nothing is written.
   */
  async enable(commit: (current: () => boolean) => Promise<void>): Promise<ContactsAccess> {
    const source = this.source;
    if (!source || this.closed) throw new NoContactsSource();
    const mine = ++this.request;
    const access = await source.request();
    if (access !== "authorized") return access;
    await commit(() => mine === this.request && this.source === source && !this.closed);
    return access;
  }

  /** Turned off: whatever is shown goes now, and a request or listing still under way lands nowhere. */
  disable(): void {
    this.request++;
    this.purge();
  }

  /**
   * Plan 328 revision 7: a window came to the front (access may have changed in System Settings meanwhile). Only while
   * on: a lost access purges and turns the switch off. One check at a time.
   */
  recheck(): Promise<void> {
    if (!this.unwatch || !this.source || this.rechecking) return this.rechecking ?? Promise.resolve();
    const source = this.source;
    const generation = this.generation;
    const run = (async () => {
      let access: ContactsAccess;
      try {
        access = await source.status();
      } catch {
        return;
      }
      if (access === "authorized" || generation !== this.generation || !this.unwatch) return;
      this.disable();
      await this.o.turnOff();
    })().finally(() => {
      this.rechecking = null;
    });
    this.rechecking = run;
    return run;
  }

  /** "Forget saved icons": the photos go too, and are listed again from Contacts while the switch is on. */
  async forget(): Promise<void> {
    const was = this.active;
    this.purge();
    if (was && (await this.o.on())) this.begin();
  }

  /** Quit: nothing lands after this. */
  close(): void {
    this.closed = true;
    this.request++;
    this.stop();
    this.store.clear();
  }

  private stop(): void {
    this.generation++;
    this.ctl.abort();
    this.ctl = new AbortController();
    this.unwatch?.();
    this.unwatch = null;
    this.again = false;
  }

  private purge(): void {
    this.stop();
    this.store.clear();
    // refs, snapshots and bytes in every window go too (a reset asks again for what's on screen)
    this.o.changed(true);
  }
}
