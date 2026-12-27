import { t } from "@terno/i18n";
import { dismissSnack, snack } from "~/lib/snack";
import type { ThreadDetail } from "@terno/core";
import { RpcError } from "@terno/core/rpc";
import { create } from "zustand";
import { client } from "~/rpc/connection";
import { getApp } from "./app";
import { editCount, syncRow } from "./list";

const MAX = 150;
/** and their bodies' characters (plan 221: warming fills the cache by itself, so it's bounded by size too) */
const MAX_CHARS = 16_000_000;
const charsOf = new WeakMap<ThreadDetail, number>();

function chars(detail: ThreadDetail): number {
  let n = charsOf.get(detail);
  if (n === undefined) {
    n = 0;
    for (const m of detail.messages) n += (m.bodyHtml?.length ?? 0) + (m.bodyText?.length ?? 0);
    charsOf.set(detail, n);
  }
  return n;
}

interface ThreadCache {
  details: Map<number, ThreadDetail>;
  /** threads the backend no longer has (deleted on the server): the reader says so instead of waiting */
  gone: ReadonlySet<number>;
  version: number;
}

export const useThreads = create<ThreadCache>(() => ({ details: new Map(), gone: new Set(), version: 0 }));
// each fetch is numbered: an answer older than the newest fetch, or than the last change, can't pass for current
let seq = 0;
const inflight = new Map<number, { p: Promise<ThreadDetail | null>; n: number }>();
const newest = new Map<number, number>();
/** cached threads that changed after their fetch (the open one, still on screen): the next load refetches them */
const staleSince = new Map<number, number>();

function put(detail: ThreadDetail): void {
  const id = detail.thread.id;
  const details = new Map(useThreads.getState().details);
  details.delete(id);
  details.set(id, detail);
  // the oldest go, never the open one nor this one (plan 221: warming the rows on screen can put many others after them)
  const open = getApp().selectedId;
  let total = 0;
  for (const d of details.values()) total += chars(d);
  for (const [evicted, d] of details) {
    if (details.size <= MAX && total <= MAX_CHARS) break;
    if (evicted === open || evicted === id) continue;
    total -= chars(d);
    details.delete(evicted);
    staleSince.delete(evicted);
  }
  useThreads.setState((s) => ({ details, gone: s.gone.has(id) ? new Set([...s.gone].filter((g) => g !== id)) : s.gone, version: s.version + 1 }));
}

function lost(id: number): void {
  staleSince.delete(id);
  const details = new Map(useThreads.getState().details);
  details.delete(id);
  useThreads.setState((s) => ({ details, gone: new Set([...s.gone, id].slice(-MAX)), version: s.version + 1 }));
}

let connection = client.connectionVersion;

/** Same-store reattachment: keep the selected object until its replacement arrives. */
export function invalidateThreadConnection(): void {
  connection = client.connectionVersion;
  const selected = getApp().selectedId;
  const current = useThreads.getState().details;
  const retained = selected === null ? undefined : current.get(selected);
  inflight.clear();
  newest.clear();
  staleSince.clear();
  if (retained) staleSince.set(selected!, ++seq);
  useThreads.setState((s) => ({ details: retained ? new Map([[selected!, retained]]) : new Map(), gone: new Set(), version: s.version + 1 }));
}

/** Selection owns this completion, even when its header came from the cache. */
export async function hydrateSelectedThread(id: number, selected: () => boolean, messageId?: number): Promise<void> {
  const atConnection = client.connectionVersion;
  const currentSelection = () => selected() && atConnection === client.connectionVersion;
  const detail = await loadThread(id);
  if (!detail || !currentSelection()) return;
  const showFailure = (failedId: number, error?: unknown) => {
    if (!currentSelection()) return;
    const notice = snack.error(t("reader.downloadFailed"), {
      description: error instanceof RpcError ? error.message : undefined,
      action: { label: t("common.retry"), onClick: () => { dismissSnack(notice); if (currentSelection()) void hydrateSelectedThread(id, currentSelection, failedId); } },
    });
  };
  for (const message of detail.messages) {
    if (!currentSelection()) return;
    if (messageId !== undefined && message.id !== messageId) continue;
    if (message.bodyState === "full" || message.bodyUnavailable) continue;
    try {
      const result = await client.call("reader.hydrate", { threadId: id, messageId: message.id });
      if (!currentSelection()) return;
      const refreshed = await loadThread(id, true);
      if (!currentSelection()) return;
      const current = refreshed?.messages.find((item) => item.id === message.id);
      if (!result.changed && current && current.bodyState !== "full" && !current.bodyUnavailable) {
        showFailure(message.id);
        if (result.unavailable) continue;
        return;
      }
    } catch (error) {
      showFailure(message.id, error);
      return;
    }
  }
}

/** Plan 221: a load would answer from the cache or join a fetch already on its way (nothing to warm). */
export function threadCached(id: number): boolean {
  if (connection !== client.connectionVersion) return false;
  const pending = inflight.get(id);
  return (useThreads.getState().details.has(id) && !staleSince.has(id)) || (pending !== undefined && pending.n > (staleSince.get(id) ?? 0));
}

