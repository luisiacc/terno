// Plan 483. An occurrence's own dates and wall times, with the last included day for all-day events.
import { alertLabel } from "@terno/client/calendar/draft";
import { eventWhen } from "@terno/client/calendar/format";
import type { CalendarEventDraft, CalendarEventView } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { AlarmClock, Check, Link2, NotepadText, Pin, Repeat, UserRound, Users } from "@terno/ui/icons";
import type { ReactNode } from "react";
import { snack } from "~/lib/snack";
import { repeatSummary } from "./scheduling";

function Row({ icon: Icon, label, children }: { icon: typeof Pin; label: string; children: ReactNode }) {
  return <div className="flex items-start gap-3">
    <Icon aria-hidden className="mt-0.5 size-[1.15em] shrink-0 text-muted-foreground" />
    <div className="min-w-0 flex-1 wrap-anywhere"><span className="sr-only">{label}</span>{children}</div>
  </div>;
}

export function Meeting({ link, simulated }: { link: string; simulated?: boolean }) {
  if (simulated) return <span className="text-sm">{t("calendar.field.meetingDemo")}</span>;
  return <Button size="sm" variant="outline" onClick={async () => {
    try {
      await navigator.clipboard.writeText(link);
      snack.success(t("calendar.field.copiedMeeting"));
    } catch { snack.error(t("calendar.menu.copyFailed")); }
  }}>{t("calendar.field.copyMeeting")}</Button>;
}

export function EventDetails({ event, draft, simulated, headingId }: {
  event: CalendarEventView; draft: CalendarEventDraft; simulated?: boolean; headingId: string;
}) {
  const { date, time, scheduled } = eventWhen(draft);
  const alerts = [...event.alerts.map(alertLabel), ...(event.emailAlerts ?? []).map((m) => t("calendar.alert.email") + " · " + alertLabel(m))];
  const status = [!event.busy && t("calendar.field.free"), event.visibility && event.visibility !== "default" && t(`calendar.visibility.${event.visibility}`)].filter(Boolean);
  return <>
    <div className="flex flex-col gap-1 border-b border-hairline pb-3 wrap-anywhere">
      <h2 id={headingId} className="text-xl font-semibold" data-testid="calendar-detail-title">{draft.title || t("calendar.untitled")}</h2>
      <p className="font-medium">{date}</p>
      <p className="text-muted-foreground tabular-nums">{[time, ...status].join(" · ")}</p>
      {scheduled && <p className="text-xs text-muted-foreground">{scheduled}</p>}
    </div>
    {event.rrule && <Row icon={Repeat} label={t("calendar.field.repeat")}>{repeatSummary(draft, event.rrule)}</Row>}
    {event.location && <Row icon={Pin} label={t("calendar.field.location")}>{event.location}</Row>}
    {event.meetLink && <Row icon={Link2} label={t("calendar.field.meeting")}><Meeting link={event.meetLink} simulated={simulated} /></Row>}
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
