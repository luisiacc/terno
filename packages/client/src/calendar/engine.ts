// Plan 475: the Calendar surface's engine, shared by both clients. It holds what's shown (the calendars, the view, its
// days and their instances) in the host's cell, reads a range when the view moves or the backend says the calendar
// changed (the `calendar` event) or the connection came back, and drops any answer older than the newest question. It
// runs only while the surface is up: `start` when it mounts, the returned stop when it goes (nothing read in Mail).

import { orderBy, type CalendarInstance, type CalendarScope, type CalendarState } from "@terno/core";
import type { Cell } from "../autosaved-list";
import type { RpcLike } from "../rpc";
import { dayStart, stepAnchor, viewRange, type CalendarView } from "./view";

export interface Selection {
  eventId: number;
  occurrenceKey: string;
}

export interface CalendarShown {
  state: CalendarState;
  view: CalendarView;
  /** a day of the stretch shown (local midnight) */
  anchor: number;
  /** the range `instances` covers (null: none read yet) */
  fromMs: number | null;
  toMs: number | null;
  instances: readonly CalendarInstance[];
  /** a read is on its way (what's shown is the last one's) */
  loading: boolean;
  selected: Selection | null;
}

export const NO_CALENDAR: CalendarShown = {
  state: { enabled: false, calendars: [], connections: [], revision: 0 },
  view: "week",
  anchor: dayStart(Date.now()),
  fromMs: null,
  toMs: null,
  instances: [],
  loading: false,
  selected: null,
};

export interface CalendarHost {
  rpc: RpcLike;
  onAttach?: (listener: () => void) => () => void;
  state: Cell<CalendarShown>;
  /** the week's first day (0 Sunday … 6 Saturday) */
  weekStart: () => number;
  /** "now" for Today (a test's clock) */
  now?: () => number;
  /** the accounts the window shows (a space's; undefined: every one): another's calendars aren't read (Astra review #11) */
  scope?: () => readonly number[] | undefined;
  error: (message: string) => void;
}

export interface CalendarDrop {
  /** Set once a recurring choice has been submitted. */
  scope?: CalendarScope;
  finish(saved: boolean): void;
}

/** An order of the calendars on its way to the backend. */
export interface CalendarOrder {
  finish(saved: boolean): void;
}

export type Occurrence = Selection & { recurring: boolean };

// A single event's time-derived key changes on a move. Only a series needs the key to identify a sibling.
export const sameOccurrence = (a: Occurrence, b: Occurrence) =>
  a.eventId === b.eventId && ((!a.recurring && !b.recurring) || a.occurrenceKey === b.occurrenceKey);

