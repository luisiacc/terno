// Plan 531: the event card's first line, and the fields it opens on.
import { elapsed, allDayToggled, endAfterDay, endBeforeStart, lastDayOf, movedStart } from "@terno/client/calendar/draft";
import type { eventWhen } from "@terno/client/calendar/format";
import type { CalendarEventDraft, CalendarTime } from "@terno/core";
import { t } from "@terno/i18n";
import { Switch } from "@terno/ui/components/switch";
import { Clock } from "@terno/ui/icons";
import { useId, type ReactNode } from "react";
import { CardLine, LineIcon } from "./card-line";
import { When } from "./event-when";
import { TimeZones } from "./scheduling";
import { useEventForm } from "./state";
import { durationLabel } from "./zones";

export const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function WhenLine({ when, suggested, children, ...line }: { when: ReturnType<typeof eventWhen>; suggested?: boolean; children?: ReactNode; open?: boolean; disabled?: boolean; onOpenChange?: (open: boolean) => void }) {
  return <CardLine testId="calendar-section-when" icon={<LineIcon icon={Clock} />} {...line}
    // the date and the time each stay whole: a long one goes to a line of its own
    text={<span className="flex min-w-0 flex-1 flex-wrap gap-x-1.5">
      <span data-suggested={suggested || undefined}>{when.date}</span>
      <span className="text-muted-foreground tabular-nums">{when.time}</span>
      {when.scheduled && <span className="w-full text-xs text-muted-foreground tabular-nums">{when.scheduled}</span>}
    </span>}>{children}</CardLine>;
}

export type Completeness = { start: boolean; end: boolean };

export function WhenFields({ draft, writable, complete, setComplete, set, stage, finish }: {
  draft: CalendarEventDraft; writable: boolean; complete: Completeness; setComplete: (patch: Partial<Completeness>) => void;
  set: (patch: Partial<CalendarEventDraft>, commit?: boolean) => void; stage: (patch: Partial<CalendarEventDraft>) => void; finish: () => void;
}) {
  // a time set by hand is the user's: the title says none after it
  const setTime = (patch: Partial<CalendarEventDraft>, commit?: boolean) => {
    useEventForm.setState({ timed: true });
    set(patch, commit);
  };
  // a start moved keeps the length; an end before the start isn't saved (it says so)
  const setEnd = (end: CalendarTime) => setTime({ end }, !endBeforeStart({ ...draft, end }));
  const invalid = endBeforeStart(draft);
  const incomplete = !draft.allDay && !(complete.start && complete.end);
  const allDay = useId(), start = useId(), end = useId(), zones = useId();
  const name = "text-xs text-muted-foreground";
  return <div className="flex flex-col gap-1.5" data-testid="calendar-fields">
    <div className="flex min-h-7 items-center justify-between gap-2">
      <label htmlFor={allDay} className="text-muted-foreground">{t("calendar.field.allDay")}</label>
      <Switch id={allDay} checked={draft.allDay} disabled={!writable} onCheckedChange={(on) => {
        const { clock } = useEventForm.getState();
        // (kept once it's off: an Undo can bring all day back)
        if (on) useEventForm.setState({ clock: { start: draft.start, end: draft.end } });
        setTime(allDayToggled(draft, on, deviceZone(), clock));
      }} data-testid="calendar-all-day" />
    </div>
    <label htmlFor={start} className={name}>{t("calendar.field.starts")}</label>
    <When id={start} time={draft.start} disabled={!writable} label={t("calendar.field.starts")} testId="calendar-start" complete={complete.start}
      onCompleteChange={(v) => setComplete({ start: v })} onChange={(next) => setTime(movedStart(draft, next))} />
    <div className={`flex justify-between ${name}`}>
      <label htmlFor={end}>{t("calendar.field.ends")}</label>
      {!draft.allDay && !invalid && <span className="tabular-nums" data-testid="calendar-length">{durationLabel(elapsed(draft.start, draft.end, deviceZone()))}</span>}
    </div>
    <When id={end} time={draft.allDay ? lastDayOf(draft.end) : draft.end} disabled={!writable} label={t("calendar.field.ends")} testId="calendar-end" complete={complete.end}
      onCompleteChange={(v) => setComplete({ end: v })} invalid={invalid} onChange={(next) => setEnd(draft.allDay ? endAfterDay(next) : next)} />
    {incomplete && <p role="alert" className="text-xs text-destructive">{t("calendar.field.incompleteTime")}</p>}
    {invalid && <p role="alert" className="text-xs text-destructive">{t("calendar.field.endBeforeStart")}</p>}
    {!draft.allDay && <>
      <label htmlFor={zones} className={name}>{t("calendar.field.zones")}</label>
      <TimeZones id={zones} draft={draft} save={(patch) => { useEventForm.setState({ timed: true }); stage(patch); }} finish={finish} writable={writable} />
    </>}
  </div>;
}
