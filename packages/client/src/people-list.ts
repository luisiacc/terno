import { PEOPLE_LAST_MAX, type PeopleFilter, type PeopleList } from "@terno/core";
import { orderedOpen, type PeopleHeld, type PeopleRow } from "./people";
import type { RpcLike } from "./rpc";

/**
 * Plan 397 §5 (Astra's step 5 review): People's list for a host without the desktop's stores, framework-free. It reads
 * only while it's shown (`show`): events heard while it's away mark it stale, and showing it again reads once. Reads
 * don't overlap: one heard while another is on its way asks once more after it. Everyone is asked back by its version
 * (`known`), so an unchanged index sends none of it. While the contacts index warms, one `people.ready` waits for it and
 * the list reads again. A failed read keeps what was shown and says so (`failed`) until one succeeds. The person being
 * worked on is held where their row was (`hold`). "Last email" for the rows drawn is asked in batches (`askLastEmails`),
 * one ask at a time for the rows drawn last, and asked again once mail changes: what's shown stays until its answer
 * comes (plan 430: a row's date never blanks and comes back as mail syncs).
 */
export interface PeopleListState {
  list: PeopleList | null;
  failed: boolean;
  held: PeopleHeld | null;
  /** each address's last conversation's date (0: none), for the rows drawn */
  lastEmails: ReadonlyMap<string, number>;
}

const EVENTS = ["todayChanged", "changed", "personRules"] as const;

/** Plan 430: dates already shown are asked again at most this often while mail syncs (a missing one is asked at once). */
export const LAST_REFRESH_MS = 2000;

export interface PeopleListStore {
  get(): PeopleListState;
  subscribe(listener: () => void): () => void;
  /** shown (reads now if anything changed while away) or not (events only mark it stale) */
  show(shown: boolean): void;
  /** read again now (Retry; the scope changed: the last scope's rows go at once) */
  refresh(): void;
  /** keep this person's row where it is in Open while they're worked on; another person lets the last one go */
  hold(key: string): void;
  askLastEmails(emails: readonly string[]): void;
  stop(): void;
}

