// Plan 475: Month, whole weeks of days as hairline cells. Each week's all-day and multi-day events are bars across the
// days they cover (Week's band, a row each), its timed events lines under them in each day (right under the bars that
// day has, not every bar of the week), as many as the cell's height holds, and "N more" that shows the whole day in a
// popover there. A double-click on a day makes an all-day event there.

import { useNow } from "./use-now";
import { addDays, bandLayout, dayDate, dayStart, inBand, onDay, type BandItem } from "@terno/client/calendar/view";
import type { Account, CalendarInfo, CalendarInstance } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { CalendarDot, calendarPaint, calendarTint } from "~/calendar/calendar-colors";
import { Popover, PopoverContent, PopoverTrigger } from "@terno/ui/components/popover";
import { cn } from "@terno/ui/lib/utils";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { EventMenu, eventMenuProps } from "./event-menu";
import { calendarColor, compactTime, dayLong, dayNumber, instanceLabel, timeText, weekdayShort } from "@terno/client/calendar/format";
import { wrappingRows } from "./month-lines";
import { openDay, newEvent, openInstance, useCalendar, useEditing } from "./state";

/** a line of a cell (an event's 18 px and the 1 px between) */
const LINE_PX = 19;
/** a cell's head: its padding and the day's number above the first line */
const HEAD_PX = 29;

export function MonthGrid({ days, anchor, instances, calendars, accounts }: { days: readonly number[]; anchor: number; instances: readonly CalendarInstance[]; calendars: readonly CalendarInfo[]; accounts: readonly Account[] }) {
  const draftDate = useEditing((s) => {
    const start = s.editing?.draft.start;
    return !s.editing?.event && start?.kind === "date" ? start.date : null;
  });
  const selected = useCalendar((s) => s.selected);
  const byId = useMemo(() => new Map(calendars.map((c) => [c.id, c])), [calendars]);
  const month = new Date(anchor).getMonth();
  const now = useNow();
  const today = dayStart(now);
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
          <Week draftDate={draftDate} key={week[0]} week={week} anchor={dayStart(anchor)} lines={lines} month={month} today={today} now={now} instances={instances} color={color} isSel={isSel} />
        ))}
      </div>
    </div>
  );
}

function Week({ draftDate, week, anchor, lines, month, today, now, instances, color, isSel }: { draftDate: string | null; week: readonly number[]; anchor: number; lines: number; month: number; today: number; now: number; instances: readonly CalendarInstance[]; color: (i: CalendarInstance) => ReturnType<typeof calendarColor>; isSel: (i: CalendarInstance) => boolean }) {
  const band = useMemo(() => bandLayout(instances, week), [instances, week]);
  const timed = useMemo(() => week.map((d) => onDay(instances, d).filter((i) => !inBand(i))), [instances, week]);
  // the bars' lines each day has (its lowest bar's), not the week's
  const dayBars = week.map((_, index) => band.reduce((n, b) => (b.first <= index && b.last >= index ? Math.max(n, b.row + 1) : n), 0));
  const bandRows = Math.max(0, ...dayBars);
  // every day holds all of it, or the bars keep a line for "N more" and each day shows what's left under its own
  const fits = week.every((_, index) => dayBars[index]! + timed[index]!.length <= lines);
  const barRows = fits ? bandRows : Math.min(bandRows, lines - 1);
  const shownBars = band.filter((b) => b.row < barRows);
  return (
    <div className="relative grid min-h-0 grid-cols-7">
      {week.map((d, index) => {
        const list = timed[index]!;
        const bars = Math.min(dayBars[index]!, barRows);
        const hiddenBars = band.filter((b) => b.row >= barRows && b.first <= index && b.last >= index).length;
        const room = lines - bars;
        const all = list.length + hiddenBars <= room;
        const shown = all ? list : list.slice(0, Math.max(0, room - 1));
        const more = list.length - shown.length + hiddenBars;
        const wrap = wrappingRows(shown, room - (more ? 1 : 0));
        const outside = new Date(d).getMonth() !== month;
        return (
          <div
            key={d}
            data-testid="calendar-month-day"
            data-calendar-draft-day={draftDate && draftDate === dayDate(d) ? draftDate : undefined}
            data-outside={outside || undefined}
            data-selected={d === anchor || undefined}
            className={cn("flex min-h-0 min-w-0 flex-col gap-px overflow-hidden border-b border-l border-hairline p-1 @container data-calendar-draft-day:inset-ring-2 data-calendar-draft-day:inset-ring-primary", index === 0 && "border-l-0", outside && "bg-muted/20", d === anchor && "bg-primary/5", d === today && "bg-primary/5")}
            onDoubleClick={(e) => {
              if ((e.target as HTMLElement).closest("button")) return;
              void newEvent({ startMs: d, endMs: addDays(d, 1), allDay: true });
            }}
          >
            <Button variant="ghost" size="icon-xs" aria-label={dayLong(d)} aria-current={d === today ? "date" : undefined}
              className={cn("ml-auto size-6 shrink-0 rounded-full text-xs tabular-nums", d === today
                ? "bg-primary font-semibold text-primary-foreground hover:bg-primary hover:text-primary-foreground dark:hover:bg-primary press:bg-primary dark:press:bg-primary" : outside && "text-muted-foreground")}
              onClick={(e) => openDay(d, e.detail === 0)}>{dayNumber(d)}</Button>
            {/* the day's bars' lines, kept clear */}
            {bars > 0 && <div aria-hidden className="shrink-0" style={{ height: bars * LINE_PX - 1 }} />}
            {shown.map((i, row) => <Line muted={outside || i.endMs <= now} wrap={wrap.has(row)} stackTime={wrap.size === shown.length} key={`${i.eventId}:${i.occurrenceKey}`} instance={i} color={color(i)} selected={isSel(i)} />)}
            {more > 0 && <More day={d} count={more} instances={instances} color={color} isSel={isSel} />}
          </div>
        );
      })}
      {shownBars.map((b) => <Bar key={`${b.instance.eventId}:${b.instance.occurrenceKey}`} item={b} color={color(b.instance)} selected={isSel(b.instance)} />)}
    </div>
  );
}

