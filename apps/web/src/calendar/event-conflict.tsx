import { conflictAmong, conflictingEvent, type Conflict } from "@terno/client/calendar/availability";
import { spanText } from "@terno/client/calendar/format";
import type { CalendarEventDraft } from "@terno/core";
import { t } from "@terno/i18n";
import { cn } from "@terno/ui/lib/utils";
import { useEffect, useState, type ReactNode } from "react";
import { client } from "~/rpc/connection";
import type { DisplayCalendar } from "./calendar-groups";
import { deviceZone } from "./card-when";
import { useComing, useThereAtFirst } from "./coming";
import { useCalendar } from "./state";

type Timing = Pick<CalendarEventDraft, "start" | "end" | "allDay" | "busy" | "protection">;

export function EventConflict({ draft, calendars, id, occurrence }: {
  draft: Timing; calendars: readonly DisplayCalendar[]; id?: number; occurrence: string | null;
}) {
  // the events on screen answer at once, so the card opens at its height; the whole answer follows
  const [conflict, set] = useState<Conflict | null | undefined>(() => conflictAmong(useCalendar.getState().instances, calendars, deviceZone(), draft, id, occurrence));
  const { start, end, busy, allDay, protection } = draft;
  // by what it says: a save brings the same times back as new objects
  const timing = JSON.stringify({ start, end, busy, allDay, protection });
  useEffect(() => {
    let revision = 0;
    const read = () => {
      const current = ++revision;
      void conflictingEvent(client, calendars, deviceZone(),
        JSON.parse(timing) as Timing, id, occurrence)
        .then((value) => { if (revision === current) set(value); }, () => { if (revision === current) set(null); });
    };
    // what it said stays until the new answer: cleared, the card shrank and grew back at every save
    read();
    const off = client.on("calendar", read);
    return () => { revision++; off(); };
  }, [calendars, id, occurrence, timing]);
  const hit = conflict?.first;
  const name = hit && calendars.find((c) => c.id === hit.calendarId)?.label;
  const shown = conflict !== undefined && !(hit && !name);
  const there = useThereAtFirst(shown);
  if (!shown) return null;
  return <Note there={there}>
    {hit && conflict ? t(conflict.protectedOnly ? "calendar.protectedConflict" : "calendar.conflictDetails", { title: hit.title || t("calendar.untitled"), calendar: name!, time: spanText(hit) }) : t("calendar.scheduleUnavailable")}
    {conflict && conflict.count > 1 && <> · {t("calendar.moreConflicts", { count: conflict.count - 1 })}</>}
  </Note>;
}

const Note = ({ there, children }: { there: boolean; children: ReactNode }) =>
  <p role="status" data-testid="calendar-conflict" className={cn("my-1 rounded-md bg-muted px-2 py-1.5 text-xs wrap-anywhere", useComing(there))}>{children}</p>;
