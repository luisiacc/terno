import { dayLong, rangeTitle, spanText } from "@terno/client/calendar/format";
import { dateDay, dayStart, viewRange } from "@terno/client/calendar/view";
import { normalizeText } from "@terno/core";
import { t } from "@terno/i18n";
import { CommandDescription, CommandGroup, CommandItem } from "@terno/ui/components/command";
import { alertLabel } from "@terno/client/calendar/draft";
import { registerUndo, snack } from "~/lib/snack";
import { updateSettings } from "~/lib/update-settings";
import { reminderCommand } from "./reminder-command";
import { AlarmClock, CalendarDays, Clock } from "@terno/ui/icons";
import { useMemo, useState } from "react";
import { handBackKeysNow } from "~/lib/palette-open";
import { findEvents } from "./event-search";
import { client } from "~/rpc/connection";
import { useDateReturn } from "./date-return";
import { spaceKey } from "~/lib/spaces";
import { getApp } from "~/state/app";
import type { CalendarHistory } from "@terno/core";
import { calendar, currentReminderRevision, leaveEditing, useEditing, eventKey, openInstance, useCalendar, useScopedCalendars, useWeekStart } from "./state";

const reminderLabel = (minutes: number | null) => minutes === null ? t("calendar.alert.empty") : alertLabel(minutes);

async function setReminder(minutes: number | null) {
  const before = getApp().settings?.calendarDefaults.reminder;
  if (before === undefined) return;
  const message = t("calendar.ask.reminder", { time: reminderLabel(minutes) });
  if (minutes === before) return snack(message);
  try {
    await updateSettings({ calendarDefaults: { reminder: minutes } }, { quiet: true });
    const revision = currentReminderRevision();
    const undo = registerUndo(async () => {
      if (currentReminderRevision() !== revision || getApp().settings?.calendarDefaults.reminder !== minutes) return snack(t("calendar.ask.changed"));
      await updateSettings({ calendarDefaults: { reminder: before } }, { quiet: true });
    }, "calendar");
    snack(message, { action: { label: t("common.undo"), undo } });
  } catch (error) {
    snack.error(error instanceof Error ? error.message : String(error));
  }
}

