import type { CalendarInstance } from "@terno/core";

export type Instances = readonly CalendarInstance[];
type Change = { moved: [CalendarInstance, CalendarInstance][]; gone: CalendarInstance[]; came: CalendarInstance[] };

const sameTime = (a: CalendarInstance, b: CalendarInstance) => a.startMs === b.startMs && a.endMs === b.endMs && a.allDay === b.allDay;

/** another id for the same event (one calendar's event is never another's) */
const alike = (a: CalendarInstance, b: CalendarInstance) => a.calendarId === b.calendarId && a.title === b.title;

/** Which event is which between two reads of the same dates. An unclear match is one gone and one come, never a glide. */
export function pairEvents(was: Instances, now: Instances): Change {
  const ids = new Map<number, { was: CalendarInstance[]; now: CalendarInstance[] }>();
  for (const [list, side] of [[was, "was"], [now, "now"]] as const) {
    for (const i of list) {
      let of = ids.get(i.eventId);
      if (!of) ids.set(i.eventId, (of = { was: [], now: [] }));
      of[side].push(i);
    }
  }
  const pairs: [CalendarInstance, CalendarInstance][] = [];
  let gone: CalendarInstance[] = [];
  let came: CalendarInstance[] = [];
  for (const of of ids.values()) {
    const left = new Map(of.now.map((i) => [i.occurrenceKey, i]));
    const lost = of.was.filter((w) => {
      const n = left.get(w.occurrenceKey);
      if (n) pairs.push([w, n]);
      return !left.delete(w.occurrenceKey);
    });
    // a time makes its key: a single event moved, or a whole series, has none of the keys it had
    if (lost.length === of.was.length && lost.length === left.size) {
      const inOrder = (a: CalendarInstance, b: CalendarInstance) => a.startMs - b.startMs;
      const next = [...left.values()].sort(inOrder);
      lost.sort(inOrder).forEach((w, n) => pairs.push([w, next[n]!]));
    } else {
      gone.push(...lost);
      came.push(...left.values());
    }
  }
  // an occurrence made its own event, or a series split: another id where it already was
  came = came.filter((c) => {
    const same = gone.find((g) => alike(g, c) && sameTime(g, c));
    if (same) gone = gone.filter((g) => g !== same);
    return !same;
  });
  // (and back at its own time by an Undo: the one that went is the one that came)
  const [from, ...others] = gone;
  const to = came[0];
  if (from && to && !others.length && came.length === 1 && from.eventId !== to.eventId && alike(from, to)) {
    pairs.push([from, to]);
    gone = came = [];
  }
  return { moved: pairs.filter(([a, b]) => !sameTime(a, b)), gone, came };
}
