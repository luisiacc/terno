import { conflictingEvent, type Conflict } from "@terno/client/calendar/availability";
import { spanText } from "@terno/client/calendar/format";
import type { CalendarEventDraft } from "@terno/core";
import { t } from "@terno/i18n";
import { useEffect, useState } from "react";
import { client } from "~/rpc/connection";
import type { DisplayCalendar } from "./calendar-groups";

type Timing = Pick<CalendarEventDraft, "start" | "end" | "allDay" | "busy" | "protection">;

export function EventConflict({ draft, calendars, id, occurrence }: {
  draft: Timing; calendars: readonly DisplayCalendar[]; id?: number; occurrence: string | null;
}) {
  const [conflict, set] = useState<Conflict | null>();
  const { start, end, busy, allDay, protection } = draft;
  useEffect(() => {
    let revision = 0;
    const read = () => {
      const current = ++revision;
      void conflictingEvent(client, calendars, Intl.DateTimeFormat().resolvedOptions().timeZone,
        { start, end, busy, allDay, protection }, id, occurrence)
        .then((value) => { if (revision === current) set(value); }, () => { if (revision === current) set(null); });
    };
    set(undefined);
    read();
    const off = client.on("calendar", read);
    return () => { revision++; off(); };
  }, [calendars, id, occurrence, start, end, busy, allDay, protection]);
  if (conflict === undefined) return null;
  const hit = conflict?.first;
  const name = hit && calendars.find((c) => c.id === hit.calendarId)?.label;
  if (hit && !name) return null;
  return <p role="status" data-testid="calendar-conflict" className="my-1 rounded-md bg-muted px-2 py-1.5 text-xs wrap-anywhere">
    {hit && conflict ? t(conflict.protectedOnly ? "calendar.protectedConflict" : "calendar.conflictDetails", { title: hit.title || t("calendar.untitled"), calendar: name!, time: spanText(hit) }) : t("calendar.scheduleUnavailable")}
    {conflict && conflict.count > 1 && <> · {t("calendar.moreConflicts", { count: conflict.count - 1 })}</>}
  </p>;
}
