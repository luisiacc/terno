import { addUnits, countsFor, DAY_UNITS, relativeDay, withUnit, type DayUnit } from "@terno/core";
import { getLocale, rich, t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Calendar, CALENDAR_LOCALES } from "@terno/ui/components/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@terno/ui/components/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@terno/ui/components/select";
import { Time, TimeField } from "@terno/ui/components/time-field";
import { cn } from "@terno/ui/lib/utils";
import { CalendarDays } from "@terno/ui/icons";
import { type ReactNode, useId, useRef, useState } from "react";

export const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const at = (day: Date, minutes: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(minutes / 60), minutes % 60).getTime();
const tag = () => (getLocale() === "en" ? "en-US" : getLocale());
/** "Fri, Jan 22"; in another year, "Jan 22, 2027" (plan 469: the row reaches five years on; the year, not the weekday, fits the field) */
export const dayText = (d: Date | number) => {
  const other = new Date(d).getFullYear() !== new Date().getFullYear();
  return new Intl.DateTimeFormat(tag(), other ? { month: "short", day: "numeric", year: "numeric" } : { weekday: "short", month: "short", day: "numeric" }).format(d).replace(/\./g, "");
};

/**
 * BoardUI's date-picker trigger (plan 121): the secondary button's chrome (card, a 1 px border, a contact shadow)
 * around an icon and the day; corners and icon on the rows' line above it
 */
const TRIGGER = "h-8 gap-2 rounded-md px-2 text-sm font-normal text-foreground [&_svg]:text-muted-foreground";

/**
 * A day and a time of day (local), starting at `start`; `chosen` is the moment they make. The time is null while a
 * segment of it is cleared (plan 122): not `ready`, so nothing can be set until it is whole again. `unit` is the one
 * last chosen in the "In 2 weeks" row (plan 469), kept here so it outlives the fields (Send later folds them away).
 */
export function useWhen(start: number) {
  const s = new Date(start);
  const [day, setDay] = useState(midnight(s));
  const [unit, setUnit] = useState<DayUnit>("day");
  const [minutes, setMinutes] = useState<number | null>(s.getHours() * 60 + s.getMinutes());
  const [complete, setComplete] = useState(true);
  const ready = minutes !== null && complete;
  const chosen = ready ? at(day, minutes) : Number.NaN;
  return { day, setDay, unit, setUnit, minutes, setMinutes, setComplete, chosen, ready, past: ready && chosen <= Date.now() };
}

/**
 * Plan 87's date and time, shared with plan 94's Send later: a themed
 * calendar (no day before today) and BoardUI's Time Field (plan 122), typed
 * segment by segment in the app's locale. `testPrefix` names their test ids
 * (`remind` → remind-date, remind-time…).
 */
export function WhenFields({ when, testPrefix, describedBy, onEnter }: { when: ReturnType<typeof useWhen>; testPrefix: string; describedBy?: string; onEnter?: () => void }) {
  const { day, setDay, minutes, setMinutes, setComplete, past } = when;
  const [calendarOpen, setCalendarOpen] = useState(false);
  const today = midnight(new Date());
  return (
    <div
      className="flex flex-col gap-2"
      // Enter in the time sets it, as it did from the list (a segment is no input, so no form submits on its own;
      // caught on the way down, since React Aria's segments stop the keys they see)
      onKeyDownCapture={(e) => {
        if (e.key !== "Enter" || (e.target as HTMLElement).getAttribute("role") !== "spinbutton") return;
        e.preventDefault();
        onEnter?.();
      }}
    >
      <InRow when={when} testPrefix={testPrefix} />
      <div className="flex gap-1.5">
        <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
          <PopoverTrigger
            render={
              <Button type="button" variant="outline" data-testid={`${testPrefix}-date`} aria-label={`${t("remind.date")}: ${dayText(day)}`} aria-invalid={past || undefined} aria-describedby={past ? describedBy : undefined} className={cn(TRIGGER, "min-w-0 flex-1 justify-start")}>
                <CalendarDays className="size-[1.15em]" aria-hidden />
                <span className="truncate">{dayText(day)}</span>
              </Button>
            }
          />
          <PopoverContent side="bottom" align="start" sideOffset={6} className="w-auto rounded-[calc(var(--radius-md)+var(--spacing)*2.5)] p-2.5" data-testid={`${testPrefix}-calendar`}>
            <Calendar
              mode="single"
              required
              selected={day}
              defaultMonth={day}
              locale={CALENDAR_LOCALES[getLocale() as keyof typeof CALENDAR_LOCALES] ?? CALENDAR_LOCALES.en}
              disabled={{ before: today }}
              startMonth={today}
              onSelect={(d) => {
                setDay(midnight(d));
                setCalendarOpen(false);
              }}
            />
          </PopoverContent>
        </Popover>
        <TimeField
          data-testid={`${testPrefix}-time`}
          aria-label={t("remind.time")}
          locale={tag()}
          // the app's language decides, as the list did: 12-hour in English, 24-hour in Spanish (whatever es-MX's default)
          hourCycle={getLocale() === "en" ? 12 : 24}
          value={minutes === null ? null : new Time(Math.floor(minutes / 60), minutes % 60)}
          onChange={(v) => setMinutes(v ? v.hour * 60 + v.minute : null)}
          onCompleteChange={setComplete}
          isInvalid={past}
          aria-describedby={past ? describedBy : undefined}
          className="w-30 shrink-0"
        />
      </div>
    </div>
  );
}

