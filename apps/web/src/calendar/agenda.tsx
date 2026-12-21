// Plan 475: List (the owner's answer 7), what's coming as a list: each day with events beside its date (today and
// tomorrow named, plan 529), from the anchor day through List's stretch, an event on each day it occupies. What's over
// is faded. The day at the top drives the toolbar's title and the small month. Virtualized, as every list is.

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
import { calendarColor, dayLong, dayShort, instanceLabel, spanText, timeText } from "@terno/client/calendar/format";
import { spaceKey } from "~/lib/spaces";
import { useApp } from "~/state/app";
import { setCalendarVisibility } from "./calendar-preferences";
import { calendar, listPosition, openInstance, useCalendar, useListDay } from "./state";

type Row = { kind: "day"; day: number; count: number } | { kind: "event"; day: number; heading: number; instance: CalendarInstance };
/** the space between two days, their hairline halfway */
const DAY_PX = 13;
const EVENT_PX = 36;

function dayTime(i: CalendarInstance, day: number) {
  if ((i.allDay ? dateDay(i.startMs) : i.startMs) >= day) return spanText(i);
  if (!i.allDay && i.endMs <= addDays(day, 1)) return t("calendar.endsAt", { time: timeText(i.endMs) });
  return t("calendar.continues");
}

export function Agenda({ days, instances, calendars, accounts }: { days: readonly number[]; instances: readonly CalendarInstance[]; calendars: readonly CalendarInfo[]; accounts: readonly Account[] }) {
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
  const next = rows.findIndex((r) => r.kind === "event" && r.day === today && !r.instance.allDay && r.instance.startMs > now);
  const scroller = useRef<HTMLDivElement>(null);
  const start = days[0]!;
  const key = `${start}:${useApp(spaceKey)}`;
  const ready = useCalendar((s) => s.fromMs === start && s.toMs === addDays(start, days.length));
  const populated = rows.length > 0;
  // Keep just the current heading when its events scroll beyond the overscan.
  const rangeExtractor = useCallback((range: Range) => {
    const indexes = defaultRangeExtractor(range);
    const first = rows[range.startIndex];
    if (first?.kind === "event" && first.heading < indexes[0]!) indexes.unshift(first.heading);
    return indexes;
  }, [rows]);
  // A move can shift a heading to a former event slot without changing the row count.
  const getItemKey = useCallback((index: number) => {
    const row = rows[index]!;
    return row.kind === "day" ? `d${row.day}` : `e${row.day}:${row.instance.eventId}:${row.instance.occurrenceKey}`;
  }, [rows]);
  const virtual = useVirtualizer({
    scrollPaddingStart: DAY_PX,
    initialOffset: listPosition.key === key ? listPosition.offset : 0,
    count: rows.length, getScrollElement: () => scroller.current, rangeExtractor, getItemKey,
    estimateSize: (i) => rows[i]!.kind === "day" ? DAY_PX : EVENT_PX, overscan: 8,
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
  // the last row whose top has passed the edge: its day is the one being read
  const top = populated ? rows[virtual.range?.startIndex ?? 0]?.day : undefined;
  useLayoutEffect(() => useListDay.setState({ day: ready ? top : undefined }), [ready, top]);
  useLayoutEffect(() => () => useListDay.setState({ day: undefined }), []);
  const onward = <Button size="sm" variant="outline" onClick={() => { listPosition.offset = 0; calendar.step(1); }} data-testid="calendar-list-onward">{t("calendar.list.next")}</Button>;
  if (!populated) {
    // nothing because every calendar is hidden: said so, with the way back
    const hidden = calendars.length > 0 && calendars.every((c) => !c.visible);
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-muted-foreground" data-testid="calendar-agenda-empty">
        {t(hidden ? "calendar.list.hidden" : "calendar.list.empty")}
        {hidden ? (
          <Button size="sm" variant="outline" onClick={() => setCalendarVisibility(calendars, null)} data-testid="calendar-show-all">
            {t("calendar.showAll")}
          </Button>
        ) : onward}
      </div>
    );
  }
  return (
    <div ref={scroller} style={{ scrollPaddingTop: DAY_PX }} className="min-h-0 flex-1 overflow-y-auto" data-testid="calendar-agenda">
      <ul className="relative w-full" style={{ height: virtual.getTotalSize() }}>
        {virtual.getVirtualItems().map((v) => {
          const row = rows[v.index]!;
          if (row.kind === "day") {
            const named = row.day === today ? "calendar.today" : row.day === addDays(today, 1) ? "calendar.tomorrow" : null;
            return (
              <li key={v.key} className="pointer-events-none absolute inset-x-0 border-t border-hairline first:border-t-0" style={{ top: v.start + DAY_PX / 2 - 0.5, height: DAY_PX / 2 + 0.5 + row.count * EVENT_PX }}>
                <h2 className="sticky top-1.5 flex w-44 flex-col ps-6 pt-1.5 text-sm max-[1200px]:w-36" data-testid="calendar-agenda-day" aria-label={[named && t(named), dayLong(row.day)].filter(Boolean).join(", ")}>
                  <span className="leading-9 font-semibold">{named ? t(named) : dayShort(row.day)}</span>
                  {named && row.count > 1 && <span className="-mt-1.5 text-xs font-normal text-muted-foreground">{dayShort(row.day)}</span>}
                </h2>
              </li>
            );
          }
          const i = row.instance;
          const home = byId.get(i.calendarId);
          const sel = selected?.eventId === i.eventId && selected.occurrenceKey === i.occurrenceKey;
          const over = (i.allDay ? dateDay(i.endMs) : i.endMs) <= now;
          const ongoing = row.day === today && !i.allDay && i.startMs <= now && !over;
          return (
            <li key={v.key} className="absolute inset-x-0 ps-44 pe-3 max-[1200px]:ps-36" style={{ top: v.start, height: v.size }}>
              {v.index === next && <div aria-hidden className="pointer-events-none absolute start-47 end-6 top-0 border-t border-destructive max-[1200px]:start-39" data-testid="calendar-list-now" />}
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
                title={[instanceLabel(i), home?.name].filter(Boolean).join(" · ")}
                onClick={(e) => void openInstance(i, { keyboard: e.detail === 0 })}
                className={cn("flex h-full w-full min-w-0 items-center gap-3 rounded-md border-b border-transparent bg-clip-padding px-3 text-left text-sm outline-none transition-colors pointer-fine:hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", sel && "bg-muted inset-ring inset-ring-primary", over && "text-muted-foreground", ongoing && "bg-primary/5", i.myAnswer === "declined" && "text-muted-foreground line-through")}
              >
                <span className="sr-only">{instanceLabel(i)}</span>
                <span aria-hidden className="w-40 shrink-0 truncate text-muted-foreground tabular-nums">{ongoing ? t("calendar.now") + " · " + t("calendar.endsAt", { time: timeText(i.endMs) }) : dayTime(i, row.day)}</span>
                <CalendarDot color={calendarColor(home, accounts)} />
                <span aria-hidden className="flex min-w-0 flex-1 items-baseline gap-2">
                  <span className={cn("min-w-0 shrink truncate", over ? "font-normal" : "font-semibold")}>{i.title || t("calendar.untitled")}</span>
                  {i.location && <span data-calendar-location className="min-w-0 max-w-1/2 truncate text-muted-foreground">· {i.location}</span>}
                </span>
                <span aria-hidden className="max-w-36 shrink-0 truncate text-xs text-muted-foreground" data-calendar-home>{home?.name}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex items-center gap-3 border-t border-hairline py-4 ps-6 pe-6 text-sm text-muted-foreground" data-testid="calendar-list-end">
        <span className="me-auto">{t("calendar.list.through", { date: dayLong(days.at(-1)!) })}</span>
        {onward}
      </div>
    </div>
  );
}
