// Plans 490–491. Stage complete scheduling changes in the event draft and save once per picker.
import { useRef, useState, type ReactNode } from "react";
import { alertLabel, dayOf, firstRepeatDate, partsOf, repeatChoiceOf, repeatChoices, repeatOfChoice, type RepeatChoice } from "@terno/client/calendar/draft";
import { CALENDAR_ALERTS_MAX, type CalendarEventDraft, type CalendarRepeat } from "@terno/core";
import { getLocale, t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { CloseButton } from "@terno/ui/components/close-button";
import { Input } from "@terno/ui/components/input";
import { NumberField } from "@terno/ui/components/number-field";
import { Popover, PopoverContent, PopoverTrigger } from "@terno/ui/components/popover";
import { Radio, RadioGroup } from "@terno/ui/components/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@terno/ui/components/select";
import { Toggle } from "@terno/ui/components/toggle";
import { ToggleGroup, ToggleGroupItem } from "@terno/ui/components/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { CalendarClock, ChevronDown, Mail, Plus, Repeat as RepeatIcon } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { durationLabel, ZoneEditor, zoneSummary } from "./zones";

type Apply = (patch: Partial<CalendarEventDraft>) => void;
type Props = { id: string; draft: CalendarEventDraft; writable: boolean; save: Apply };

export function Choice<V extends string>({ id, label, value, options, onChange, disabled, testId, inline }: {
  id?: string; label: string; value: V; options: { value: V; label: string }[]; onChange: (v: V) => void; disabled?: boolean; testId?: string; inline?: boolean;
}) {
  return (
    <Select value={value} disabled={disabled} items={options} onValueChange={(v) => { if (v !== null) onChange(v); }}>
      <SelectTrigger id={id} aria-label={label} size="sm" look={inline ? "inline" : "field"} className={inline ? "min-w-0 max-w-full" : "w-full"} data-testid={testId}><SelectValue /></SelectTrigger>
      <SelectContent className="dark:ring-1 dark:ring-foreground/20">{options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
    </Select>
  );
}

function Picker({ id, label, summary, testId, className, children, onOpenChange }: {
  id: string; label: string; summary: string; testId: string; className?: string; onOpenChange?: (open: boolean) => void; children: () => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const toggle = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };
  return (
    <Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger render={<Button id={id} size="sm" variant="outline" data-testid={testId} className={cn("w-full min-w-0 shrink justify-between", className)} title={summary} />}>
        <span className="truncate">{summary}</span><ChevronDown aria-hidden className="text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="end" aria-label={label}
        onKeyDownCapture={(e) => {
          // The closed combobox consumes Escape to clear its value. Here Escape dismisses the picker.
          if (e.key !== "Escape" || !(e.target instanceof HTMLInputElement) || !e.target.matches('[role="combobox"][aria-expanded="false"]')) return;
          e.preventDefault();
          e.stopPropagation();
          toggle(false);
        }}
        className="flex dark:ring-1 dark:ring-foreground/20 max-h-(--available-height) w-84 max-w-(--available-width) flex-col gap-3 overflow-y-auto p-3 text-sm">
        <h3 className="font-medium">{label}</h3>
        {children()}
      </PopoverContent>
    </Popover>
  );
}

type Batch = Props & { finish: () => void };

export function TimeZones({ id, draft, writable, save, finish }: Batch) {
  return <Picker id={id} label={t("calendar.field.zones")} testId="calendar-zones" className="font-normal" summary={zoneSummary(draft)} onOpenChange={(open) => { if (!open) finish(); }}>
    {() => <ZoneEditor draft={draft} writable={writable} stage={save} />}
  </Picker>;
}

const weekdays = [0, 1, 2, 3, 4, 5, 6];
const weekday = (n: number, style: "short" | "long" = "short") =>
  new Date(2023, 0, 1 + n).toLocaleDateString(getLocale(), { weekday: style });

export function repeatSummary(draft: CalendarEventDraft, rule: string | null) {
  const value = repeatChoiceOf(draft, rule);
  const repeat = draft.repeat;
  const plain = repeatChoices(true).find((c) => c.value === value)!.label;
  return !repeat ? plain : [
    repeat.interval === 1 ? plain : every(repeat),
    repeat.weekdays?.map((d) => weekday(d)).join(", "), repeat.monthly && ordinal(repeat.monthly),
    repeat.count ? "× " + repeat.count : repeat.until,
  ].filter(Boolean).join(" · ");
}

export function Repeat({ id, draft, writable, save, finish, rule }: Batch & { rule: string | null }) {
  const value = repeatChoiceOf(draft, rule);
  const summary = repeatSummary(draft, rule);
  return <Picker id={id} label={t("calendar.field.repeat")} testId="calendar-repeat" summary={summary} onOpenChange={(open) => { if (!open) finish(); }}>
    {() => value === "custom" ? <p className="break-words text-muted-foreground">{rule}</p> :
      <RepeatEditor draft={draft} stage={save} writable={writable} />}
  </Picker>;
}

const units = { daily: "days", weekly: "weeks", monthly: "months", yearly: "years" } as const;
const singular = { daily: "day", weekly: "week", monthly: "month", yearly: "year" } as const;
const every = (r: CalendarRepeat) => [t("calendar.repeat.every"), r.interval, t(`calendar.repeat.${units[r.freq]}`).toLocaleLowerCase(getLocale())].join(" ");
const ordinal = ({ week, weekday: day }: NonNullable<CalendarRepeat["monthly"]>) => week === -1
  ? t("calendar.repeat.last", { weekday: weekday(day, "long") })
  : t("calendar.repeat.ordinal", { week, weekday: weekday(day, "long") });

function RepeatEditor({ draft, stage, writable }: { draft: CalendarEventDraft; stage: Apply; writable: boolean }) {
  const [original] = useState(draft.repeat);
  const [r, setRepeat] = useState(original ?? null);
  const date = partsOf(draft.start).date;
  const validate = (rule: CalendarRepeat | null) => {
    if (rule?.freq === "weekly" && rule.weekdays?.length === 0) return { first: date, error: t("calendar.repeat.chooseDay") };
    const first = rule ? firstRepeatDate(date, rule) : date;
    return { first, error: rule?.until !== undefined && rule.until < first ? t("calendar.repeat.invalidEnd") : undefined };
  };
  const set = (next: CalendarRepeat | null) => {
    setRepeat(next);
    // Dismissal must never commit an intermediate selection from an incomplete rule.
    stage({ repeat: validate(next).error ? original : next });
  };
  const day = dayOf(date);
  const days = r?.weekdays ?? [day.getDay()];
  const end = r?.until !== undefined ? "until" : r?.count ? "after" : "forever";
  const { first, error } = validate(r);
  const pattern = { weekday: day.getDay(), week: Math.ceil(day.getDate() / 7) };
  const monthly = [pattern, { ...pattern, week: -1 }];
  if (r?.monthly && !monthly.some((m) => m.week === r.monthly!.week && m.weekday === r.monthly!.weekday)) monthly.push(r.monthly);
  return <>
    <RadioGroup aria-label={t("calendar.field.repeat")} value={r?.freq ?? "never"} disabled={!writable}
      className="grid grid-cols-2 gap-y-1" data-testid="calendar-frequency"
      onValueChange={(v) => { if (v !== r?.freq) set(repeatOfChoice(v as RepeatChoice) ?? null); }}>
      {repeatChoices(false).map(({ value, label }) => (
        <Radio key={value} value={value} className="min-h-7 first:col-span-2">{label}</Radio>
      ))}
    </RadioGroup>
    {r && <>
      <div className="flex items-center gap-2">
        <span>{t("calendar.repeat.every")}</span>
        <NumberField disabled={!writable} className="w-28" aria-label={t("calendar.repeat.every")} value={r.interval} min={1} max={999}
          onValueChange={(interval) => { if (interval) set({ ...r, interval }); }} />
        <span>{t(`calendar.repeat.${(r.interval === 1 ? singular : units)[r.freq]}`).toLocaleLowerCase(getLocale())}</span>
      </div>
      {r.freq === "weekly" &&
        <ToggleGroup multiple disabled={!writable} aria-label={t("calendar.repeat.on")} className="w-full" value={days.map(String)}
          onValueChange={(v: string[]) => set({ ...r, weekdays: v.map(Number).sort() })}>
          {weekdays.map((d) => <ToggleGroupItem key={d} size="sm" className="min-w-0 flex-1 px-0 text-xs" value={String(d)} aria-label={weekday(d, "long")}>{weekday(d)}</ToggleGroupItem>)}
        </ToggleGroup>}
      {r.freq === "monthly" &&
        <Choice label={t("calendar.repeat.on")} disabled={!writable} value={r.monthly ? ordinal(r.monthly) : "date"}
          options={[{ value: "date", label: t("calendar.repeat.dayOfMonth", { day: day.getDate() }) }, ...monthly.map((m) => ({ value: ordinal(m), label: ordinal(m) }))]}
          onChange={(v) => set({ ...r, monthly: monthly.find((m) => ordinal(m) === v) })} />}
      <div className="flex items-center gap-3">
        <span>{t("calendar.repeat.end")}</span>
        <Choice label={t("calendar.repeat.end")} disabled={!writable} value={end} testId="calendar-repeat-end"
          options={(["forever", "after", "until"] as const).map((v) => ({ value: v, label: t(`calendar.repeat.${v}`) }))}
          onChange={(v) => set({ ...r, count: v === "after" ? r.count ?? 10 : undefined, until: v === "until" ? r.until ?? first : undefined })} />
      </div>
      {end === "after" && <label className="flex items-center justify-between gap-2">{t("calendar.repeat.count")}
        <NumberField disabled={!writable} className="w-32" aria-label={t("calendar.repeat.count")} min={1} max={9999} value={r.count}
          onValueChange={(count) => { if (count) set({ ...r, count }); }} />
      </label>}
      {end === "until" && <Input type="date" disabled={!writable} aria-label={t("calendar.repeat.endDate")} value={r.until} min={first} onChange={(e) => set({ ...r, until: e.target.value })} />}
    </>}
    {first !== date && <p className="text-xs text-muted-foreground">{t("calendar.repeat.first", { date: dayOf(first).toLocaleDateString(getLocale(), { dateStyle: "medium" }) })}</p>}
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
  </>;
}

const factors = { minutes: 1, hours: 60, days: 1440, weeks: 10080 };
type Unit = keyof typeof factors;
// An untouched custom amount is undefined. An edited field with no valid number is null.
type Reminder = { key: number; email: boolean; amount: number | null | undefined; unit: Unit };
const bestUnit = (m: number): Unit => !m || m % 60 ? "minutes" : m % 1440 ? "hours" : m % 10080 ? "days" : "weeks";
function reminder(minutes: number, email: boolean, key: number): Reminder {
  const unit = bestUnit(minutes);
  return { key, email, amount: minutes / factors[unit], unit };
}

function reminderPatch(rows: Reminder[], google: boolean) {
  const alerts: number[] = [], emailAlerts: number[] = [];
  for (const { amount, unit, email } of rows) {
    if (amount == null) return null;
    const minutes = amount * factors[unit];
    const list = email ? emailAlerts : alerts;
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > 40320 || list.includes(minutes)) return null;
    list.push(minutes);
  }
  return { alerts, ...(google && { emailAlerts }) };
}

/** The first reminder in words, and how many more; null without any. */
export function reminderSummary({ alerts = [], emailAlerts = [] }: Pick<CalendarEventDraft, "alerts" | "emailAlerts">) {
  const all = [...alerts.map(alertLabel), ...emailAlerts.map((m) => t("calendar.alert.email") + " · " + alertLabel(m))];
  return all.length ? { first: all[0]!, more: all.length > 1 ? t("calendar.alert.more", { count: all.length - 1 }) : null, all } : null;
}

/** Its icon says it repeats, or, when it doesn't, that something about its time was set. */
export const scheduleIcon = (draft: CalendarEventDraft, rule: string | null) => draft.repeat || (draft.repeat === undefined && rule) ? RepeatIcon : CalendarClock;

/** What was set besides the time, in words: how it repeats, how it shows, the time around it, who sees it. */
export function scheduleSummary(draft: CalendarEventDraft, rule: string | null, { local, graph }: { local: boolean; graph: boolean }) {
  const { kind, before, after } = draft.protection ?? { kind: "busy" as const, before: 0, after: 0 };
  const around = local && !draft.allDay;
  return [
    (draft.repeat || (draft.repeat === undefined && rule)) && repeatSummary(draft, rule),
    draft.busy === false ? t("calendar.field.free") : local && kind !== "busy" && t(`calendar.field.${kind}`),
    around && before > 0 && t("calendar.block.before") + " " + durationLabel(before),
    around && after > 0 && t("calendar.block.after") + " " + durationLabel(after),
    !graph && draft.visibility && draft.visibility !== "default" && t(`calendar.visibility.${draft.visibility}`),
  ].filter(Boolean).join(" · ");
}

const reminderKey = ({ alerts, emailAlerts }: Pick<CalendarEventDraft, "alerts" | "emailAlerts">) =>
  JSON.stringify([alerts ?? [], emailAlerts ?? []]);

/** Open on the card (plan 531): each reminder a number, its unit and, in Google, whether it's a mail. */
export function Reminders({ draft, writable, save, google, graph }: Omit<Props, "id"> & { google: boolean; graph: boolean }) {
  const max = graph ? 1 : CALENDAR_ALERTS_MAX;
  // Keep the user's units and row order while open, even when a save returns the two delivery methods separately.
  const [local, setLocal] = useState<{ rows: Reminder[]; basis: string } | null>(null);
  const basis = reminderKey(draft);
  // Undo or sync replaces both the pending edit and the number fields' uncommitted text.
  const [revision, setRevision] = useState(0);
  if (local && local.basis !== basis) {
    setLocal(null);
    setRevision(revision + 1);
  }
  const nextKey = useRef(CALENDAR_ALERTS_MAX);
  const focusFirst = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  if (!writable && !draft.alerts?.length && !draft.emailAlerts?.length) return <span className="text-muted-foreground">{t("calendar.alert.empty")}</span>;
  const rows = local?.rows ?? [
    ...(draft.alerts ?? []).map((m, i) => reminder(m, false, i)),
    ...(draft.emailAlerts ?? []).map((m, i) => reminder(m, true, i + (draft.alerts?.length ?? 0))),
  ];
  const update = (next: Reminder[], complete = true) => {
    const change = complete && writable ? reminderPatch(next, google) : null;
    const key = change ? reminderKey(change) : basis;
    setLocal({ rows: next, basis: key });
    if (change && key !== basis) save(change);
  };
  const patch = (key: number, change: Partial<Reminder>, complete = true) =>
    update(rows.map((r) => r.key === key ? { ...r, ...change } : r), complete);
  const first = (minutes?: number) => {
    focusFirst.current = true;
    update([{ key: nextKey.current++, email: false, unit: "minutes", amount: minutes }]);
  };
  const add = () => {
    const minutes = [10, 30, 60, 1440, 0].find((m) => !rows.some((r) => !r.email && r.amount != null && r.amount * factors[r.unit] === m))!;
    update([...rows, reminder(minutes, false, nextKey.current++)]);
  };
  const blank = rows.length === 1 && rows[0]!.amount === undefined;
  // `data-calendar-reminders`: leaving the card takes the number still being typed (`takeShown`).
  // It holds the focus of a × that went with its reminder.
  return <div ref={root} tabIndex={-1} className="flex flex-col gap-1.5 outline-none" data-calendar-reminders>
    {!rows.length ? <ReminderPresets choose={first} /> : <div key={revision} className="flex flex-col gap-1.5" ref={(node) => {
      if (node && focusFirst.current) {
        focusFirst.current = false;
        node.querySelector("input")?.select();
      }
    }}>
      {rows.map((r, i) => <div key={r.key} className="flex items-center gap-1.5">
        <NumberField className="w-14 shrink-0" steppers={false} format={{ useGrouping: false, maximumFractionDigits: 0 }} aria-label={t("calendar.alert.time")} disabled={!writable} min={0} allowOutOfRange value={r.amount ?? null}
          commitOnEnter onValueChange={(amount) => patch(r.key, { amount }, false)}
          onUnparsed={() => patch(r.key, { amount: null }, false)}
          onValueCommitted={(amount) => patch(r.key, { amount })} />
        <Choice<Unit> label={t("calendar.alert.unit")} disabled={!writable} value={r.unit}
          options={(Object.keys(factors) as Unit[]).map((value) => ({ value, label: t(`calendar.alert.unit.${value}`, { count: r.amount ?? 0 }) }))}
          onChange={(unit) => patch(r.key, { unit })} />
        {google && <Tooltip>
          <TooltipTrigger render={<Toggle size="sm" className="shrink-0 px-0 text-muted-foreground aria-pressed:text-foreground" aria-label={t("calendar.alert.byEmail")} disabled={!writable} pressed={r.email} onPressedChange={(email) => patch(r.key, { email })} />}>
            <Mail aria-hidden />
          </TooltipTrigger>
          <TooltipContent>{t("calendar.alert.byEmail")}</TooltipContent>
        </Tooltip>}
        {writable && <CloseButton label={t("calendar.alert.remove", { index: i + 1 })} onClick={() => {
          update(rows.filter((row) => row.key !== r.key));
          root.current?.focus({ preventScroll: true });
        }} />}
      </div>)}
    </div>}
    {!blank && !reminderPatch(rows, google) && <p role="alert" className="text-xs text-destructive">{t("calendar.alert.limit")}</p>}
    {writable && !blank && rows.length > 0 && rows.length < max && <Button variant="ghost" size="sm" className="-ml-2.5 self-start" onClick={add}>
      <Plus aria-hidden />{t("calendar.alert.add")}
    </Button>}
  </div>;
}

function ReminderPresets({ choose }: { choose: (minutes?: number) => void }) {
  // as tall as the one reminder that takes its place
  return <div className="flex flex-col gap-1.5">
    <div className="grid h-8 grid-cols-4 items-center gap-1.5">
      {[5, 10, 15, 30].map((minutes) => <Button key={minutes} variant="outline" size="sm" className="px-1" title={alertLabel(minutes)} onClick={() => choose(minutes)}>
        {t("calendar.field.elapsed", { count: minutes })}
      </Button>)}
    </div>
    <Button variant="ghost" size="sm" className="-ml-2.5 self-start" onClick={() => choose()}>
      <Plus aria-hidden />{t("calendar.alert.custom")}
    </Button>
  </div>;
}
