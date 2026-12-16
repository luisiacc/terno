import { addDays, dayStart } from "@terno/client/calendar/view";
import type { RpcLike } from "@terno/client/rpc";
import { useEffect, useState } from "react";
import { calendarRunning, nowMinutes, type PhoneCalendar } from "./calendar";
import { useShown } from "./use-shown";

/**
 * Plan 475 stage 5: what the Calendar tab keeps going, only while it's shown: in front (its event sheet included) and the
 * app on the screen (`useShown`). Behind other apps, or on another tab, nothing reads, listens or ticks (Astra's review of
 * stage 5's phone tab, #12).
 */

/** While the tab is shown the Calendar runs (`calendarRunning`); Calendar turned off here meanwhile: `leave` (stable). */
export function useCalendarShown(client: RpcLike, calendar: PhoneCalendar, on: boolean, leave: () => void): void {
  const shown = useShown();
  useEffect(() => {
    if (!shown) return;
    if (!on) return leave();
    return calendarRunning(client, calendar);
  }, [shown, on, client, calendar, leave]);
}

/** The day the strip calls today: moved at midnight while the tab is shown (one timer, to the next midnight). */
export function useToday(): number {
  const shown = useShown();
  const [today, setToday] = useState(() => dayStart(Date.now()));
  useEffect(() => {
    if (!shown) return;
    setToday(dayStart(Date.now()));
    const timer = setTimeout(() => setToday(dayStart(Date.now())), Math.max(1000, addDays(dayStart(Date.now()), 1) - Date.now()));
    return () => clearTimeout(timer);
  }, [shown, today]);
  return today;
}

/** How long until Day's now line next moves: the next minute while `day` is today (its midnight at the latest); null on another day. */
export function nextTick(day: number, now: number): number | null {
  if (nowMinutes(day, now) === null) return null;
  return Math.min(60_000 - (now % 60_000), addDays(day, 1) - now);
}

/**
 * Day's now line on `day` (minutes into it; null on another day), moving once a minute while shown and only on today.
 * `today` is the strip's (moved at midnight): a day shown that becomes today then gets its line (Astra's verification of
 * the phone tab's fixes, #8).
 */
export function useNowLine(day: number, today: number): number | null {
  const shown = useShown();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!shown) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const at = Date.now();
      setNow(at);
      const wait = nextTick(day, at);
      // (past midnight, the day shown isn't today: nothing ticks)
      if (wait !== null) timer = setTimeout(tick, wait);
    };
    tick();
    return () => clearTimeout(timer);
  }, [day, today, shown]);
  return nowMinutes(day, now);
}
