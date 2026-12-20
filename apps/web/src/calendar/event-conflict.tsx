import { conflictingEvent } from "@terno/client/calendar/availability";
import { spanText } from "@terno/client/calendar/format";
import type { CalendarEventDraft, CalendarInstance } from "@terno/core";
import { t } from "@terno/i18n";
import { useEffect, useState } from "react";
import { client } from "~/rpc/connection";
import type { DisplayCalendar } from "./calendar-groups";

type Timing = Pick<CalendarEventDraft, "start" | "end" | "allDay" | "busy" | "protection">;

export function EventConflict({ draft, calendars, id, occurrence }: {
  draft: Timing; calendars: readonly DisplayCalendar[]; id?: number; occurrence: string | null;
}) {
  const [hit, set] = useState<CalendarInstance | null>();
  const { start, end, busy, allDay, protection } = draft;
  useEffect(() => {
    let revision = 0;
    const read = () => {
      const current = ++revision;
      void conflictingEvent(client, calendars, Intl.DateTimeFormat().resolvedOptions().timeZone,
        { start, end, busy, allDay, protection }, id, occurrence)
        .then((value) => { if (revision === current) set(value); }, () => { if (revision === current) set(null); });
    };
    read();
    const off = client.on("calendar", read);
    return () => { revision++; off(); };
  }, [calendars, id, occurrence, start, end, busy, allDay, protection]);
  if (hit === undefined) return null;
  const name = hit && calendars.find((c) => c.id === hit.calendarId)?.label;
  if (hit && !name) return null;
  return <p role="status" data-testid="calendar-conflict" className="my-1 rounded-md bg-muted px-2 py-1.5 text-xs wrap-anywhere">
    {hit ? t("calendar.conflictDetails", { title: hit.title || t("calendar.untitled"), calendar: name!, time: spanText(hit) }) : t("calendar.scheduleUnavailable")}
  </p>;
}
