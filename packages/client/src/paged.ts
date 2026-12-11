import type { ThreadSummary } from "@terno/core";
import type { Events, ParamsOf } from "@terno/core/rpc";
import type { RpcLike } from "./rpc";

/**
 * Plan 377 §1: a mailbox's conversations, or a search's, a page at a time, kept current without polling, for any host.
 * It asks the first page, the next when `more()` is called (a list near its end), and on a `changed` that concerns it
 * asks again from the top for as many rows as are shown, page after page past the backend's 500, so the rows stay where
 * they were. An act's rows change at once, before the backend answers: `hide` takes them out (Archive), `patch` changes
 * them in place (Read, Star). If the act fails or is undone, `end` puts them back now; once it's `done` they stay as the
 * act left them until an answer asked after it. An answer an ask from the top overtook is dropped.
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

export interface PagedThreads {
  /** ask the next page, unless one is on its way or every row is here */
  more(): void;
  /** ask again from the top (pull to refresh) */
  refresh(): void;
  hide(ids: readonly number[]): Held;
  patch(ids: readonly number[], change: (row: ThreadSummary) => ThreadSummary): Held;
  stop(): void;
}

interface Hold {
  ids: ReadonlySet<number>;
  /** null: the rows leave */
  change: ((row: ThreadSummary) => ThreadSummary) | null;
  /** once done: the generation an answer must be newer than to end it */
  after: number | null;
}

/** a page's own cursor, handed back as it came */
type Cursor = object | null;

export function pagedThreads(rpc: RpcLike, source: PageSource, push: (state: PagedState) => void, pageRows = PAGE_ROWS): PagedThreads {
  let rows: ThreadSummary[] = [];
  let cursor: Cursor = null;
  let loading = true;
  let error: string | null = null;
  let live = true;
  /** each ask from the top starts a generation; a page asked in an older one is dropped */
  let generation = 0;
  let paging = false;
  let fromTop = false;
  let again = false;
  const holds = new Set<Hold>();

  const page = async (after: Cursor, limit: number): Promise<{ items: ThreadSummary[]; nextCursor: Cursor }> => {
    const at = after === null ? {} : { cursor: after };
    return "list" in source
      ? rpc.call("threads.list", { ...source.list, ...at, limit } as ParamsOf<"threads.list">)
      : rpc.call("threads.search", { ...source.search, ...at, limit } as ParamsOf<"threads.search">);
  };

  const publish = () => {
    if (!live) return;
    let items = rows;
    for (const h of holds) items = h.change ? items.map((r) => (h.ids.has(r.id) ? h.change!(r) : r)) : items.filter((r) => !h.ids.has(r.id));
    push({ items, loading, done: !loading && cursor === null, error });
  };
  const failed = (e: unknown) => (e instanceof Error ? e.message : String(e));

  const settle = () => {
    fromTop = false;
    if (again) {
      again = false;
      top();
    }
  };

  const top = () => {
    if (!live) return;
    if (fromTop) {
      again = true;
      return;
    }
    fromTop = true;
    paging = false;
    const mine = ++generation;
    const wanted = Math.max(pageRows, rows.length);
    void (async () => {
      try {
        // as many rows as were shown, in pages the backend takes
        let got = await page(null, Math.min(MAX_PAGE, wanted));
        const fresh = [...got.items];
        while (got.nextCursor !== null && fresh.length < wanted && live && mine === generation) {
          got = await page(got.nextCursor, Math.min(MAX_PAGE, wanted - fresh.length));
          fresh.push(...got.items);
        }
        if (!live || mine !== generation) return;
        rows = fresh;
        cursor = got.nextCursor;
        for (const h of holds) if (h.after !== null && mine > h.after) holds.delete(h);
        error = null;
      } catch (e) {
        if (!live || mine !== generation) return;
        error = failed(e);
      }
      loading = false;
      settle();
      publish();
    })();
  };

  const more = () => {
    if (!live || loading || paging || fromTop || cursor === null) return;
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
        error = failed(e);
        publish();
      },
    );
  };

  const concerns = (e: Events["changed"]) => e.views || e.threadIds.length === 0 || rows.some((r) => e.threadIds.includes(r.id));
  const off = rpc.on("changed", (e) => {
    if (concerns(e)) top();
  });
  top();

  const hold = (ids: readonly number[], change: Hold["change"]): Held => {
    const h: Hold = { ids: new Set(ids), change, after: null };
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
        top();
      },
    };
  };

  return {
    more,
    refresh: top,
    hide: (ids) => hold(ids, null),
    patch: (ids, change) => hold(ids, change),
    stop() {
      live = false;
      off();
    },
  };
}
