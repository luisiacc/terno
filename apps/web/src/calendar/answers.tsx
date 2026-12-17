import { dayLong, rangeTitle, spanText } from "@terno/client/calendar/format";
import { dateDay, dayStart, viewRange } from "@terno/client/calendar/view";
import { normalizeText } from "@terno/core";
import { t } from "@terno/i18n";
import { CommandDescription, CommandGroup, CommandItem } from "@terno/ui/components/command";
import { CalendarDays, Clock } from "@terno/ui/icons";
import { useMemo } from "react";
import { handBackKeysNow } from "~/lib/palette-open";
import { findEvents } from "./event-search";
import { eventKey, openInstance, useCalendar, useScopedCalendars, weekStart } from "./state";

// Only mounted on the Calendar page. The grid's range can still belong to the previous view during a read.
export function CalendarAnswers({ query, onFree, close }: { query: string; onFree(): void; close(): void }) {
  const { view, anchor, instances, fromMs, toMs, loading } = useCalendar();
  const calendars = useScopedCalendars();
  const range = useMemo(() => viewRange(view, anchor, weekStart()), [view, anchor]);
  const ready = range.fromMs === fromMs && range.toMs === toMs;
  const today = dayStart(Date.now());
  const visible = useMemo(() => new Map(calendars.filter((c) => c.visible).map((c) => [c.id, c.label])), [calendars]);
  const results = ready ? findEvents(instances, visible, range.days, today, query) : [];
  const question = normalizeText(t("calendar.ask.free"));
  const free = normalizeText(query).split(/\s+/).every((word) => question.includes(word));
  const empty = !ready ? t(loading ? "palette.freeTimes.reading" : "palette.freeTimes.failed")
    : calendars.length && !visible.size ? t("calendar.list.hidden") : t("calendar.ask.empty");

  return (
    <>
      {free && (
        <CommandItem value="calendar-free" data-testid="calendar-ask-free" onSelect={onFree}>
          <Clock /> {t("calendar.ask.free")}
          <CommandDescription>{t("palette.group.freeTimes")}</CommandDescription>
        </CommandItem>
      )}
      <CommandGroup value="calendar-events" heading={rangeTitle("list", range.days, anchor)}>
        {results.map((i) => (
          <CommandItem key={eventKey(i)} value={eventKey(i)} data-testid="calendar-ask-event" onSelect={() => {
            close();
            handBackKeysNow();
            void openInstance(i, { keyboard: true });
          }}>
            <CalendarDays />
            <span className="truncate">{i.title || t("calendar.untitled")}</span>
            <CommandDescription>{dayLong(i.allDay ? dateDay(i.startMs) : i.startMs)} · {spanText(i)}</CommandDescription>
          </CommandItem>
        ))}
        {!results.length && <div role="status" className="px-3 py-4 text-center text-sm text-muted-foreground">{empty}</div>}
      </CommandGroup>
    </>
  );
}
