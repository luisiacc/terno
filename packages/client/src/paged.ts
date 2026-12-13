import type { ThreadSummary } from "@terno/core";
import { RpcError, type Events, type ParamsOf } from "@terno/core/rpc";
import { alike } from "./alike";
import type { RpcLike } from "./rpc";

/**
 * Plan 397 §1: a mailbox's conversations, or a search's, a page at a time, kept current without polling, for any host.
 * It asks the first page, the next when `more()` is called (a list near its end), and on a `changed` that concerns it
 * asks again from the top for as many rows as are shown, page after page past the backend's 500, so the rows stay where
 * they were. An act's rows change at once, before the backend answers: `hide` takes them out (Archive), `patch` changes
 * them in place (Read, Star). If the act fails or is undone, `end` puts them back now; once it's `done` they stay as the
 * act left them until an answer asked after it; a newer act changing the same thing on a row (its `key`) takes it from
 * an older one, so the older can't bring back what the newer changed, and one changing something else lays over it. An answer an ask from the top overtook is dropped. A search's cursor holds the
 * mailbox's revision: once mail changed under it the backend says STALE, and the list asks again from the top, as deep.
 * Any change can bring a search a new match (a body arrives), so a search asks again on every change. `refresh` says when
 * the answer it asked for has come (plan 400, Astra's review 12): one asked while another runs is the next ask's.
 * Plan 425: a list out of sight (`pause`) notes a change that concerns it instead of asking, and asks once when it's back
 * (`resume`); a row the answer brings unchanged is the object shown before, so a row's memo holds across an ask. A list
 * made out of sight (`paused`) asks its first page and nothing more until it's back. What a change queues behind an ask
 * waits while paused; a pull's or an act's doesn't (Codex code review, 5). The next page asked while an ask from the top
 * runs, or overtaken by one, is asked once it's answered: the end the user reached stays reached (code review, 2).
 */

export const PAGE_ROWS = 50;
/** the backend's cap on one page */
export const MAX_PAGE = 500;

export type ThreadListParams = Omit<ParamsOf<"threads.list">, "cursor" | "limit">;
export type SearchParams = Omit<ParamsOf<"threads.search">, "cursor" | "limit">;
export type PageSource = { list: ThreadListParams } | { search: SearchParams };

export interface PagedState {
  items: ThreadSummary[];
  /** the first answer hasn't come */
  loading: boolean;
  /** every row is here */
  done: boolean;
  /** what failed, in words, when the last ask did (the rows shown stay) */
  error: string | null;
}

/** an act's hold on its rows */
export interface Held {
  /** the act failed or was undone: the rows are as the backend last said, now */
  end(): void;
  /** the act is stored: the hold lasts until an answer asked after this */
  done(): void;
}

/** how a refresh ended: its answer came, it failed (the state says what), or the list stopped first */
export type Refreshed = "done" | "failed" | "stopped";

export interface PagedThreads {
  /** ask the next page, unless one is on its way or every row is here */
  more(): void;
  /** ask again from the top (pull to refresh); settles once an answer asked after this has come, or the list stops */
  refresh(): Promise<Refreshed>;
  hide(ids: readonly number[]): Held;
  /** plan 425: out of sight: a change is noted, not asked */
  pause(): void;
  /** back in sight: one ask from the top if a change was noted while paused */
  resume(): void;
  /** `key`: what the change is to (read, star, place): a newer patch with the same key takes the rows from an older one */
  patch(ids: readonly number[], change: (row: ThreadSummary) => ThreadSummary, key: string): Held;
  stop(): void;
}

/** how many times in a row a STALE cursor starts the list over before it gives up and says so */
const STALE_TRIES = 3;

interface Hold {
  ids: Set<number>;
  /** null: the rows leave */
  change: ((row: ThreadSummary) => ThreadSummary) | null;
  key: string;
  /** once done: the generation an answer must be newer than to end it */
  after: number | null;
  /** the patched rows it made, by the row they were made from */
  made: WeakMap<ThreadSummary, ThreadSummary>;
}