export function peopleListStore(rpc: RpcLike, scope: () => PeopleFilter): PeopleListStore {
  let state: PeopleListState = { list: null, failed: false, held: null, lastEmails: new Map() };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<PeopleListState>) => {
    state = { ...state, ...patch };
    for (const l of listeners) l();
  };
  let live = true;
  let shown = false;
  let stale = true;
  let reading = false;
  let again = false;
  let waiting = false;
  /** the scope the list shown was read in: Everyone is asked back by version only within it */
  let listScope: string | null = null;
  /** "Last email": the addresses the screen draws now, those answered since mail last changed, one ask out at a time,
   * the scope's generation (an answer from another scope is dropped) and mail's (one asked before a change is stale) */
  let drawn: readonly string[] = [];
  const fresh = new Set<string>();
  let askingLast = false;
  let scopeGen = 0;
  let mailGen = 0;
  /** what's been asked of it since the ask out was sent (the screen moved, mail changed, it was shown again) */
  let wanted = false;
  /** when the last ask settled, and the wait before dates already shown are asked again (a sync's changes come often) */
  let lastSettled = -Infinity;
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;
  const clearRefresh = () => {
    if (refreshTimer !== null) clearTimeout(refreshTimer);
    refreshTimer = null;
  };

  const askLast = () => {
    wanted = true;
    if (!live || !shown || askingLast) return;
    // what has no date yet goes first, at once; dates already shown are asked again at most every LAST_REFRESH_MS
    const missing = drawn.filter((e) => !fresh.has(e) && !state.lastEmails.has(e));
    const stale = drawn.filter((e) => !fresh.has(e) && state.lastEmails.has(e));
    if (!missing.length) {
      if (!stale.length) return;
      const wait = lastSettled + LAST_REFRESH_MS - Date.now();
      if (wait > 0) {
        refreshTimer ??= setTimeout(() => {
          refreshTimer = null;
          askLast();
        }, wait);
        return;
      }
    }
    clearRefresh();
    const want = [...missing, ...stale].slice(0, PEOPLE_LAST_MAX);
    wanted = false;
    askingLast = true;
    const gen = scopeGen;
    const mail = mailGen;
    const settled = () => {
      askingLast = false;
      lastSettled = Date.now();
    };
    rpc.call("people.lastEmails", { emails: want, filter: scope() }).then(
      ({ last }) => {
        settled();
        if (!live) return;
        if (gen === scopeGen) {
          // an answer from before mail changed only fills in what had no date (never rewinds a shown one); it's asked again
          const current = mail === mailGen;
          if (current) for (const e of want) fresh.add(e);
          const next = new Map(state.lastEmails);
          let moved = false;
          for (const e of want) {
            const at = last[e] ?? 0;
            if (next.get(e) !== at && (current || !next.has(e))) {
              next.set(e, at);
              moved = true;
            }
          }
          if (moved) set({ lastEmails: next });
        }
        // the screen moved on, or mail changed, meanwhile
        askLast();
      },
      // a failure isn't asked again by itself (the next scroll or change does), unless more was asked meanwhile
      () => {
        settled();
        if (wanted) askLast();
      },
    );
  };
  const newScope = () => {
    scopeGen++;
    fresh.clear();
    // the last scope's rows aren't on screen any more: the new ones say what they draw
    drawn = [];
    clearRefresh();
  };

  const read = () => {
    if (!live) return;
    if (!shown) {
      stale = true;
      return;
    }
    if (reading) {
      again = true;
      return;
    }
    reading = true;
    stale = false;
    const filter = scope();
    const key = JSON.stringify(filter);
    const held = state.list && listScope === key ? state.list : null;
    rpc
      .call("people.list", { ...(held ? { known: held.everyoneVersion } : {}), filter })
      .then(
        (list) => {
          if (!live) return;
          // a scope changed meanwhile: this answer is another scope's, and the next read asks for the new one
          if (JSON.stringify(scope()) !== key) {
            again = true;
            return;
          }
          const sameScope = listScope === key;
          listScope = key;
          set({ list: list.everyone ? list : { ...list, everyone: held?.everyone ?? [] }, failed: false, ...(sameScope ? {} : { lastEmails: new Map(), held: null }) });
          if (!sameScope) {
            newScope();
            askLast();
          }
          if (list.index === "warming") waitForIndex();
        },
        () => live && set({ failed: true }),
      )
      .finally(() => {
        reading = false;
        if (again && live) {
          again = false;
          read();
        }
      });
  };

  const waitForIndex = () => {
    if (waiting) return;
    waiting = true;
    rpc
      .call("people.ready", {})
      .then(
        () => live && read(),
        () => {},
      )
      .finally(() => (waiting = false));
  };

  const offs = EVENTS.map((event) =>
    rpc.on(event, () => {
      if (event === "changed") {
        // mail changed: a row's last email may have; the rows drawn ask again, keeping what they show till it answers
        mailGen++;
        fresh.clear();
        askLast();
      }
      read();
    }),
  );

  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    show(on) {
      shown = on;
      if (on && stale) read();
      if (on) askLast();
      else clearRefresh();
    },
    refresh() {
      // another scope's rows (a space switched) never show while this one's are asked (plan 382, Astra's review, 12)
      if (state.list && listScope !== JSON.stringify(scope())) {
        listScope = null;
        newScope();
        set({ list: null, held: null, lastEmails: new Map(), failed: false });
      }
      stale = true;
      read();
    },
    hold(key) {
      if (state.held?.key === key || !state.list) return;
      const index = orderedOpen(state.list.open, "longest").findIndex((p) => p.key === key);
      set({ held: index >= 0 ? { key, index } : null });
    },
    askLastEmails(emails) {
      drawn = [...new Set(emails)];
      askLast();
    },
    stop() {
      live = false;
      clearRefresh();
      for (const off of offs) off();
      listeners.clear();
    },
  };
}

/**
 * Plan 430: the quiet rows (nothing open) whose last email to ask for: those on screen first, then a screen's worth below,
 * then one above, so a row's date is mostly there before it scrolls in. `shown`: the indices on screen.
 */
export function lastEmailsWanted(rows: readonly Extract<PeopleRow, { kind: "person" }>[], shown: readonly number[]): string[] {
  if (!shown.length) return [];
  const from = Math.min(...shown);
  const to = Math.max(...shown);
  const span = to - from + 1;
  const order = [...rows.slice(from, to + 1), ...rows.slice(to + 1, to + 1 + span), ...rows.slice(Math.max(0, from - span), from).reverse()];
  return order.flatMap((r) => (r.open?.items.length ? [] : [r.email]));
}
