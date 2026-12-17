// Plan 475: List (the owner's answer 7), what's coming as a list: each day with events under its heading (today and
// tomorrow named), from the anchor day through List's stretch, an event over several days once, on its first. What's over
// is faded. Virtualized, as every list is.

import { addDays, dayStart, onDay } from "@terno/client/calendar/view";
import type { Account, CalendarInfo, CalendarInstance } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { CategoryDot } from "@terno/ui/components/category-dot";
import { cn } from "@terno/ui/lib/utils";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useLayoutEffect, useMemo, useRef } from "react";
import { eventMenuProps } from "./event-menu";
import { calendarColor, dayLong, instanceLabel, spanText } from "@terno/client/calendar/format";
import { client } from "~/rpc/connection";
import { listPosition, openInstance, useCalendar } from "./state";

type Row = { kind: "day"; day: number } | { kind: "event"; day: number; instance: CalendarInstance };
const DAY_PX = 40;
const EVENT_PX = 34;

/** `empty`: what it says with nothing to show (List's six weeks by default; Day's list says the day) */
export function Agenda({ days, instances, calendars, accounts, empty }: { days: readonly number[]; instances: readonly CalendarInstance[]; calendars: readonly CalendarInfo[]; accounts: readonly Account[]; empty?: string }) {
  const besideDay = days.length === 1;
  const selected = useCalendar((s) => s.selected);
  const byId = useMemo(() => new Map(calendars.map((c) => [c.id, c])), [calendars]);
  const rows = useMemo<Row[]>(() => {
    const seen = new Set<string>();
    return days.flatMap((day) => {
      const list = onDay(instances, day).filter((i) => {
        const key = `${i.eventId}:${i.occurrenceKey}`;
        return seen.has(key) ? false : (seen.add(key), true);
      });
      return list.length ? [{ kind: "day", day } as Row, ...list.map((instance) => ({ kind: "event", day, instance }) as Row)] : [];
    });
  }, [days, instances]);
  const now = Date.now();
  const today = dayStart(now);
  const scroller = useRef<HTMLDivElement>(null);
  const start = days[0]!;
  const key = useMemo(() => [start, ...calendars.filter((c) => c.visible).map((c) => c.id)].join(":"), [start, calendars]);
  const ready = useCalendar((s) => !besideDay && s.fromMs === start && s.toMs === addDays(start, days.length));
  const populated = rows.length > 0;
  const virtual = useVirtualizer({ initialOffset: !besideDay && listPosition.key === key ? listPosition.offset : 0, count: rows.length, getScrollElement: () => scroller.current, estimateSize: (i) => (rows[i]!.kind === "day" ? DAY_PX : besideDay ? 52 : EVENT_PX), overscan: 8 });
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
  if (!populated) {
    // nothing because every calendar is hidden: said so, with the way back
    const hidden = calendars.length > 0 && calendars.every((c) => !c.visible);
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-muted-foreground" data-testid="calendar-agenda-empty">
        {hidden ? t("calendar.list.hidden") : (empty ?? t("calendar.list.empty"))}
        {hidden && (
          <Button size="sm" variant="outline" onClick={() => void Promise.all(calendars.map((c) => client.call("calendar.updateCalendar", { id: c.id, visible: true })))} data-testid="calendar-show-all">
            {t("calendar.showAll")}
          </Button>
        )}
      </div>
    );
  }
  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto" data-testid="calendar-agenda">
      <ul className="relative w-full max-w-5xl" style={{ height: virtual.getTotalSize() }}>
        {virtual.getVirtualItems().map((v) => {
          const row = rows[v.index]!;
          if (row.kind === "day")
            return (
              <li key={`d${row.day}`} className="absolute inset-x-0 flex items-end gap-2 border-b border-hairline px-6 pb-1.5 text-sm" style={{ top: v.start, height: v.size }} data-testid="calendar-agenda-day">
                {besideDay ? (
                  <>
                    <span className="font-medium">{t("calendar.dayList")}</span>
                    <span className="ml-auto text-xs text-muted-foreground tabular-nums">{rows.length - 1}</span>
                  </>
                ) : row.day === today || row.day === addDays(today, 1) ? (
                  <>
                    <span className="font-semibold">{t(row.day === today ? "calendar.today" : "calendar.tomorrow")}</span>
                    <span className="text-muted-foreground">{dayLong(row.day)}</span>
                  </>
                ) : (
                  <span className="font-medium">{dayLong(row.day)}</span>
                )}
              </li>
            );
          const i = row.instance;
          const sel = selected?.eventId === i.eventId && selected.occurrenceKey === i.occurrenceKey;
          const over = i.endMs <= now;
          return (
            <li key={`e${row.day}:${i.eventId}:${i.occurrenceKey}`} className="absolute inset-x-0 px-3" style={{ top: v.start, height: v.size }}>
              <button
                type="button"
                {...eventMenuProps(i)}
                data-testid="calendar-event"
                title={instanceLabel(i)}
                onClick={(e) => void openInstance(i, { keyboard: e.detail === 0 })}
                className={cn("flex h-full w-full min-w-0 items-center gap-3 rounded-md px-3 text-left text-sm outline-none transition-colors pointer-fine:hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring", sel && "bg-muted", i.myAnswer === "declined" && "text-muted-foreground line-through")}
              >
                <span className="sr-only">{instanceLabel(i)}</span>
                {!besideDay && <span aria-hidden className="w-40 shrink-0 truncate text-muted-foreground tabular-nums">{spanText(i)}</span>}
                <CategoryDot color={calendarColor(byId.get(i.calendarId), accounts)} />
                <span aria-hidden className={cn("min-w-0 flex-1", besideDay ? "flex flex-col" : "grid items-baseline gap-3", !besideDay && i.location && "grid-cols-[minmax(0,3fr)_minmax(0,2fr)]")}>
                  <span className={cn("min-w-0 shrink truncate", over ? "font-medium" : "font-semibold")}>{i.title || t("calendar.untitled")}</span>
                  {besideDay ? (
                    <span className="truncate text-xs text-muted-foreground tabular-nums">{spanText(i)}{i.location && ` · ${i.location}`}</span>
                  ) : i.location && <span data-calendar-location className="min-w-0 truncate text-muted-foreground">{i.location}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
