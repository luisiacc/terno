import { PEOPLE_LAST_MAX, type PeopleFilter, type PeopleList } from "@terno/core";
import { orderedOpen, type PeopleHeld } from "./people";
import type { RpcLike } from "./rpc";

/**
 * Plan 397 §5 (Astra's step 5 review): People's list for a host without the desktop's stores, framework-free. It reads
 * only while it's shown (`show`): events heard while it's away mark it stale, and showing it again reads once. Reads
 * don't overlap: one heard while another is on its way asks once more after it. Everyone is asked back by its version
 * (`known`), so an unchanged index sends none of it. While the contacts index warms, one `people.ready` waits for it and
 * the list reads again. A failed read keeps what was shown and says so (`failed`) until one succeeds. The person being
 * worked on is held where their row was (`hold`). "Last email" for the rows drawn is asked in batches (`askLastEmails`),
 * and asked again once mail changes.
 */
export interface PeopleListState {
  list: PeopleList | null;
  failed: boolean;
  held: PeopleHeld | null;
  /** each address's last conversation's date (0: none), for the rows drawn */
  lastEmails: ReadonlyMap<string, number>;
}

const EVENTS = ["todayChanged", "changed", "personRules"] as const;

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
  /** addresses asked for and not answered yet; the generation of "Last email" (mail changed: ask again) */
  const asking = new Set<string>();
  let lastGen = 0;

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
            asking.clear();
            lastGen++;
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
        // mail changed: a row's last email may have; the rows drawn ask again
        lastGen++;
        asking.clear();
        if (state.lastEmails.size) set({ lastEmails: new Map() });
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
    },
    refresh() {
      // another scope's rows (a space switched) never show while this one's are asked (plan 382, Astra's review, 12)
      if (state.list && listScope !== JSON.stringify(scope())) {
        listScope = null;
        asking.clear();
        lastGen++;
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
      const want = [...new Set(emails)].filter((e) => !state.lastEmails.has(e) && !asking.has(e)).slice(0, PEOPLE_LAST_MAX);
      if (!want.length || !live) return;
      for (const e of want) asking.add(e);
      const gen = lastGen;
      rpc.call("people.lastEmails", { emails: want, filter: scope() }).then(
        ({ last }) => {
          for (const e of want) asking.delete(e);
          if (!live || gen !== lastGen) return;
          const next = new Map(state.lastEmails);
          for (const e of want) next.set(e, last[e] ?? 0);
          set({ lastEmails: next });
        },
        () => {
          for (const e of want) asking.delete(e);
        },
      );
    },
    stop() {
      live = false;
      for (const off of offs) off();
      listeners.clear();
    },
  };
}