/** Plan 580: what's kept of it is as the store last had it: read, and not changed since. */
export const threadCurrent = (id: number): boolean => useThreads.getState().details.has(id) && !staleSince.has(id);

/** Told the ids that changed, the kept ones too (whose detail stays as it was until the next load: no store update). */
const changeListeners = new Set<(ids: readonly number[]) => void>();
export function onThreadsInvalidated(listener: (ids: readonly number[]) => void): () => void {
  changeListeners.add(listener);
  return () => void changeListeners.delete(listener);
}

export function loadThread(id: number, force = false): Promise<ThreadDetail | null> {
  // plan 145: the digest's row isn't a thread
  if (id === 0) return Promise.resolve(null);
  if (connection !== client.connectionVersion) invalidateThreadConnection();
  const atConnection = client.connectionVersion;
  if (!force) {
    const cached = useThreads.getState().details.get(id);
    if (cached && !staleSince.has(id)) return Promise.resolve(cached);
    const pending = inflight.get(id);
    if (pending && pending.n > (staleSince.get(id) ?? 0)) return pending.p;
  }
  const n = ++seq;
  newest.set(id, n);
  const since = editCount();
  const p = client
    .call("threads.get", { threadId: id })
    .then((d) => {
      if (atConnection !== client.connectionVersion) return null;
      if (newest.get(id) !== n) return d;
      put(d);
      // its row says what the conversation now says (List's page waits to refresh the list; actions read the row), unless an
      // optimistic edit landed after this fetch started
      syncRow(d.thread, since);
      if (n > (staleSince.get(id) ?? Infinity)) staleSince.delete(id);
      return d;
    })
    .catch((error: unknown) => {
      // a passing failure keeps what is on screen (the next load tries again); a thread that is gone stops being shown
      if (atConnection === client.connectionVersion && error instanceof RpcError && error.code === "NOT_FOUND" && newest.get(id) === n) lost(id);
      return null;
    })
    .finally(() => {
      if (inflight.get(id)?.p === p) inflight.delete(id);
      if (newest.get(id) === n) newest.delete(id);
      if (!inflight.has(id) && !useThreads.getState().details.has(id)) staleSince.delete(id);
    });
  inflight.set(id, { p, n });
  return p;
}

/**
 * Plan 271: the conversation a pane is about to open (a new message's, as its sent view hands over), read so it draws at
 * once: kept through a change as the open one is, until it's open or let go (null). The backend's news of the new
 * conversation comes just after it's read, and would drop it (Codex critique #7).
 */
const opening: { pane: number | null; /** plan 581: the one an Undo is putting back */ undo: number | null } = { pane: null, undo: null };
export function keepOpening(id: number | null, by: keyof typeof opening = "pane"): void {
  opening[by] = id;
}

/**
 * Threads that changed. The open one stays on screen as it is (blanking it
 * would remount the reader and lose focus, caret and scroll) and the next
 * load replaces it; the rest drop so their next view refetches them.
 */
export function invalidateThreads(ids: readonly number[]): void {
  const selected = getApp().selectedId;
  // (plan 271: and the one a pane is about to open, read for it to draw at once)
  const open = (id: number) => id === selected || id === opening.pane || id === opening.undo;
  const details = useThreads.getState().details;
  const at = ++seq;
  // a fetch already on its way may have read the thread before this change; a dropped one needs no mark
  for (const id of ids) {
    if (inflight.has(id) || (open(id) && details.has(id))) staleSince.set(id, at);
    else staleSince.delete(id);
  }
  changeListeners.forEach((listener) => listener(ids));
  if (!ids.some((id) => !open(id) && details.has(id))) return;
  const next = new Map(details);
  for (const id of ids) if (!open(id)) next.delete(id);
  useThreads.setState((s) => ({ details: next, version: s.version + 1 }));
}

export function useThread(id: number | null): ThreadDetail | undefined {
  return useThreads((s) => (id === null ? undefined : s.details.get(id)));
}

/** How many threads carry a stale mark (the unit tests bound it). */
export function staleMarksForTests(): number {
  return staleSince.size;
}

/**
 * Plan 360 (Codex critique #4 & code review #4): the specific selection placed by rapid keyboard stepping
 * (holding j/k) that should wait 40 ms before fetching/hydrating. Cleared on any explicit open (click, Enter,
 * non-rapid step) — and if a 40 ms hydration timer is already armed for that same selection, flushes it immediately.
 */
let debouncedSelection: number | null = null;
let flushDebounced: (() => void) | null = null;
export function markRapidSelection(id: number): void {
  debouncedSelection = id;
}
export function clearRapidSelection(): void {
  debouncedSelection = null;
  const flush = flushDebounced;
  flushDebounced = null;
  flush?.();
}
export function isRapidSelection(id: number): boolean {
  return debouncedSelection === id;
}
export function registerRapidHydrationFlush(fn: (() => void) | null): void {
  flushDebounced = fn;
}

/** The thread is gone from the backend (and not on screen any more). */
export function useThreadGone(id: number | null): boolean {
  return useThreads((s) => id !== null && s.gone.has(id));
}