/** a page's own cursor, handed back as it came */
type Cursor = object | null;

/** Plan 425: the row shown before when the answer's is the same, else the answer's (an ask's copy never re-renders a row) */
export function keepRows(was: readonly ThreadSummary[], fresh: readonly ThreadSummary[]): ThreadSummary[] {
  if (was.length === 0) return [...fresh];
  const before = new Map(was.map((r) => [r.id, r]));
  return fresh.map((r) => {
    const old = before.get(r.id);
    return old && alike(old, r) ? old : r;
  });
}

export function pagedThreads(rpc: RpcLike, source: PageSource, push: (state: PagedState) => void, pageRows = PAGE_ROWS, start: { paused?: boolean } = {}): PagedThreads {
  let rows: ThreadSummary[] = [];
  let cursor: Cursor = null;
  let loading = true;
  let error: string | null = null;
  let live = true;
  /** plan 425: out of sight, and whether a change came meanwhile */
  let paused = start.paused === true;
  let missed = false;
  /** each ask from the top starts a generation; a page asked in an older one is dropped */
  let generation = 0;
  let paging = false;
  let fromTop = false;
  /** asks from the top queued behind the one running: a change's (`again`), a pull's or an act's (`owed`) */
  let again = false;
  let owed = false;
  /** the next page was asked while an ask from the top ran, or one overtook it */
  let wantMore = false;
  /** STALE answers since the last good one */
  let stale = 0;
  const holds = new Set<Hold>();
  /** refreshes waiting for an ask from the top newer than `after` to settle */
  const waiting = new Set<{ after: number; end: (r: Refreshed) => void }>();

  const page = async (after: Cursor, limit: number): Promise<{ items: ThreadSummary[]; nextCursor: Cursor }> => {
    const at = after === null ? {} : { cursor: after };
    return "list" in source
      ? rpc.call("threads.list", { ...source.list, ...at, limit } as ParamsOf<"threads.list">)
      : rpc.call("threads.search", { ...source.search, ...at, limit } as ParamsOf<"threads.search">);
  };

  /** plan 425 (Codex review, 9): what was pushed last; the same rows in the same order are the same array, and nothing new isn't pushed */
  let shown: PagedState | null = null;
  const publish = () => {
    if (!live) return;
    let items = rows;
    for (const h of holds) items = h.change ? items.map((r) => (h.ids.has(r.id) ? patched(h, r) : r)) : items.filter((r) => !h.ids.has(r.id));
    if (shown && items.length === shown.items.length && items.every((r, i) => r === shown!.items[i])) items = shown.items;
    const done = !loading && cursor === null;
    if (shown && shown.items === items && shown.loading === loading && shown.done === done && shown.error === error) return;
    shown = { items, loading, done, error };
    push(shown);
  };
  /** a patch's row, made once per row it's laid on (so a patched row keeps its identity across publishes) */
  const patched = (h: Hold, r: ThreadSummary) => {
    let out = h.made.get(r);
    if (!out) h.made.set(r, (out = h.change!(r)));
    return out;
  };
  const failed = (e: unknown) => (e instanceof Error ? e.message : String(e));
  const isStale = (e: unknown) => e instanceof RpcError && e.code === "STALE";

  const settle = () => {
    fromTop = false;
    const queued = owed || (again && !paused);
    // a change's ask out of sight is noted, and asked when it's back
    if (again && !queued) missed = true;
    again = owed = false;
    if (queued) top();
  };

  const top = (depth = 0, explicit = false) => {
    if (!live) return;
    if (fromTop) {
      if (explicit) owed = true;
      else again = true;
      return;
    }
    fromTop = true;
    // an ask from the top answers every change before it
    missed = false;
    if (paging) wantMore = true;
    paging = false;
    const mine = ++generation;
    const wanted = Math.max(pageRows, rows.length, depth);
    void (async () => {
      try {
        // as many rows as were shown, in pages the backend takes; a conversation that moved down between two pages
        // (its newest message went) comes once
        let got = await page(null, Math.min(MAX_PAGE, wanted));
        const fresh = new Map(got.items.map((r) => [r.id, r]));
        while (got.nextCursor !== null && fresh.size < wanted && live && mine === generation) {
          got = await page(got.nextCursor, Math.min(MAX_PAGE, wanted - fresh.size));
          for (const r of got.items) if (!fresh.has(r.id)) fresh.set(r.id, r);
        }
        if (!live || mine !== generation) return;
        rows = keepRows(rows, [...fresh.values()]);
        cursor = got.nextCursor;
        for (const h of holds) if (h.after !== null && mine > h.after) holds.delete(h);
        error = null;
        stale = 0;
      } catch (e) {
        if (!live || mine !== generation) return;
        if (isStale(e) && ++stale < STALE_TRIES) {
          fromTop = false;
          return top(wanted);
        }
        stale = 0;
        error = failed(e);
      }
      loading = false;
      for (const w of waiting)
        if (mine > w.after) {
          waiting.delete(w);
          w.end(error === null ? "done" : "failed");
        }
      settle();
      publish();
      if (wantMore && !fromTop) {
        wantMore = false;
        more();
      }
    })();
  };

  const more = () => {
    // a list out of sight asks no page (an end reached as it's hidden: Codex review, 3)
    if (!live || paused || loading || paging) return;
    if (fromTop) {
      wantMore = true;
      return;
    }
    if (cursor === null) return;
    paging = true;
    const mine = generation;
    page(cursor, pageRows).then(
      (got) => {
        if (!live || mine !== generation) return;
        paging = false;
        const seen = new Set(rows.map((r) => r.id));
        rows = rows.concat(got.items.filter((r) => !seen.has(r.id)));
        cursor = got.nextCursor;
        error = null;
        publish();
      },
      (e: unknown) => {
        if (!live || mine !== generation) return;
        paging = false;
        // the mail changed under a search's cursor: the same rows and the next page, from the top
        if (isStale(e)) return top(rows.length + pageRows);
        error = failed(e);
        publish();
      },
    );
  };

  // a list's rows change only with a change to them, or to the views; while a page is on its way, its rows aren't known
  // yet, so any change asks again; a search can gain a match from any change
  const concerns = (e: Events["changed"]) => "search" in source || fromTop || paging || e.views || e.threadIds.length === 0 || rows.some((r) => e.threadIds.includes(r.id));
  const off = rpc.on("changed", (e) => {
    if (!concerns(e)) return;
    if (paused) missed = true;
    else top();
  });
  top();

  const hold = (ids: readonly number[], change: Hold["change"], key: string): Held => {
    const h: Hold = { ids: new Set(ids), change, key, after: null, made: new WeakMap() };
    // the newest act on a row's read state (its star, its place) is what it shows: an older one changing the same, still
    // running, lets go of it; one changing something else stays under it (Read, then Star: Astra's step 2 review, 9).
    // Holds apply in the order they were made.
    for (const older of holds) if (older.key === key) for (const id of ids) older.ids.delete(id);
    holds.add(h);
    publish();
    return {
      end() {
        if (holds.delete(h)) publish();
      },
      done() {
        if (!holds.has(h) || h.after !== null) return;
        // an ask in flight may have started before the act was stored: only a newer one ends the hold
        h.after = generation;
        top(0, true);
      },
    };
  };

  return {
    more,
    refresh: () =>
      new Promise<Refreshed>((end) => {
        if (!live) return end("stopped");
        // the ask running now started before this: the next one (`again`) is this refresh's
        waiting.add({ after: generation, end });
        top(0, true);
      }),
    hide: (ids) => hold(ids, null, "hide"),
    patch: (ids, change, key) => hold(ids, change, key),
    pause() {
      paused = true;
    },
    resume() {
      if (!paused) return;
      paused = false;
      if (missed && live) top();
    },
    stop() {
      live = false;
      off();
      for (const w of waiting) w.end("stopped");
      waiting.clear();
    },
  };
}