/**
 * Plan 469: “In 2 weeks”, a count and a unit that set the day (the time stays). Read back from the day, never kept
 * apart from it: in the unit last chosen when the day is a whole number of them, else in days; today shows no count.
 */
function InRow({ when, testPrefix }: { when: ReturnType<typeof useWhen>; testPrefix: string }) {
  const { day, setDay, unit: preferred, setUnit } = when;
  const shown = relativeDay(new Date(), day, preferred);
  const unit = shown?.unit ?? preferred;
  // counted from the clock at the choice, so a picker left open past midnight counts from the new day
  const go = (count: number, u: DayUnit) => {
    setUnit(u);
    setDay(addUnits(new Date(), count, u));
  };
  const counts = countsFor(unit, shown?.count ?? null).map((n) => ({ value: n, label: String(n) }));
  // digits on the count pick that count exactly, two in a row (within a second) a two-digit one: Base UI's typeahead
  // looks past the chosen row, so 2 typed on 3 gave 20 (Codex review)
  const typed = useRef({ text: "", at: 0 });
  const onCountKey = (e: React.KeyboardEvent) => {
    if (!/^\d$/.test(e.key) || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    const offered = (text: string) => counts.some((c) => String(c.value) === text);
    const joined = e.timeStamp - typed.current.at < 1000 ? typed.current.text + e.key : e.key;
    const text = offered(joined) ? joined : e.key;
    typed.current = { text, at: e.timeStamp };
    if (offered(text)) go(Number(text), unit);
  };
  // the unit's words agree with the count; with none (today), the plural ("In – days")
  const units = DAY_UNITS.map((u) => ({ value: u, label: t(`when.unit.${u}`, { count: shown?.count ?? 0 }) }));
  // words in the sentence, not fields: the date and time below are the fields (owner: four boxes read as a form)
  const word = "gap-1 pr-1.5 [&_svg]:size-3.5";
  const parts = rich<"when.in", ReactNode>("when.in", {
    count: () => (
      <Select<number> key="count" items={counts} value={shown?.count ?? null} onValueChange={(n) => n !== null && go(n, unit)}>
        <SelectTrigger look="inline" size="sm" data-testid={`${testPrefix}-in-count`} aria-label={t("when.in.count")} className={word} onKeyDownCapture={onCountKey} onBlur={() => (typed.current = { text: "", at: 0 })}>
          <SelectValue placeholder={t("when.in.none")} className="tabular" />
        </SelectTrigger>
        <SelectContent align="start">
          {counts.map((c) => (
            <SelectItem key={c.value} value={c.value} className="tabular">
              {c.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    ),
    unit: () => (
      <Select<DayUnit> key="unit" items={units} value={unit} onValueChange={(u) => {
          const next = u && withUnit(shown, u);
          if (next) go(next.count, next.unit);
          else if (u) setUnit(u);
        }}>
        <SelectTrigger look="inline" size="sm" data-testid={`${testPrefix}-in-unit`} aria-label={t("when.in.unit")} className={word}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="start">
          {units.map((u) => (
            <SelectItem key={u.value} value={u.value}>
              {u.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    ),
  });
  return (
    <div role="group" aria-label={t("when.in.label")} className="flex h-8 items-center gap-1 text-sm" data-testid={`${testPrefix}-in`}>
      {parts.map((p, i) =>
        typeof p !== "string" ? p : p.trim() === "" ? null : (
          // the words line up with the rows' text above (their 8 px inset) when they lead
          <span key={i} className={cn("whitespace-nowrap", i === 0 && "ps-2")}>
            {p.trim()}
          </span>
        ),
      )}
    </div>
  );
}

/**
 * A moment of your own, set with a button: the date and time above, why it can't be set yet under them (past, or after
 * `before`: a Plan's end), and the button. The clock is read again on
 * submit, since the moment can pass while it's open. Plan 87's reminder, plan 162's follow-up Later and plan 204's Later
 * share it.
 */
export function WhenForm({ start, testPrefix, submit, onSet, before = null, notes, formTestId, className, noteClassName }: { start: number; testPrefix: string; submit: string; onSet: (at: number) => void; /** the moment it must come before */ before?: number | null; /** what's said when it's at or after `before` (by default, "before it ends") */ notes?: { late: string }; formTestId?: string; className?: string; noteClassName?: string }) {
  const when = useWhen(start);
  const formRef = useRef<HTMLFormElement>(null);
  const noteId = useId();
  const [, recheck] = useState(0);
  const late = before !== null && when.ready && when.chosen >= before;
  const shown = { ...when, past: when.past || late };
  return (
    <form
      ref={formRef}
      className={cn("flex flex-col gap-2", className)}
      data-testid={formTestId}
      onSubmit={(e) => {
        e.preventDefault();
        if (!when.ready || late) return;
        if (when.chosen <= Date.now()) return recheck((n) => n + 1);
        onSet(when.chosen);
      }}
    >
      <WhenFields when={shown} testPrefix={testPrefix} describedBy={noteId} onEnter={() => formRef.current?.requestSubmit()} />
      {shown.past && (
        <p id={noteId} className={cn("text-xs text-destructive-ink", noteClassName)} data-testid={`${testPrefix}-past`}>
          {when.past ? t("remind.past") : (notes?.late ?? t("dated.laterPastEnd"))}
        </p>
      )}
      <Button type="submit" size="sm" data-testid={`${testPrefix}-set`} disabled={shown.past || !when.ready} className="self-end">
        {submit}
      </Button>
    </form>
  );
}
