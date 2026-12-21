// Plan 483. An occurrence's own dates and wall times, with the last included day for all-day events.
import { alertLabel } from "@terno/client/calendar/draft";
import { eventWhen } from "@terno/client/calendar/format";
import { meetingLink, type CalendarEventDraft, type CalendarEventView } from "@terno/core";
import { t } from "@terno/i18n";
import { Meeting } from "./meeting";
import { AlarmClock, Check, MapPin, NotepadText, Repeat, UserRound, Users } from "@terno/ui/icons";
import type { ReactNode } from "react";
import { repeatSummary } from "./scheduling";

function Row({ icon: Icon, label, children }: { icon: typeof MapPin; label: string; children: ReactNode }) {
  return <div className="flex items-start gap-3">
    <Icon aria-hidden className="mt-0.5 size-[1.15em] shrink-0 text-muted-foreground" />
    <div className="min-w-0 flex-1 wrap-anywhere"><span className="sr-only">{label}</span>{children}</div>
  </div>;
}

export function EventDetails({ event, draft, simulated, headingId }: {
  event: CalendarEventView; draft: CalendarEventDraft; simulated?: boolean; headingId: string;
}) {
  const { date, time, scheduled } = eventWhen(draft);
  const status = [!event.busy && t("calendar.field.free"), event.visibility && event.visibility !== "default" && t(`calendar.visibility.${event.visibility}`)].filter(Boolean);
  return <>
    <div className="flex flex-col gap-1 border-b border-hairline pb-3 wrap-anywhere">
      <h2 id={headingId} className="text-xl font-semibold" data-testid="calendar-detail-title">{draft.title || t("calendar.untitled")}</h2>
      <p className="font-medium">{date}</p>
      <p className="text-muted-foreground tabular-nums">{[time, ...status].join(" · ")}</p>
      {scheduled && <p className="text-xs text-muted-foreground">{scheduled}</p>}
    </div>
    <EventFacts event={event} draft={draft} simulated={simulated} />
  </>;
}

/** All of an event but its name and time: Day's panel says those itself. */
export function EventFacts({ event, draft, simulated }: { event: CalendarEventView; draft: CalendarEventDraft; simulated?: boolean }) {
  const location = meetingLink(event.location);
  const native = meetingLink(event.meetLink);
  const manual = meetingLink(event.meetingUrl);
  const link = native ?? manual ?? (location?.provider ? location : null);
  const alerts = [...event.alerts.map(alertLabel), ...(event.emailAlerts ?? []).map((m) => t("calendar.alert.email") + " · " + alertLabel(m))];
  return <>
    {event.rrule && <Row icon={Repeat} label={t("calendar.field.repeat")}>{repeatSummary(draft, event.rrule)}</Row>}
    {event.location && (!link || link.href !== location?.href) && <Row icon={MapPin} label={t("calendar.field.location")}>{event.location}</Row>}
    {link && <Meeting link={link} simulated={simulated && !!event.meetLink} />}
    {manual && manual.href !== link?.href && <Meeting link={manual} />}
    {event.organizer && <Row icon={UserRound} label={t("calendar.details.organizer")}>
      <span className="text-muted-foreground">{t("calendar.details.organizer")} · </span>{event.organizer}
    </Row>}
    {event.attendees.length > 0 && <Row icon={Users} label={t("calendar.field.guests")}>
      <ul aria-label={t("calendar.invites.answers")} className="flex flex-col gap-2" data-testid="calendar-guest-answers">
        {event.attendees.map((g) => <li key={g.email} className="flex items-baseline justify-between gap-3">
          <span className="min-w-0" title={g.email}>{g.name || g.email}{g.optional && <span className="text-xs text-muted-foreground"> · {t("calendar.field.optional")}</span>}</span>
          <span className="flex shrink-0 items-center gap-1 text-sm text-muted-foreground">
            {g.answer === "accepted" && <Check aria-hidden className="size-[1.15em]" />}
            {t(`calendar.invites.answer.${g.answer === "unknown" ? "needsAction" : g.answer}`)}
          </span>
        </li>)}
      </ul>
    </Row>}
    {alerts.length > 0 && <Row icon={AlarmClock} label={t("calendar.field.alert")}>
      <ul className="text-muted-foreground" data-testid="calendar-detail-reminders">{alerts.map((a, i) => <li key={i}>{a}</li>)}</ul>
    </Row>}
    {event.notes && <Row icon={NotepadText} label={t("calendar.field.notes")}><p className="whitespace-pre-wrap">{event.notes}</p></Row>}
  </>;
}
