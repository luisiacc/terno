// Plan 529: beside Day's hours, what they can't show: the next event in full, and the time still free.
import { calendarColor, spanText } from "@terno/client/calendar/format";
import { draftOf } from "@terno/client/calendar/editing";
import { dayOpenings, hiddenEvents } from "@terno/client/calendar/availability";
import { addDays, dayStart, inBand, onDay } from "@terno/client/calendar/view";
import type { Account, CalendarEventView, CalendarInfo, CalendarInstance } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { useEffect, useMemo, useState } from "react";
import { client } from "~/rpc/connection";
import { CalendarDot } from "./calendar-colors";
import { EventFacts } from "./event-details";
import { eventMenuProps } from "./event-menu";
import { useWorkingDays } from "./free-times";
import { eventKey, newEvent, openInstance, useCalendar } from "./state";
import { useNow } from "./use-now";
import { durationLabel } from "./zones";

const MIN = 60_000;

/** The event as its calendar has it (its guests, links and notes), read again when the calendars change. */
function useWhole(i: CalendarInstance | undefined): CalendarEventView | null {
  const [event, set] = useState<{ key: string; view: CalendarEventView | null } | null>(null);
  const key = i && eventKey(i);
  useEffect(() => {
    if (!i || !key) return;
    let live = true;
    let asked = 0;
    const read = () => {
      const mine = ++asked;
      void client.call("calendar.event", { id: i.eventId, occurrenceKey: i.recurring ? i.occurrenceKey : undefined })
        .then((view) => { if (live && mine === asked) set({ key, view }); }, () => {});
    };
    read();
    const off = client.on("calendar", read);
    return () => { live = false; off(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return event?.key === key ? event?.view ?? null : null;
}

/** The day's events in every calendar the window has, shown or not; null until they're all known. */
function useWholeDay(day: number, instances: readonly CalendarInstance[], calendars: readonly CalendarInfo[]): readonly CalendarInstance[] | null {
  const ready = useCalendar((s) => s.fromMs === day && s.toMs === addDays(day, 1));
  const state = useCalendar((s) => s.state);
  const [hidden, set] = useState<{ day: number; calendars: typeof calendars; events: readonly CalendarInstance[] | null }>();
  useEffect(() => {
    if (!ready) return;
    let live = true;
    void hiddenEvents(client, state, calendars, { startMs: day, endMs: addDays(day, 1) }, Date.now())
      .then((events) => { if (live) set({ day, calendars, events }); }, () => { if (live) set({ day, calendars, events: null }); });
    return () => { live = false; };
  }, [ready, day, state, calendars, instances]);
  return useMemo(() => ready && hidden?.day === day && hidden.calendars === calendars && hidden.events ? [...instances, ...hidden.events] : null, [ready, hidden, day, calendars, instances]);
}

export function DayPanel({ day, instances, calendars, accounts }: { day: number; instances: readonly CalendarInstance[]; calendars: readonly CalendarInfo[]; accounts: readonly Account[] }) {
  const now = useNow();
  const isToday = day === dayStart(now);
  const timed = useMemo(() => onDay(instances, day).filter((i) => !inBand(i) && i.status !== "cancelled" && i.myAnswer !== "declined"), [instances, day]);
  const next = isToday ? timed.find((i) => i.endMs > now) : timed[0];
  const event = useWhole(next);
  const home = next && calendars.find((c) => c.id === next.calendarId);
  const workDays = useWorkingDays();
  const minute = Math.floor(now / MIN) * MIN;
  const all = useWholeDay(day, instances, calendars);
  const free = useMemo(() => !all ? [] : dayOpenings(all, day, minute, Intl.DateTimeFormat().resolvedOptions().timeZone, workDays), [day, all, minute, workDays]);
  const until = next && isToday ? next.startMs - now : 0;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-5 py-3 text-sm">
      <div className="flex flex-col gap-3">
        <div className="flex min-h-6 items-baseline justify-between gap-2 text-xs text-muted-foreground">
          <h2 className="font-medium">{t(isToday ? "calendar.dayList" : "calendar.dayFirst")}</h2>
          {next && isToday && <span className="tabular-nums">{until > 0 ? t("calendar.startsIn", { time: durationLabel(Math.ceil(until / MIN)) }) : t("calendar.now")}</span>}
        </div>
        {next ? <>
          <button type="button" {...eventMenuProps(next)} data-testid="calendar-event" onClick={(e) => void openInstance(next, { keyboard: e.detail === 0 })}
            className="-mx-2 -my-1 flex flex-col gap-1 rounded-md px-2 py-1 text-left outline-none transition-colors pointer-fine:hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
            <span className="text-lg leading-6 font-semibold wrap-anywhere">{next.title || t("calendar.untitled")}</span>
            <span className="tabular-nums">{spanText(next)}</span>
            <span className="flex min-w-0 items-center gap-2 text-muted-foreground"><CalendarDot color={calendarColor(home, accounts)} /><span className="truncate">{home?.name}</span></span>
          </button>
          {event && <EventFacts event={event} draft={draftOf(event)} simulated={(home as { simulated?: boolean } | undefined)?.simulated} />}
        </> : <p className="text-muted-foreground">{t(isToday ? "calendar.dayDone" : "calendar.dayEmpty")}</p>}
      </div>
      {free.length > 0 && <div className="flex flex-col gap-1 border-t border-hairline pt-3" data-testid="calendar-day-free">
        <h2 className="min-h-6 text-xs font-medium text-muted-foreground">{t("calendar.freeTime")}</h2>
        {free.map((s) => {
          const time = spanText({ ...s, allDay: false });
          return <Button key={s.startMs} variant="ghost" size="sm" className="-mx-2 justify-between px-2 font-normal tabular-nums" title={t("calendar.newAt", { time })}
            onClick={() => void newEvent({ startMs: s.startMs, endMs: Math.min(s.endMs, s.startMs + 60 * MIN) })}>
            <span>{time}</span><span className="text-muted-foreground">{durationLabel(Math.round((s.endMs - s.startMs) / MIN))}</span>
          </Button>;
        })}
      </div>}
    </div>
  );
}