/** Stack starts where every row can fit one. A dense day still needs a start time for each event. */
function Line({ instance: i, color, selected, wide, muted, wrap, stackTime, onOpened }: { stackTime?: boolean; muted?: boolean; wrap?: boolean; instance: CalendarInstance; color: ReturnType<typeof calendarColor>; selected: boolean; wide?: boolean; onOpened?: () => void }) {
  return (
    <button
      type="button"
      {...eventMenuProps(i)}
      data-testid="calendar-event"
      title={instanceLabel(i)}
      onClick={(e) => {
        onOpened?.();
        void openInstance(i, { keyboard: e.detail === 0 });
      }}
      className={cn(
        wrap ? "min-h-4.5 max-h-9" : "h-4.5",
        stackTime && "@max-[10rem]:grid @max-[10rem]:grid-cols-[auto_minmax(0,1fr)] @max-[10rem]:gap-y-0",
        "flex min-w-0 shrink-0 items-center gap-1 rounded-sm px-1 text-left text-xs leading-4 @max-[10rem]:px-0.5 @max-[10rem]:text-2xs @max-[10rem]:leading-4 outline-none transition-colors pointer-fine:hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
        muted && !selected && "text-muted-foreground",
        selected && "bg-muted inset-ring inset-ring-primary",
        i.myAnswer === "declined" && "text-muted-foreground line-through",
      )}
    >
      <span className="sr-only">{instanceLabel(i)}</span>
      <CalendarDot color={color} />
      <span aria-hidden className={cn("min-w-0 flex-1 truncate", stackTime ? "@min-[10rem]:line-clamp-2 @min-[10rem]:whitespace-normal @min-[10rem]:wrap-break-word" : wrap && "line-clamp-2 whitespace-normal wrap-break-word")}>{i.title || t("calendar.untitled")}</span>
      <span aria-hidden data-calendar-start className={cn("shrink-0 text-muted-foreground tabular-nums", !wide && "text-2xs", stackTime && "col-start-2")}>
        {i.allDay ? t("calendar.allDay") : wide ? timeText(i.startMs) : compactTime(i.startMs)}
      </span>
    </button>
  );
}

/** "N more": the whole day in a popover, where it is (Month stays). */
function More({ day, count, instances, color, isSel }: { day: number; count: number; instances: readonly CalendarInstance[]; color: (i: CalendarInstance) => ReturnType<typeof calendarColor>; isSel: (i: CalendarInstance) => boolean }) {
  const [open, setOpen] = useState(false);
  const all = open ? onDay(instances, day) : [];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button type="button" data-testid="calendar-more" className="h-4.5 shrink-0 truncate rounded-sm bg-muted/60 px-1 text-left text-xs font-medium text-foreground outline-none transition-colors pointer-fine:hover:bg-muted pointer-fine:hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            {t("calendar.more", { count })}
          </button>
        }
      />
      <PopoverContent side="bottom" align="start" sideOffset={4} className="w-64 gap-1.5 p-2" aria-label={dayLong(day)} data-testid="calendar-more-day">
        <p className="px-1 pt-0.5 pb-1 text-xs font-medium text-muted-foreground">{dayLong(day)}</p>
        <EventMenu onAction={() => setOpen(false)}>
          {all.map((i) => <Line key={`${i.eventId}:${i.occurrenceKey}`} instance={i} color={color(i)} selected={isSel(i)} wide onOpened={() => setOpen(false)} />)}
        </EventMenu>
      </PopoverContent>
    </Popover>
  );
}

/** an all-day or multi-day event across the days of the week it covers */
function Bar({ item, color, selected }: { item: BandItem; color: ReturnType<typeof calendarColor>; selected: boolean }) {
  const i = item.instance;
  return (
    <button
      type="button"
      {...eventMenuProps(i)}
      data-testid="calendar-event"
      title={instanceLabel(i)}
      onClick={(e) => void openInstance(i, { keyboard: e.detail === 0 })}
      className={cn(
        "absolute flex h-4.5 min-w-0 items-center truncate rounded-sm px-1.5 text-left text-xs font-medium outline-none transition-shadow pointer-fine:hover:inset-ring pointer-fine:hover:inset-ring-current focus-visible:ring-2 focus-visible:ring-ring",
        calendarTint,
        selected && "border px-1.25",
        i.myAnswer === "declined" && "line-through",
      )}
      style={{ ...calendarPaint(color), top: HEAD_PX + item.row * LINE_PX, left: `calc(${(item.first / 7) * 100}% + 4px)`, width: `calc(${((item.last - item.first + 1) / 7) * 100}% - 8px)` }}
    >
      <span className="sr-only">{instanceLabel(i)}</span>
      <span aria-hidden className="truncate">{i.title || t("calendar.untitled")}</span>
    </button>
  );
}
