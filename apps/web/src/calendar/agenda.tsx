// Plan 475: List (the owner's answer 7), what's coming as a list: each day with events under its heading, from the
// anchor day through List's stretch. Virtualized, as every list is.

import { onDay } from "@terno/client/calendar/view";
import type { Account, CalendarInfo, CalendarInstance } from "@terno/core";
import { t } from "@terno/i18n";
import { CategoryDot } from "@terno/ui/components/category-dot";
import { cn } from "@terno/ui/lib/utils";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useMemo, useRef } from "react";
import { calendarColor, dayLong, instanceLabel, spanText } from "@terno/client/calendar/format";
import { openInstance, useCalendar } from "./state";

type Row = { kind: "day"; day: number } | { kind: "event"; day: number; instance: CalendarInstance };
const DAY_PX = 36;
const EVENT_PX = 48;

export function Agenda({ days, instances, calendars, accounts }: { days: readonly number[]; instances: readonly CalendarInstance[]; calendars: readonly CalendarInfo[]; accounts: readonly Account[] }) {
  const selected = useCalendar((s) => s.selected);
  const byId = useMemo(() => new Map(calendars.map((c) => [c.id, c])), [calendars]);
  const rows = useMemo<Row[]>(() => days.flatMap((day) => {
    const list = onDay(instances, day);
    return list.length ? [{ kind: "day", day } as Row, ...list.map((instance) => ({ kind: "event", day, instance }) as Row)] : [];
  }), [days, instances]);
  const scroller = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({ count: rows.length, getScrollElement: () => scroller.current, estimateSize: (i) => (rows[i]!.kind === "day" ? DAY_PX : EVENT_PX), overscan: 8 });
  if (rows.length === 0)
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground" data-testid="calendar-agenda-empty">
        {t("calendar.list.empty")}
      </div>
    );
  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto" data-testid="calendar-agenda">
      <ul className="relative mx-auto w-full max-w-3xl" style={{ height: virtual.getTotalSize() }}>
        {virtual.getVirtualItems().map((v) => {
          const row = rows[v.index]!;
          if (row.kind === "day")
            return (
              <li key={`d${row.day}`} className="absolute inset-x-0 flex items-end border-b border-hairline px-6 pb-1.5 text-sm font-medium" style={{ top: v.start, height: v.size }} data-testid="calendar-agenda-day">
                {dayLong(row.day)}
              </li>
            );
          const i = row.instance;
          const sel = selected?.eventId === i.eventId && selected.occurrenceKey === i.occurrenceKey;
          return (
            <li key={`e${row.day}:${i.eventId}:${i.occurrenceKey}`} className="absolute inset-x-0 px-3" style={{ top: v.start, height: v.size }}>
              <button
                type="button"
                data-testid="calendar-event"
                onClick={() => void openInstance(i)}
                className={cn("flex h-full w-full min-w-0 items-center gap-3 rounded-md px-3 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring", sel && "bg-muted", i.myAnswer === "declined" && "text-muted-foreground line-through")}
              >
                <span className="sr-only">{instanceLabel(i)}</span>
                <span aria-hidden className="w-40 shrink-0 truncate text-muted-foreground tabular-nums">{spanText(i)}</span>
                <CategoryDot color={calendarColor(byId.get(i.calendarId), accounts)} />
                <span aria-hidden className="min-w-0 flex-1 truncate">{i.title || t("calendar.untitled")}</span>
                {i.location && <span aria-hidden className="max-w-[40%] min-w-0 truncate text-muted-foreground">{i.location}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
