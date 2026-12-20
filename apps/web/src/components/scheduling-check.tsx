import { schedulingMeaning, spanIn, type CheckedTime } from "@terno/client/scheduling";
import { instantOfTime, zonedAt } from "@terno/client/calendar/draft";
import { instantsAt, zoneClock, type CalendarTime, type SchedulingView, type TimeOption } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@terno/ui/components/popover";
import { useEffect, useId, useMemo, useState, type ReactElement } from "react";
import { When } from "~/calendar/event-when";
import { ZonePicker } from "~/calendar/zones";

const device = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const local = (time: CalendarTime) => (time.kind === "date" ? `${time.date}T00:00` : time.local);
/** a clock that skips it (spring forward) or shows it twice (autumn back): which instant it means can't be told (Astra's review) */
const clockChanges = (time: CalendarTime, zone: string): boolean => {
  const [y, mo, d, h, mi] = local(time).split(/[-T:]/).map(Number) as [number, number, number, number, number];
  return instantsAt(Date.UTC(y, mo - 1, d, h, mi), zoneClock(zone)).length !== 1;
};

/**
 * Plan 514: the time an email gives, to put right before it goes in the calendar: its day, start, end and clock, with the
 * sender's words when they can be read another way. Nothing is saved until its button is pressed, and then only as put.
 */
export function SchedulingCheck({ view, option, label, waiting = false, trigger, onDone }: { view: SchedulingView; option: TimeOption; label: string; waiting?: boolean; trigger: ReactElement; onDone: (checked: CheckedTime, seen: SchedulingView) => void }) {
  // what it was opened on: a refresh under it never puts its fields to another time or event (Astra's review)
  const [held, setHeld] = useState<{ view: SchedulingView; option: TimeOption } | null>(null);
  const changed = held !== null && schedulingMeaning(held.view) !== schedulingMeaning(view);
  useEffect(() => {
    if (changed) setHeld(null);
  }, [changed]);
  return (
    <Popover open={held !== null && !changed} onOpenChange={(open) => setHeld(open ? { view, option } : null)}>
      <PopoverTrigger render={trigger} />
      <PopoverContent side="bottom" align="end" aria-label={t("scheduling.checkTitle")} data-testid="scheduling-check" className="w-96 max-w-(--available-width) gap-3 p-3">
        {held && <Fields view={held.view} option={held.option} label={label} waiting={waiting} onDone={(checked) => (setHeld(null), onDone(checked, held.view))} onCancel={() => setHeld(null)} />}
      </PopoverContent>
    </Popover>
  );
}

/** `waiting`: the line is being read again, and Done waits for it (plan 515); what's entered stays */
function Fields({ view, option, label, waiting, onDone, onCancel }: { view: SchedulingView; option: TimeOption; label: string; waiting: boolean; onDone: (checked: CheckedTime) => void; onCancel: () => void }) {
  const id = useId();
  const span = spanIn(view, option);
  const [zone, setZone] = useState(option.zone ?? device());
  const [start, setStart] = useState<CalendarTime>(() => zonedAt(span.startMs, zone));
  const [end, setEnd] = useState<CalendarTime>(() => zonedAt(span.endMs, zone));
  const [whole, setWhole] = useState({ start: true, end: true });
  const zones = useMemo(() => [...new Set([zone, device(), "UTC", ...Intl.supportedValuesOf("timeZone")])], [zone]);
  // the clock it's on changes, not the hour it says: "3 PM" on London's clock
  const on = (time: CalendarTime, z: string): CalendarTime => ({ kind: "zoned", local: local(time), zone: z });
  const startMs = instantOfTime(start, zone);
  const endMs = instantOfTime(end, zone);
  const startShifts = clockChanges(start, zone);
  const endShifts = clockChanges(end, zone);
  const shifts = startShifts || endShifts;
  const invalid = endMs <= startMs;
  return (
    <>
      {view.doubt && <p className="text-sm text-muted-foreground wrap-anywhere">“{view.doubt}”</p>}
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 text-sm">
        <label htmlFor={`${id}-start`} className="pt-1.5 text-muted-foreground">{t("scheduling.starts")}</label>
        <When id={`${id}-start`} time={start} label={t("scheduling.starts")} testId="scheduling-check-start" disabled={false} invalid={startShifts} complete={whole.start} onCompleteChange={(start) => setWhole((w) => ({ ...w, start }))}
          onChange={(next) => {
            // a new start keeps its length
            const length = endMs - startMs;
            setStart(next);
            setEnd(zonedAt(instantOfTime(next, zone) + Math.max(length, 0), zone));
          }} />
        <label htmlFor={`${id}-end`} className="pt-1.5 text-muted-foreground">{t("scheduling.ends")}</label>
        <When id={`${id}-end`} time={end} label={t("scheduling.ends")} testId="scheduling-check-end" disabled={false} invalid={invalid || endShifts} complete={whole.end} onCompleteChange={(end) => setWhole((w) => ({ ...w, end }))} onChange={setEnd} />
        <span className="pt-1.5 text-muted-foreground">{t("scheduling.timeZone")}</span>
        <ZonePicker label={t("scheduling.timeZone")} zones={zones} value={zone} disabled={false} pick={(z) => {
          setZone(z);
          setStart((s: CalendarTime) => on(s, z));
          setEnd((e: CalendarTime) => on(e, z));
        }} />
      </div>
      {shifts ? <p role="alert" className="text-xs text-destructive">{t("scheduling.clockChange")}</p> : invalid && <p role="alert" className="text-xs text-destructive">{t("scheduling.endBeforeStart")}</p>}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onCancel}>{t("common.cancel")}</Button>
        <Button size="sm" disabled={waiting || invalid || shifts || !whole.start || !whole.end} focusableWhenDisabled data-testid="scheduling-check-done" onClick={() => onDone({ span: { startMs, endMs }, zone })}>{label}</Button>
      </div>
    </>
  );
}
