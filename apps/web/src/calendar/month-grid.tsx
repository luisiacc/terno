// Plan 475: Month, six weeks of days as hairline cells, each with as many of its events as fit and "N more" that opens the
// day. A double-click on a day makes an all-day event there.

import { addDays, dayStart, inBand, onDay } from "@terno/client/calendar/view";
import type { Account, CalendarInfo, CalendarInstance } from "@terno/core";
import { t } from "@terno/i18n";
import { CategoryDot, categoryEdge, categorySoft } from "@terno/ui/components/category-dot";
import { cn } from "@terno/ui/lib/utils";
import { useMemo } from "react";
import { calendarColor, dayNumber, instanceLabel, timeText, weekdayShort } from "@terno/client/calendar/format";
import { calendar, newEvent, openInstance, useCalendar } from "./state";

/** events a cell shows before "N more" */
const PER_CELL = 3;

export function MonthGrid({ days, anchor, instances, calendars, accounts }: { days: readonly number[]; anchor: number; instances: readonly CalendarInstance[]; calendars: readonly CalendarInfo[]; accounts: readonly Account[] }) {
  const selected = useCalendar((s) => s.selected);
  const byId = useMemo(() => new Map(calendars.map((c) => [c.id, c])), [calendars]);
  const month = new Date(anchor).getMonth();
  const today = dayStart(Date.now());
  const cells = useMemo(() => days.map((d) => onDay(instances, d)), [days, instances]);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="calendar-month">
      <div className="grid shrink-0 grid-cols-7 border-b border-hairline">
        {days.slice(0, 7).map((d) => (
          <div key={d} className="px-2 py-2 text-right text-xs text-muted-foreground">{weekdayShort(d)}</div>
        ))}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-7 grid-rows-6">
        {days.map((d, index) => {
          const list = cells[index]!;
          const shown = list.slice(0, list.length > PER_CELL ? PER_CELL - 1 : PER_CELL);
          const more = list.length - shown.length;
          return (
            <div
              key={d}
              data-testid="calendar-month-day"
              className={cn("flex min-h-0 min-w-0 flex-col gap-px overflow-hidden border-b border-l border-hairline p-1", index % 7 === 0 && "border-l-0")}
              onDoubleClick={(e) => {
                if ((e.target as HTMLElement).closest("button")) return;
                void newEvent({ startMs: d, endMs: addDays(d, 1), allDay: true });
              }}
            >
              <span className={cn("ml-auto inline-flex size-6 items-center justify-center rounded-full text-xs tabular-nums", d === today ? "bg-primary font-medium text-primary-foreground" : new Date(d).getMonth() === month ? "text-foreground" : "text-muted-foreground")}>{dayNumber(d)}</span>
              {shown.map((i) => {
                const color = calendarColor(byId.get(i.calendarId), accounts);
                const sel = selected?.eventId === i.eventId && selected.occurrenceKey === i.occurrenceKey;
                return (
                  <button
                    key={`${i.eventId}:${i.occurrenceKey}`}
                    type="button"
                    data-testid="calendar-event"
                    onClick={() => void openInstance(i)}
                    className={cn(
                      "flex h-5 min-w-0 shrink-0 items-center gap-1.5 rounded-sm px-1 text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      inBand(i) ? cn("border-l-2 font-medium", categorySoft(color), categoryEdge(color)) : "hover:bg-muted",
                      sel && (inBand(i) ? "border" : "bg-muted"),
                      i.myAnswer === "declined" && (inBand(i) ? "line-through" : "text-muted-foreground line-through"),
                    )}
                  >
                    <span className="sr-only">{instanceLabel(i)}</span>
                    {!inBand(i) && <CategoryDot color={color} />}
                    <span aria-hidden className="min-w-0 flex-1 truncate">{i.title || t("calendar.untitled")}</span>
                    {!inBand(i) && <span aria-hidden className="shrink-0 text-muted-foreground tabular-nums">{timeText(i.startMs)}</span>}
                  </button>
                );
              })}
              {more > 0 && (
                <button type="button" className="h-5 shrink-0 rounded-sm px-1 text-left text-xs text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring" onClick={() => { calendar.goTo(d); calendar.setView("day"); }}>
                  {t("calendar.more", { count: more })}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
