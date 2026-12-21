// Plan 475: List (the owner's answer 7), what's coming as a list: each day with events under its heading (today and
// tomorrow named), from the anchor day through List's stretch, an event on each day it occupies. What's over
// is faded. Virtualized, as every list is.

import { useNow } from "./use-now";
import { addDays, dateDay, dayStart, onDay } from "@terno/client/calendar/view";
import type { Account, CalendarInfo, CalendarInstance } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { CalendarDot } from "~/calendar/calendar-colors";
import { cn } from "@terno/ui/lib/utils";
import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual";
import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { eventMenuProps } from "./event-menu";
import { calendarColor, dayLong, instanceLabel, spanText, timeText } from "@terno/client/calendar/format";
import { spaceKey } from "~/lib/spaces";
import { useApp } from "~/state/app";
import { setCalendarVisibility } from "./calendar-preferences";
import { listPosition, openInstance, useCalendar } from "./state";

type Row = { kind: "day"; day: number; count: number } | { kind: "event"; day: number; heading: number; instance: CalendarInstance };
const DAY_PX = 40;
const EVENT_PX = 34;

function dayTime(i: CalendarInstance, day: number) {
  if ((i.allDay ? dateDay(i.startMs) : i.startMs) >= day) return spanText(i);
  if (!i.allDay && i.endMs <= addDays(day, 1)) return t("calendar.endsAt", { time: timeText(i.endMs) });
  return t("calendar.continues");
}

