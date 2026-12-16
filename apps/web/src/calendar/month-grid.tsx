// Plan 475: Month, six weeks of days as hairline cells. Each week's all-day and multi-day events are bars across the
// days they cover (Week's band, a row each), its timed events lines under them in each day, as many as the cell's
// height holds, and "N more" that opens the day. A double-click on a day makes an all-day event there.

import { addDays, bandLayout, dayStart, inBand, onDay, type BandItem } from "@terno/client/calendar/view";
import type { Account, CalendarInfo, CalendarInstance } from "@terno/core";
import { t } from "@terno/i18n";
import { CategoryDot, categoryEdge, categorySoft } from "@terno/ui/components/category-dot";
import { cn } from "@terno/ui/lib/utils";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { calendarColor, dayNumber, instanceLabel, timeText, weekdayShort } from "@terno/client/calendar/format";
import { calendar, newEvent, openInstance, useCalendar } from "./state";

/** a line of a cell (an event's 20 px and the 1 px between) */
const LINE_PX = 21;
/** a cell's head: its padding and the day's number above the first line */
const HEAD_PX = 29;

export function MonthGrid({ days, anchor, instances, calendars, accounts }: { days: readonly number[]; anchor: number; instances: readonly CalendarInstance[]; calendars: readonly CalendarInfo[]; accounts: readonly Account[] }) {
  const selected = useCalendar((s) => s.selected);
  const byId = useMemo(() => new Map(calendars.map((c) => [c.id, c])), [calendars]);
  const month = new Date(anchor).getMonth();
  const today = dayStart(Date.now());
  const weeks = useMemo(() => Array.from({ length: Math.ceil(days.length / 7) }, (_, w) => days.slice(w * 7, w * 7 + 7)), [days]);
  // the lines a cell holds, from the weeks' height (read again as the window changes)
  const grid = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState(3);
  useLayoutEffect(() => {
    const el = grid.current;
    if (!el) return;
    const read = () => setLines(Math.max(1, Math.floor((el.clientHeight / weeks.length - HEAD_PX - 4) / LINE_PX)));
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, [weeks.length]);
  const color = (i: CalendarInstance) => calendarColor(byId.get(i.calendarId), accounts);
  const isSel = (i: CalendarInstance) => selected?.eventId === i.eventId && selected.occurrenceKey === i.occurrenceKey;
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="calendar-month">
      <div className="grid shrink-0 grid-cols-7 border-b border-hairline">
        {days.slice(0, 7).map((d) => (
          <div key={d} className="px-2 py-2 text-right text-xs text-muted-foreground">{weekdayShort(d)}</div>
        ))}
      </div>
      <div ref={grid} className="grid min-h-0 flex-1" style={{ gridTemplateRows: `repeat(${weeks.length}, minmax(0, 1fr))` }}>
        {weeks.map((week) => (
          <Week key={week[0]} week={week} lines={lines} month={month} today={today} instances={instances} color={color} isSel={isSel} />
        ))}
      </div>
    </div>
  );
}

function Week({ week, lines, month, today, instances, color, isSel }: { week: readonly number[]; lines: number; month: number; today: number; instances: readonly CalendarInstance[]; color: (i: CalendarInstance) => ReturnType<typeof calendarColor>; isSel: (i: CalendarInstance) => boolean }) {
  const band = useMemo(() => bandLayout(instances, week), [instances, week]);
  const timed = useMemo(() => week.map((d) => onDay(instances, d).filter((i) => !inBand(i))), [instances, week]);
  const bandRows = band.reduce((n, b) => Math.max(n, b.row + 1), 0);
  // every day holds all of it, or the week's bars keep a line for "N more" and the days show what's left above it
  const fits = timed.every((list) => bandRows + list.length <= lines);
  const barRows = fits ? bandRows : Math.min(bandRows, lines - 1);
  const shownBars = band.filter((b) => b.row < barRows);
  return (
    <div className="relative grid min-h-0 grid-cols-7">
      {week.map((d, index) => {
        const list = timed[index]!;
        const room = fits ? list.length : Math.max(0, lines - 1 - barRows);
        const shown = list.slice(0, room);
        const more = list.length - shown.length + band.filter((b) => b.row >= barRows && b.first <= index && b.last >= index).length;
        return (
          <div
            key={d}
            data-testid="calendar-month-day"
            className={cn("flex min-h-0 min-w-0 flex-col gap-px overflow-hidden border-b border-l border-hairline p-1", index === 0 && "border-l-0")}
            onDoubleClick={(e) => {
              if ((e.target as HTMLElement).closest("button")) return;
              void newEvent({ startMs: d, endMs: addDays(d, 1), allDay: true });
            }}
          >
            <span className={cn("ml-auto inline-flex size-6 shrink-0 items-center justify-center rounded-full text-xs tabular-nums", d === today ? "bg-primary font-medium text-primary-foreground" : new Date(d).getMonth() === month ? "text-foreground" : "text-muted-foreground")}>{dayNumber(d)}</span>
            {/* the bars' lines, kept clear */}
            {barRows > 0 && <div aria-hidden className="shrink-0" style={{ height: barRows * LINE_PX - 1 }} />}
            {shown.map((i) => (
              <button
                key={`${i.eventId}:${i.occurrenceKey}`}
                type="button"
                data-testid="calendar-event"
                onClick={() => void openInstance(i)}
                className={cn(
                  "flex h-5 min-w-0 shrink-0 items-center gap-1.5 rounded-sm px-1 text-left text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                  isSel(i) && "bg-muted",
                  i.myAnswer === "declined" && "text-muted-foreground line-through",
                )}
              >
                <span className="sr-only">{instanceLabel(i)}</span>
                <CategoryDot color={color(i)} />
                <span aria-hidden className="min-w-0 flex-1 truncate">{i.title || t("calendar.untitled")}</span>
                <span aria-hidden className="shrink-0 text-muted-foreground tabular-nums">{timeText(i.startMs)}</span>
              </button>
            ))}
            {more > 0 && (
              <button type="button" className="h-5 shrink-0 rounded-sm px-1 text-left text-xs text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring" onClick={() => { calendar.goTo(d); calendar.setView("day"); }}>
                {t("calendar.more", { count: more })}
              </button>
            )}
          </div>
        );
      })}
      {shownBars.map((b) => <Bar key={`${b.instance.eventId}:${b.instance.occurrenceKey}`} item={b} color={color(b.instance)} selected={isSel(b.instance)} />)}
    </div>
  );
}

/** an all-day or multi-day event across the days of the week it covers */
function Bar({ item, color, selected }: { item: BandItem; color: ReturnType<typeof calendarColor>; selected: boolean }) {
  const i = item.instance;
  return (
    <button
      type="button"
      data-testid="calendar-event"
      onClick={() => void openInstance(i)}
      className={cn(
        "absolute flex h-5 min-w-0 items-center truncate rounded-sm border-l-2 px-1.5 text-left text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
        categorySoft(color),
        categoryEdge(color),
        selected && "border",
        i.myAnswer === "declined" && "line-through",
      )}
      style={{ top: HEAD_PX + item.row * LINE_PX, left: `calc(${(item.first / 7) * 100}% + 4px)`, width: `calc(${((item.last - item.first + 1) / 7) * 100}% - 8px)` }}
    >
      <span className="sr-only">{instanceLabel(i)}</span>
      <span aria-hidden className="truncate">{i.title || t("calendar.untitled")}</span>
    </button>
  );
}
