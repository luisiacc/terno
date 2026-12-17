import { dayLong, rangeTitle, spanText } from "@terno/client/calendar/format";
import { addDays, dayStart, onDay, viewRange } from "@terno/client/calendar/view";
import { normalizeText } from "@terno/core";
import { t } from "@terno/i18n";
import { CommandDescription, CommandGroup, CommandItem } from "@terno/ui/components/command";
import { CalendarDays, Clock } from "@terno/ui/icons";
import { useMemo } from "react";
import { handBackKeysNow } from "~/lib/palette-open";
import { eventKey, openInstance, useCalendar, useScopedCalendars, weekStart } from "./state";

const LIMIT = 20;

// Only mounted on the Calendar page. The grid's range can still belong to the previous view during a read.
export function CalendarAnswers({ query, onFree, close }: { query: string; onFree(): void; close(): void }) {
  const { view, anchor, instances, fromMs, toMs, loading } = useCalendar();
  const calendars = useScopedCalendars();
  const range = useMemo(() => viewRange(view, anchor, weekStart()), [view, anchor]);
  const ready = range.fromMs === fromMs && range.toMs === toMs;
  const today = dayStart(Date.now());
  const rows = useMemo(() => {
    if (!ready) return [];
    const visible = new Map(calendars.filter((c) => c.visible).map((c) => [c.id, c.label]));
    return range.days.flatMap((day) => {
      const date = dayLong(day);
      const relative = day === today ? t("calendar.today") : day === addDays(today, 1) ? t("calendar.tomorrow") : "";
      return onDay(instances, day).filter((i) => visible.has(i.calendarId)).map((i) => {
        const title = i.title || t("calendar.untitled");
        const when = spanText(i);
        const search = normalizeText([title, date, relative, when, i.location, visible.get(i.calendarId)].join(" "));
        return { i, title, date, when, search };
      });
    });
  }, [ready, range, instances, calendars, today]);
  const words = normalizeText(query).split(/\s+/);
  const matches = (text: string) => words.every((word) => text.includes(word));
  // Match all covered days before collapsing multi-day events. Each recurrence has its own key.
  const seen = new Set<string>();
  const results = [];
  for (const row of rows) {
    const key = eventKey(row.i);
    if (seen.has(key) || !matches(row.search)) continue;
    seen.add(key);
    results.push(row);
    if (results.length === LIMIT) break;
  }
  const free = matches(normalizeText(t("calendar.ask.free")));
  const empty = !ready ? t(loading ? "palette.freeTimes.reading" : "palette.freeTimes.failed")
    : calendars.length && !calendars.some((c) => c.visible) ? t("calendar.list.hidden") : t("calendar.ask.empty");

  return (
    <>
      {free && (
        <CommandItem value="calendar-free" data-testid="calendar-ask-free" onSelect={onFree}>
          <Clock /> {t("calendar.ask.free")}
          <CommandDescription>{t("palette.group.freeTimes")}</CommandDescription>
        </CommandItem>
      )}
      <CommandGroup value="calendar-events" heading={rangeTitle("list", range.days, anchor)} forceMount>
        {results.map(({ i, title, date, when }) => (
          <CommandItem key={eventKey(i)} value={eventKey(i)} data-testid="calendar-ask-event" onSelect={() => {
            close();
            handBackKeysNow();
            void openInstance(i, { keyboard: true });
          }}>
            <CalendarDays />
            <span className="truncate">{title}</span>
            <CommandDescription>{date} · {when}</CommandDescription>
          </CommandItem>
        ))}
        {!results.length && <div role="status" className="px-3 py-4 text-center text-sm text-muted-foreground">{empty}</div>}
      </CommandGroup>
    </>
  );
}