/** `empty`: what it says with nothing to show (List's six weeks by default; Day's list says the day) */
export function Agenda({ days, instances, calendars, accounts, empty }: { days: readonly number[]; instances: readonly CalendarInstance[]; calendars: readonly CalendarInfo[]; accounts: readonly Account[]; empty?: string }) {
  const besideDay = days.length === 1;
  const selected = useCalendar((s) => s.selected);
  const byId = useMemo(() => new Map(calendars.map((c) => [c.id, c])), [calendars]);
  const rows = useMemo<Row[]>(() => {
    const result: Row[] = [];
    for (const day of days) {
      const list = onDay(instances, day);
      if (!list.length) continue;
      const heading = result.length;
      result.push({ kind: "day", day, count: list.length });
      for (const instance of list) result.push({ kind: "event", day, heading, instance });
    }
    return result;
  }, [days, instances]);
  const now = useNow();
  const today = dayStart(now);
  const remaining = besideDay && days[0] === today ? rows.filter((r) => r.kind === "event" && (r.instance.allDay ? dateDay(r.instance.endMs) : r.instance.endMs) > now).length : null;
  const next = rows.findIndex((r) => r.kind === "event" && r.day === today && !r.instance.allDay && r.instance.startMs > now);
  const scroller = useRef<HTMLDivElement>(null);
  const start = days[0]!;
  const key = `${start}:${useApp(spaceKey)}`;
  const ready = useCalendar((s) => !besideDay && s.fromMs === start && s.toMs === addDays(start, days.length));
  const populated = rows.length > 0;
  // Keep just the current heading when its events scroll beyond the overscan.
  const rangeExtractor = useCallback((range: Range) => {
    const indexes = defaultRangeExtractor(range);
    const first = rows[range.startIndex];
    if (first?.kind === "event" && first.heading < indexes[0]!) indexes.unshift(first.heading);
    return indexes;
  }, [rows]);
  const eventHeight = besideDay ? 52 : EVENT_PX;
  const headingSpace = DAY_PX + (besideDay ? 0 : 4);
  // A move can shift a heading to a former event slot without changing the row count.
  const getItemKey = useCallback((index: number) => {
    const row = rows[index]!;
    return row.kind === "day" ? `d${row.day}` : `e${row.day}:${row.instance.eventId}:${row.instance.occurrenceKey}`;
  }, [rows]);
  const virtual = useVirtualizer({
    scrollPaddingStart: headingSpace,
    initialOffset: !besideDay && listPosition.key === key ? listPosition.offset : 0,
    count: rows.length, getScrollElement: () => scroller.current, rangeExtractor, getItemKey,
    estimateSize: (i) => rows[i]!.kind === "day" ? headingSpace : eventHeight, overscan: 8,
  });
  // On a view change the first frame can still have only a day's events. Wait for the full range.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!ready || !el) return;
    listPosition.current = el;
    el.scrollTop = listPosition.key === key ? listPosition.offset : 0;
    return () => {
      listPosition.key = key;
      listPosition.offset = el.scrollTop;
      listPosition.current = null;
    };
  }, [key, ready, populated]);
  const pendingFocus = useRef<string | null>(null);
  const focusRow = () => {
    if (!pendingFocus.current) return;
    const button = scroller.current?.querySelector<HTMLButtonElement>(`[data-agenda-key="${CSS.escape(pendingFocus.current)}"]`);
    if (!button) return;
    pendingFocus.current = null;
    button.focus({ preventScroll: true });
  };
  useLayoutEffect(focusRow);
  if (!populated) {
    // nothing because every calendar is hidden: said so, with the way back
    const hidden = calendars.length > 0 && calendars.every((c) => !c.visible);
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-muted-foreground" data-testid="calendar-agenda-empty">
        {hidden ? t("calendar.list.hidden") : (empty ?? t("calendar.list.empty"))}
        {hidden && (
          <Button size="sm" variant="outline" onClick={() => setCalendarVisibility(calendars, null)} data-testid="calendar-show-all">
            {t("calendar.showAll")}
          </Button>
        )}
      </div>
    );
  }
  return (
    <div ref={scroller} style={{ scrollPaddingTop: headingSpace }} className="min-h-0 flex-1 overflow-y-auto" data-testid="calendar-agenda">
      <ul className="relative w-full" style={{ height: virtual.getTotalSize() }}>
        {virtual.getVirtualItems().map((v) => {
          const row = rows[v.index]!;
          if (row.kind === "day")
            return (
              <li key={v.key} className="pointer-events-none absolute inset-x-px z-10" style={{ top: v.start, height: v.size + row.count * eventHeight }}>
                <h2 className="pointer-events-auto sticky top-0 flex items-center gap-2 border-t border-hairline bg-background px-6 text-sm" style={{ height: DAY_PX }} data-testid="calendar-agenda-day">
                  {besideDay ? (
                    <>
                      <span className="font-medium">{t("calendar.dayList")}</span>
                      <span className="ml-auto text-xs text-muted-foreground tabular-nums">{remaining === null ? row.count : t("calendar.leftToday", { count: remaining })}</span>
                    </>
                  ) : row.day === today || row.day === addDays(today, 1) ? (
                    <>
                      <span className="font-semibold">{t(row.day === today ? "calendar.today" : "calendar.tomorrow")}</span>
                      <span className="text-muted-foreground">{dayLong(row.day)}</span>
                    </>
                  ) : (
                    <span className="font-semibold">{dayLong(row.day)}</span>
                  )}
                  {!besideDay && row.day === today && <span className="ml-auto text-xs font-medium text-destructive-ink tabular-nums" data-testid="calendar-list-now">{t("calendar.now")} · {timeText(now)}</span>}
                </h2>
              </li>
            );
          const i = row.instance;
          const sel = selected?.eventId === i.eventId && selected.occurrenceKey === i.occurrenceKey;
          const over = (i.allDay ? dateDay(i.endMs) : i.endMs) <= now;
          const ongoing = !i.allDay && i.startMs <= now && !over;
          return (
            <li key={v.key} className="absolute inset-x-0 px-3" style={{ top: v.start, height: v.size }}>
              {v.index === next && <div aria-hidden className="pointer-events-none absolute inset-x-6 top-0 border-t border-destructive" />}
              <button
                data-agenda-key={v.key}
                onKeyDown={(e) => {
                  if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
                  e.preventDefault();
                  const step = e.key === "ArrowDown" ? 1 : -1;
                  let index = v.index + step;
                  if (rows[index]?.kind === "day") index += step;
                  if (rows[index]?.kind !== "event") return;
                  pendingFocus.current = getItemKey(index);
                  virtual.scrollToIndex(index, { align: "auto" });
                  focusRow();
                }}
                type="button"
                {...eventMenuProps(i)}
                data-testid="calendar-event"
                title={[instanceLabel(i), byId.get(i.calendarId)?.name].filter(Boolean).join(" · ")}
                onClick={(e) => void openInstance(i, { keyboard: e.detail === 0 })}
                className={cn("flex h-full w-full min-w-0 items-center gap-3 rounded-md border-b border-transparent bg-clip-padding px-3 text-left text-sm outline-none transition-colors pointer-fine:hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", sel && "bg-muted inset-ring inset-ring-primary", over && "text-muted-foreground", ongoing && "bg-primary/5", i.myAnswer === "declined" && "text-muted-foreground line-through")}
              >
                <span className="sr-only">{instanceLabel(i)}</span>
                {!besideDay && <span aria-hidden className="w-40 shrink-0 truncate text-muted-foreground tabular-nums">{dayTime(i, row.day)}</span>}
                <CalendarDot color={calendarColor(byId.get(i.calendarId), accounts)} />
                <span aria-hidden className={cn("min-w-0 flex-1", besideDay ? "flex flex-col" : "flex items-baseline gap-2")}>
                  <span className={cn("min-w-0 shrink truncate", over ? "font-normal" : "font-semibold")}>{i.title || t("calendar.untitled")}</span>
                  {besideDay ? (
                    <span className="truncate text-xs text-muted-foreground tabular-nums">{ongoing && t("calendar.now") + " · "}{spanText(i)}{i.location && ` · ${i.location}`}</span>
                  ) : i.location && <span data-calendar-location className="min-w-0 max-w-1/2 truncate text-muted-foreground">· {i.location}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