// Only mounted on the Calendar page. The grid's range can still belong to the previous view during a read.
export function CalendarAnswers({ query, onFree, close }: { query: string; onFree(): void; close(): void }) {
  const { view, anchor, instances, fromMs, toMs, loading } = useCalendar();
  const calendars = useScopedCalendars();
  const first = useWeekStart();
  const range = useMemo(() => viewRange(view, anchor, first), [view, anchor, first]);
  const ready = range.fromMs === fromMs && range.toMs === toMs;
  const today = dayStart(Date.now());
  const visible = useMemo(() => new Map(calendars.filter((c) => c.visible).map((c) => [c.id, c.label])), [calendars]);
  const results = ready ? findEvents(instances, visible, range.days, today, query) : [];
  const [history, setHistory] = useState<{ key: string; data?: CalendarHistory; failed?: boolean }>();
  const key = JSON.stringify([query, [...visible.keys()]]);
  const found = history?.key === key ? history : null;
  const search = (cursor?: string) => {
    setHistory({ key });
    const finish = (next: typeof history) => setHistory((last) => last?.key === key ? next : last);
    void client.call("calendar.history", { ids: [...visible.keys()], query, continuation: cursor }).then((data) => finish({ key, data }), () => finish({ key, failed: true }));
  };
  const reminder = reminderCommand(query);
  const question = normalizeText(t("calendar.ask.free"));
  const free = normalizeText(query).split(/\s+/).every((word) => question.includes(word));
  const empty = !ready ? t(loading ? "palette.freeTimes.reading" : "palette.freeTimes.failed")
    : calendars.length && !visible.size ? t("calendar.list.hidden") : t("calendar.ask.empty");

  return (
    <>
      {reminder !== undefined && (
        <CommandItem value="calendar-default-reminder" data-testid="calendar-default-command" onSelect={() => {
          close();
          handBackKeysNow();
          void setReminder(reminder);
        }}>
          <AlarmClock />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span>{t("calendar.ask.apply", { time: reminderLabel(reminder) })}</span>
            <span className="text-xs text-muted-foreground">{t("calendar.ask.scope")}</span>
          </span>
        </CommandItem>
      )}
      {free && (
        <CommandItem value="calendar-free" data-testid="calendar-ask-free" onSelect={onFree}>
          <Clock /> {t("calendar.ask.free")}
          <CommandDescription>{t("palette.group.freeTimes")}</CommandDescription>
        </CommandItem>
      )}
      {found?.data ? <CommandGroup value="synced-events" heading={found.data.first === null ? t("calendar.history") :
        t("calendar.historyRange", { first: dayLong(found.data.first), last: dayLong(found.data.last!) })}>
        {found.data.matches.map((m) => <CommandItem key={m.eventId} value={"history-" + m.eventId} data-testid="history-hit" onSelect={() => {
          close();
          handBackKeysNow();
          const day = m.allDay ? dateDay(m.startMs) : m.startMs;
          const space = spaceKey(getApp());
          const scroll = document.querySelector("[data-testid=calendar-hours]")?.scrollTop;
          const before = useDateReturn.getState();
          void leaveEditing().then(async () => {
            const current = useCalendar.getState();
            if (useEditing.getState().editing || space !== spaceKey(getApp()) || before !== useDateReturn.getState() ||
              current.view !== view || current.anchor !== anchor) return;
            const go = () => {
              const origin = useCalendar.getState();
              void leaveEditing().then(() => {
                const latest = useCalendar.getState();
                if (useEditing.getState().editing || space !== spaceKey(getApp()) || useDateReturn.getState().go !== go ||
                  latest.view !== origin.view || latest.anchor !== origin.anchor) return;
                calendar.goTo(anchor, view);
                useDateReturn.setState({ go: null, restore: scroll === undefined ? undefined : { view, anchor, scroll } });
                document.querySelector<HTMLElement>("[data-testid=calendar-today]")?.focus({ preventScroll: true });
              });
            };
            useDateReturn.setState({ go, restore: undefined });
            calendar.goTo(day, "day");
            await openInstance({ ...m, recurring: false, occurrenceKey: "" }, { keyboard: true });
          });
        }}>
          <CalendarDays /><span className="truncate">{m.title || t("calendar.untitled")}</span>
          <CommandDescription>{visible.get(m.calendarId)} · {dayLong(m.allDay ? dateDay(m.startMs) : m.startMs)}</CommandDescription>
        </CommandItem>)}
        {found.data.cursor ? <CommandItem value="history-next" onSelect={() => search(found.data?.cursor)}>
          <CalendarDays />{t("calendar.historyMore")}
        </CommandItem> : !found.data.matches.length && <div role="status" className="px-3 py-4 text-sm text-muted-foreground">{t("calendar.historyEmpty")}</div>}
      </CommandGroup> : <CommandGroup value="calendar-events" heading={rangeTitle("list", range.days, anchor)}>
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
        {!results.length && reminder === undefined && <div role="status" className="px-3 py-4 text-center text-sm text-muted-foreground">{empty}</div>}
      </CommandGroup>}
      {ready && query.trim() && query.length <= 256 && !!visible.size && !found?.data && (
        <CommandItem value="calendar-history" data-testid="calendar-history" onSelect={() => search()} disabled={!!found && !found.failed}>
          <CalendarDays />{t(found && !found.failed ? "palette.freeTimes.reading" : "calendar.history")}
          {found?.failed && <CommandDescription>{t("palette.freeTimes.failed")}</CommandDescription>}
        </CommandItem>
      )}
    </>
  );
}