export interface CalendarEngine {
  /** Place an occurrence immediately. The caller either commits it before refreshing or rolls it back. */
  previewDrop(instance: CalendarInstance, startMs: number, endMs: number): CalendarDrop;
  /** Show the calendars in this order at once, whatever the backend says until it has it; a failure goes back to the backend's. */
  previewOrder(ids: readonly number[]): CalendarOrder;
  /** The calendars as the backend has them, read by something other than the engine. */
  take(state: CalendarState): void;
  /** The surface is up: read and listen until the returned function. */
  start(): () => void;
  setView(view: CalendarView): void;
  /** Shows the stretch holding a day. */
  goTo(day: number, view?: CalendarView): void;
  step(direction: 1 | -1): void;
  today(): void;
  select(selection: Selection | null): void;
  /** Reads the range shown again (after a change made here, before the event says so). */
  refresh(): Promise<void>;
  /**
   * The window's accounts changed (another space, or the space's own accounts): what another space's calendars showed
   * goes at once, never while the new one reads (nor for good, when that read fails), and the range is read again if the
   * surface is up. Not up, the next `start` reads.
   */
  rescoped(): Promise<void>;
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A calendar belongs to the window's accounts (one of its own, bound to none, belongs to every space). */
export const inScope = (c: { accountId: number | null }, scope: readonly number[] | undefined): boolean => !scope || c.accountId === null || scope.includes(c.accountId);

/** The visible calendars of the window's accounts. */
const shownIn = (state: CalendarState, scope: readonly number[]): number[] => state.calendars.filter((c) => c.visible && inScope(c, scope)).map((c) => c.id);

export function calendarEngine(host: CalendarHost): CalendarEngine {
  const get = () => host.state.get();
  const set = (patch: Partial<CalendarShown>) => host.state.set({ ...get(), ...patch });
  let asked = 0;
  let running = false;

  // A save and the calendar notification it emits can race. Retire the drop only with a range
  // requested after the save, even if a newer read supersedes the save's own refresh.
  type Drop = Occurrence & CalendarDrop & { startMs: number; endMs: number; savedAt?: number };
  const drops = new Set<Drop>();
  let source: readonly CalendarInstance[] | undefined;
  const project = (range: readonly CalendarInstance[]) => {
    source = drops.size ? range : undefined;
    if (!drops.size) return range;
    return range.map((i) => {
      let latest: Drop | undefined;
      for (const d of drops) {
        if (!sameOccurrence(d, i)) continue;
        // Moving a whole series by one interval can reuse this key for the preceding occurrence.
        if (d.scope === "all" && range.some((other) => other.eventId === d.eventId && other.startMs === d.startMs && other.endMs === d.endMs)) continue;
        latest = d;
      }
      return latest ? { ...i, startMs: latest.startMs, endMs: latest.endMs } : i;
    });
  };

  // The newest order asked for, and the state under it.
  let order: { ids: readonly number[]; state: CalendarState } | undefined;
  const arranged = (state: CalendarState): CalendarState => {
    if (!order) return state;
    order.state = state;
    return { ...state, calendars: orderBy(state.calendars, order.ids) };
  };

  const read = async (): Promise<void> => {
    if (!running) return;
    const ask = ++asked;
    const { view, anchor } = get();
    const { fromMs, toMs } = viewRange(view, anchor, host.weekStart());
    set({ loading: true });
    try {
      const state = await host.rpc.call("calendar.state", {});
      if (ask !== asked || !running) return;
      const scope = host.scope?.();
      const calendarIds = scope ? shownIn(state, scope) : undefined;
      const instances = state.enabled ? (calendarIds?.length === 0 ? [] : await host.rpc.call("calendar.range", { fromMs, toMs, ...((view === "day" || view === "week") && { includeProtection: true }), ...(calendarIds && { calendarIds }) })) : [];
      // a newer question was asked meanwhile, or the surface went: this answer is old
      if (ask !== asked || !running) return;
      const selected = get().selected;
      const stillThere = selected && instances.some((i) => i.eventId === selected.eventId && i.occurrenceKey === selected.occurrenceKey);
      for (const d of drops) if (d.savedAt !== undefined && ask > d.savedAt) drops.delete(d);
      set({ state: arranged(state), instances: project(instances), fromMs, toMs, loading: false, selected: stillThere ? selected : null });
    } catch (e) {
      if (ask !== asked || !running) return;
      set({ loading: false });
      host.error(messageOf(e));
    }
  };

  /** What another space's calendars showed (and a selection among them) goes, at once. */
  const pruned = () => {
    const scope = host.scope?.();
    if (!scope) return;
    const { state, instances, selected } = get();
    const kept = new Set(state.calendars.filter((c) => inScope(c, scope)).map((c) => c.id));
    const shown = (source ?? instances).filter((i) => kept.has(i.calendarId));
    if (shown.length === instances.length) return;
    const stillThere = selected && shown.some((i) => i.eventId === selected.eventId && i.occurrenceKey === selected.occurrenceKey);
    set({ instances: project(shown), selected: stillThere ? selected : null });
  };

  /** A calendar that's gone takes its events with it: until the range is read again they'd show in no calendar's color. */
  const taken = (state: CalendarState) => {
    const was = get();
    const there = new Set(state.calendars.map((c) => c.id));
    const gone = new Set(was.state.calendars.filter((c) => !there.has(c.id)).map((c) => c.id));
    const kept = gone.size ? (source ?? was.instances).filter((i) => !gone.has(i.calendarId)) : null;
    set({ state: arranged(state), ...(kept && kept.length < (source ?? was.instances).length && { instances: project(kept) }) });
  };

  const move = (patch: Partial<Pick<CalendarShown, "view" | "anchor">>) => {
    set(patch);
    void read();
  };

  return {
    previewDrop({ eventId, occurrenceKey, recurring }, startMs, endMs) {
      const drop: Drop = {
        eventId, occurrenceKey, recurring, startMs, endMs,
        finish(saved) {
          if (drop.savedAt !== undefined || !drops.has(drop)) return;
          if (saved) drop.savedAt = asked;
          else {
            drops.delete(drop);
            set({ instances: project(source!) });
          }
        },
      };
      drops.add(drop);
      set({ instances: project(source ?? get().instances) });
      return drop;
    },
    previewOrder(ids) {
      const mine = (order = { ids, state: order?.state ?? get().state });
      set({ state: arranged(mine.state) });
      return {
        finish(saved) {
          if (order !== mine) return;
          order = undefined;
          // saved: the backend's own word came before its answer
          if (!saved) set({ state: mine.state });
        },
      };
    },
    take: taken,
    start() {
      running = true;
      // (the window's accounts may have changed while it wasn't running: what it kept from before isn't shown again)
      pruned();
      void read();
      const offEvent = host.rpc.on("calendar", (state) => {
        taken(state);
        void read();
      });
      const offAttach = host.onAttach?.(() => void read());
      return () => {
        running = false;
        asked++;
        offEvent();
        offAttach?.();
      };
    },
    setView: (view) => move({ view }),
    goTo: (day, view = get().view) => move({ anchor: dayStart(day), view }),
    step: (direction) => move({ anchor: stepAnchor(get().view, get().anchor, direction) }),
    today: () => move({ anchor: dayStart(host.now?.() ?? Date.now()) }),
    select: (selected) => set({ selected }),
    refresh: read,
    rescoped() {
      pruned();
      return read();
    },
  };
}
