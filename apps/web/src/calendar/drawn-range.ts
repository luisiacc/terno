import { instantOfTime } from "@terno/client/calendar/draft";
import { dayStart, type CalendarView, type ViewRange } from "@terno/client/calendar/view";
import { useEffect, useState } from "react";
import { useDateReturn } from "./date-return";
import { useCalendar, useEditing } from "./state";

/** a read slower than this doesn't keep the dates left behind */
const HOLD_MS = 100;

interface Drawn { view: CalendarView; anchor: number; range: ViewRange }

/**
 * The dates drawn. Paging moves the title at once, and the page once the next dates' events are read: drawn before that,
 * it has the last dates' events, so the all-day band folds and the hours under it jump there and back.
 */
export function useDrawnRange(view: CalendarView, anchor: number, range: ViewRange): Drawn {
  const behind = useCalendar((s) => s.loading && (s.fromMs !== range.fromMs || s.toMs !== range.toMs));
  // the way back puts the hours where they were itself
  const returning = useDateReturn((s) => !!s.restore);
  // a new event's card stands beside its block, so its dates are drawn at once
  const naming = useEditing(({ editing: e }) => !!e && !e.event
    && range.days.includes(dayStart(instantOfTime(e.draft.start, Intl.DateTimeFormat().resolvedOptions().timeZone))));
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!behind) return;
    const timer = window.setTimeout(() => setLate(true), HOLD_MS);
    return () => {
      window.clearTimeout(timer);
      setLate(false);
    };
  }, [behind]);
  const [drawn, setDrawn] = useState<Drawn>({ view, anchor, range });
  // List has no band, and names the day being read itself
  if (behind && !late && !returning && !naming && drawn.view === view && view !== "list") return drawn;
  const next = { view, anchor, range };
  if (drawn.view !== view || drawn.anchor !== anchor || drawn.range !== range) setDrawn(next);
  return next;
}
