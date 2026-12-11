import type { Undo } from "./undo";

/**
 * A named list the backend keeps (plan 93's snippets, plan 351's signatures), edited in place and autosaved: loaded on
 * first need and kept; each open lists it again (a local call), so another window's edits show. Saves go one at a time
 * per item, the latest content winning; a conflict (another window's save) waits for "Keep mine" or "Load theirs".
 *
 * Plan 382: moved from the web so the phone keeps the same rules. Framework-free: what it shows lives in three cells the
 * host gives (the web's zustand stores, the phone's `cell`s), and what it says goes through the host (`error`, `undo`).
 */

/** One value a host keeps and draws from. */
export interface Cell<T> {
  get(): T;
  set(next: T): void;
}

/** A plain cell with listeners (a host without stores of its own: the phone). */
export interface Watched<T> extends Cell<T> {
  subscribe(listener: () => void): () => void;
}

export function cell<T>(initial: T): Watched<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      value = next;
      for (const l of listeners) l();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export interface Item {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

export type SaveStatus = "idle" | "saving" | "saved" | "failed" | "conflict";

export interface ListBackend<T extends Item, F, R> {
  list(): Promise<T[]>;
  /** creates (`base` null) or updates (`base` the version the edit started from); `force` saves over another window's */
  save(id: string, fields: F, base: number | null, force: boolean): Promise<T>;
  /** deletes it; what Undo needs besides the item (signatures: the defaults it was) */
  remove(id: string): Promise<R>;
  /** Undo of a delete: the same item back (and what `remove` said) */
  restore(id: string, fields: F, removed: R): Promise<T>;
  /** the fields an item is saved from */
  fieldsOf(item: T): F;
  /** told of each item saved here (snippets retire their tip) */
  onPut?(item: T): void;
}

const byName = (a: Item, b: Item) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.createdAt - b.createdAt;
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** how long after the last change an item saves */
export const SAVE_DELAY_MS = 500;

/** what the list shows: the items (null until first listed), each item's save status, and what an editor wrote that isn't stored */
export interface ListCells<T, F> {
  list: Cell<T[] | null>;
  status: Cell<Record<string, SaveStatus>>;
  unsaved: Cell<Record<string, F>>;
}

/** how the host says a failure, and offers an Undo (the web registers it for z; the phone's snack shows it) */
export interface ListHost {
  error(text: string): void;
  undo(run: () => Promise<void>): Undo;
}

export function autosavedList<T extends Item, F, R>(backend: ListBackend<T, F, R>, cells: ListCells<T, F>, host: ListHost) {
  const getList = () => cells.list.get();
  const setList = (list: T[] | null) => cells.list.set(list);

  let listing: Promise<T[]> | null = null;
  /** Lists them again (concurrent calls share one). */
  function reload(): Promise<T[]> {
    listing ??= backend.list().then(
      (list) => {
        listing = null;
        setList(list);
        return list;
      },
      (error: unknown) => {
        listing = null;
        throw error;
      },
    );
    return listing;
  }

  /** On opening something that shows them: lists them (a failure keeps what was there, and says so only where nothing was). */
  function load(): void {
    reload().catch((error: unknown) => {
      if (getList() === null) {
        setList([]);
        host.error(errorText(error));
      }
    });
  }

  function put(item: T): void {
    backend.onPut?.(item);
    const list = getList() ?? [];
    setList([...list.filter((x) => x.id !== item.id), item].sort(byName));
  }
  function drop(id: string): void {
    const list = getList();
    if (list) setList(list.filter((x) => x.id !== id));
  }

  // ── saving: one in flight per item, the rest coalesced

  /**
   * What an editor wrote that isn't stored (a failed save, a conflict), by id:
   * an editor opened again starts from it, and a new item that never saved
   * stays in the list until it does (plan 93, Codex code review 2).
   */

  interface Session {
    /** the updatedAt the next save is based on (null: not created yet) */
    base: number | null;
    /** what's still to save */
    pending: F | null;
    /** what the save in flight carries */
    sending: F | null;
    inFlight: Promise<void> | null;
    timer: ReturnType<typeof setTimeout> | null;
    /** "Keep mine": the next save goes over another window's */
    force: boolean;
    /** deleted: nothing more is saved */
    closed: boolean;
    /** "Load theirs" is replacing the content: changes meanwhile are dropped (theirs is what shows) */
    paused: boolean;
  }
  const sessions = new Map<string, Session>();

  function setStatus(id: string, status: SaveStatus): void {
    cells.status.set({ ...cells.status.get(), [id]: status });
    const s = sessions.get(id);
    const unsaved = status === "failed" || status === "conflict" ? (s?.pending ?? s?.sending ?? null) : null;
    const { [id]: _was, ...rest } = cells.unsaved.get();
    cells.unsaved.set(unsaved && !s?.closed ? { ...rest, [id]: unsaved } : rest);
  }

  /**
   * The editor opening an item: its saves are based on this version (null
   * for a new one). A session already open keeps its own version and unsaved
   * work (an editor opened again on it: another tab and back, the list and back).
   */
  function beginEdit(id: string, base: number | null): void {
    const s = sessions.get(id);
    if (s && !s.closed) {
      // nothing of its own waiting: it starts from what the editor opened (another window's save since included;
      // plan 351, Gemini review: the first keystroke was a false conflict)
      if (base !== null && (s.base === null || base > s.base) && !s.pending && !s.sending && !s.inFlight && !s.timer && cells.status.get()[id] !== "conflict") {
        s.base = base;
        setStatus(id, "idle");
      }
      return;
    }
    sessions.set(id, { base, pending: null, sending: null, inFlight: null, timer: null, force: false, closed: false, paused: false });
    setStatus(id, "idle");
  }

  /** What the editor should start from: this session's unsaved content, if any. */
  function unsavedContent(id: string): F | null {
    const s = sessions.get(id);
    return (s && !s.closed && (s.pending ?? s.sending)) || null;
  }

  /** A change: saved SAVE_DELAY_MS after the last one (or now with `flush`). */
  function queueSave(id: string, fields: F, flush = false): void {
    const s = sessions.get(id);
    if (!s || s.closed || s.paused) return;
    s.pending = fields;
    if (s.timer) clearTimeout(s.timer);
    s.timer = null;
    if (flush) return pump(id);
    s.timer = setTimeout(() => {
      s.timer = null;
      pump(id);
    }, SAVE_DELAY_MS);
  }

  /** Leaving the editor (back, another tab, Settings closing): what's waiting saves now, owned by this module, not the editor. */
  function flushSave(id: string): void {
    const s = sessions.get(id);
    if (!s?.timer) return;
    clearTimeout(s.timer);
    s.timer = null;
    pump(id);
  }

  function pump(id: string): void {
    const s = sessions.get(id);
    const status = cells.status.get()[id];
    if (!s || s.closed || s.paused || s.inFlight || !s.pending || status === "conflict") return;
    const fields = s.pending;
    s.pending = null;
    s.sending = fields;
    setStatus(id, "saving");
    s.inFlight = backend.save(id, fields, s.base, s.force).then(
      (saved) => {
        s.inFlight = null;
        s.sending = null;
        s.base = saved.updatedAt;
        s.force = false;
        put(saved);
        setStatus(id, s.pending ? "saving" : "saved");
        pump(id);
      },
      (error: unknown) => {
        s.inFlight = null;
        s.sending = null;
        // kept: the newest content waits for a retry (or "Keep mine")
        s.pending ??= fields;
        setStatus(id, (error as { code?: string } | null)?.code === "STALE" ? "conflict" : "failed");
      },
    );
  }

  /** "Retry" after a failed save. */
  function retrySave(id: string): void {
    setStatus(id, "idle");
    pump(id);
  }

  /** "Keep mine": saves this editor's content over another window's change. */
  function keepMine(id: string): void {
    const s = sessions.get(id);
    if (!s) return;
    s.force = true;
    setStatus(id, "idle");
    pump(id);
  }

  /** "Load theirs": drops this editor's unsaved content; the stored item (or null, deleted elsewhere). */
  async function loadTheirs(id: string): Promise<T | null> {
    const s = sessions.get(id);
    if (s) {
      // nothing typed meanwhile is saved over theirs (plan 93, Codex code review 4): the editor shows theirs next
      s.paused = true;
      s.pending = null;
      if (s.timer) clearTimeout(s.timer);
      s.timer = null;
    }
    try {
      const theirs = (await reload()).find((x) => x.id === id) ?? null;
      if (s) {
        s.pending = null;
        s.base = theirs?.updatedAt ?? null;
      }
      setStatus(id, theirs ? "saved" : "idle");
      return theirs;
    } finally {
      if (s) s.paused = false;
    }
  }

  /**
   * Deletes it at once (after its save in flight); its Undo puts the same
   * item back. Returns that Undo (Settings shows it in its list: a snack
   * would sit under the dialog), or null when the delete failed.
   */
  async function remove(item: T): Promise<Undo | null> {
    const s = sessions.get(item.id);
    let pending: F | null = null;
    if (s) {
      s.closed = true;
      if (s.timer) clearTimeout(s.timer);
      s.timer = null;
      pending = s.pending;
      s.pending = null;
      await s.inFlight;
      // a save that failed meanwhile put its content back: newer than what's stored, older than what was queued (plan 93, Codex code review 5)
      pending = pending ?? s.pending;
      s.pending = null;
    }
    // what was being typed comes back with Undo too
    const stored = getList()?.find((x) => x.id === item.id) ?? item;
    const latest: F = pending ?? backend.fieldsOf(stored);
    let removed: R;
    try {
      removed = await backend.remove(item.id);
    } catch (error) {
      if (s) {
        s.closed = false;
        s.pending ??= pending;
      }
      host.error(errorText(error));
      return null;
    }
    sessions.delete(item.id);
    drop(item.id);
    setStatus(item.id, "idle");
    return host.undo(async () => {
      put(await backend.restore(item.id, latest, removed));
    });
  }

  /**
   * Quitting, updating or reloading (plan 93, Codex code review 3): every
   * waiting save goes now; true once all are stored within `capMs`, false if
   * one failed or is still out.
   */
  async function saved(capMs = 4000): Promise<boolean> {
    for (const [id, s] of sessions) {
      if (s.timer) {
        clearTimeout(s.timer);
        s.timer = null;
      }
      pump(id);
    }
    const settled = (async () => {
      for (;;) {
        const out = [...sessions.values()].map((s) => s.inFlight).filter((p) => p !== null);
        if (!out.length) return;
        await Promise.all(out);
      }
    })();
    const ok = await Promise.race([settled.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), capMs))]);
    return ok && [...sessions.values()].every((s) => s.closed || (!s.pending && !s.inFlight));
  }

  /**
   * Plan 382 (Astra's review, 6): lets go of what this item's editor wrote and couldn't store (a new one whose first save
   * failed, or one refused); the stored item, if any, stays as it is.
   */
  function discard(id: string): void {
    const s = sessions.get(id);
    if (s) {
      if (s.timer) clearTimeout(s.timer);
      s.timer = null;
      s.pending = null;
      s.closed = true;
      sessions.delete(id);
    }
    const { [id]: _status, ...status } = cells.status.get();
    cells.status.set(status);
    const { [id]: _unsaved, ...unsaved } = cells.unsaved.get();
    cells.unsaved.set(unsaved);
  }

  /** The items with work still to store (waiting, in flight, failed or in conflict). */
  function waiting(): string[] {
    return [...sessions].filter(([, s]) => !s.closed && (s.pending || s.sending || s.inFlight || s.timer)).map(([id]) => id);
  }

  /** A new item straight from content (Save as snippet…, an import): created now, so the editor opens on it. */
  async function createItem(id: string, fields: F): Promise<T> {
    const item = await backend.save(id, fields, null, false);
    put(item);
    return item;
  }

  /** Test seam: forget every session (jsdom tests). */
  function reset(): void {
    for (const s of sessions.values()) if (s.timer) clearTimeout(s.timer);
    sessions.clear();
    listing = null;
    setList(null);
    cells.status.set({});
    cells.unsaved.set({});
  }

  return { reload, load, put, beginEdit, unsavedContent, queueSave, flushSave, retrySave, keepMine, loadTheirs, remove, saved, discard, waiting, createItem, reset };
}

/** A new item's id (made here, so every autosave of a new one is the same item): `prefix` + 12 random characters. */
export function newItemId(prefix: string): string {
  const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_";
  return `${prefix}${Array.from((globalThis as unknown as { crypto: { getRandomValues(a: Uint8Array): Uint8Array } }).crypto.getRandomValues(new Uint8Array(12)), (b) => chars[b & 63]).join("")}`;
}
