// Plan 531: the event card of an event that can't be changed here: the same lines in the same order, those it has.
import { eventWhen, dayShort } from "@terno/client/calendar/format";
import type { CalendarEventDraft, CalendarEventView } from "@terno/core";
import { t } from "@terno/i18n";
import { AlarmClock, NotepadText, Users } from "@terno/ui/icons";
import type { ReactNode } from "react";
import { GuestAnswers, GuestsText } from "./card-guests";
import { CardLine, LineIcon, LineSwap, LineText } from "./card-line";
import { WhenLine } from "./card-when";
import { WhereAction, whereIcon, whereOf, WhereText } from "./card-where";
import { DocumentLinks } from "./event-actions";
import { reminderSummary, scheduleIcon, scheduleSummary } from "./scheduling";
import type { EventSection } from "./state";

export function ReadLines({ event, draft, simulated, open, change, team }: {
  event: CalendarEventView; draft: CalendarEventDraft; simulated?: boolean; open: EventSection | null;
  change: (section: EventSection | null) => void;
  /** the provider's own guests and rooms, where it has them */
  team?: ReactNode;
}) {
  const where = whereOf(draft, event);
  // what its calendar says of it, not what an edit would keep
  const schedule = scheduleSummary({ ...draft, busy: event.busy, visibility: event.visibility }, event.rrule, { local: false, graph: false });
  const reminders = reminderSummary(event);
  const line = (name: EventSection) => ({ testId: `calendar-section-${name}`, open: open === name, onOpenChange: (on: boolean) => change(on ? name : null) });
  return <>
    <WhenLine when={eventWhen(draft, dayShort)} />
    {schedule && <CardLine testId="calendar-options" icon={<LineIcon icon={scheduleIcon(draft, event.rrule)} />} text={<LineText whole>{schedule}</LineText>} />}
    {(where.call || where.room) && <CardLine testId="calendar-section-where" icon={whereIcon(where)} text={<WhereText where={where} simulated={simulated} whole />}
      action={<WhereAction where={where} simulated={simulated} copy />} />}
    {where.second && <SecondCall where={where} />}
    {(event.attendees.length > 0 || event.organizer || team) && <CardLine {...line("guests")} keepMounted={!!team} icon={<LineIcon icon={Users} />}
      text={<GuestsText open={open === "guests"} guests={event.attendees} attendees={event.attendees} organizer={event.organizer} empty={t("calendar.team")} />}>
      <GuestAnswers attendees={event.attendees} organizer={event.organizer} />{team}
    </CardLine>}
    {reminders && <CardLine testId="calendar-section-reminders" icon={<LineIcon icon={AlarmClock} />} text={<LineText whole>{reminders.all.join(", ")}</LineText>} />}
    {event.notes && <CardLine {...line("notes")} icon={<LineIcon icon={NotepadText} />} text={<LineSwap open={open === "notes"} title={t("calendar.field.notes")}><LineText>{event.notes}</LineText></LineSwap>}>
      <p className="whitespace-pre-wrap wrap-anywhere">{event.notes}</p><DocumentLinks notes={event.notes} />
    </CardLine>}
  </>;
}

/** A link of the user's own beside the provider's call. */
export function SecondCall({ where: { second } }: { where: ReturnType<typeof whereOf> }) {
  const only = { ...whereOf({ location: null, meetingUrl: second!.href }, null) };
  return <CardLine testId="calendar-second-call" icon={whereIcon(only)} text={<WhereText where={only} />} action={<WhereAction where={only} copy />} />;
}
