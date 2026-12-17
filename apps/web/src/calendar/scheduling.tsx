// Plan 482. Keep a multi-field change local until Apply, so a series asks for scope only once.
import { useState, type ReactNode } from "react";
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
import { ToggleGroup, ToggleGroupItem } from "@terno/ui/components/toggle-group";
import { ChevronDown, Plus } from "@terno/ui/icons";
import { ZoneEditor, zoneSummary } from "./zones";

type Apply = (patch: Partial<CalendarEventDraft>) => void;
type Props = { id: string; draft: CalendarEventDraft; writable: boolean; save: Apply };

export function Choice<V extends string>({ id, label, value, options, onChange, disabled, testId }: {
  id?: string; label: string; value: V; options: { value: V; label: string }[]; onChange: (v: V) => void; disabled?: boolean; testId?: string;
}) {
  return (
    <Select value={value} disabled={disabled} items={options} onValueChange={(v) => { if (v !== null) onChange(v); }}>
      <SelectTrigger id={id} aria-label={label} size="sm" className="w-full" data-testid={testId}><SelectValue /></SelectTrigger>
      <SelectContent>{options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
    </Select>
  );
}

function Picker({ id, label, summary, testId, save, children, wide }: {
  id: string; label: string; summary: string; testId: string; wide?: boolean; save: Apply; children: (apply: Apply) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button id={id} size="sm" variant="outline" data-testid={testId} className="w-full justify-between font-normal" title={summary} />}>
        <span className="truncate">{summary}</span><ChevronDown aria-hidden className="text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="end" aria-label={label}
        onKeyDownCapture={(e) => {
          // The closed combobox consumes Escape to clear its value. Here Escape cancels the whole edit.
          if (e.key !== "Escape" || !(e.target instanceof HTMLInputElement) || !e.target.matches('[role="combobox"][aria-expanded="false"]')) return;
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
        }}
        className={`flex max-h-(--available-height) max-w-(--available-width) flex-col gap-3 overflow-y-auto p-3 text-sm ${wide ? "w-96" : "w-84"}`}>
        <h3 className="font-medium">{label}</h3>
        {children((patch) => { setOpen(false); save(patch); })}
      </PopoverContent>
    </Popover>
  );
}

function ApplyButton({ error, onClick }: { error?: string; onClick: () => void }) {
  return <>
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    <Button size="sm" className="self-end" disabled={!!error} data-testid="calendar-apply" onClick={onClick}>{t("calendar.field.apply")}</Button>
  </>;
}

export function TimeZones({ id, draft, writable, save }: Props) {
  return <Picker id={id} label={t("calendar.field.zones")} summary={zoneSummary(draft)} testId="calendar-zones" save={save}>
    {(apply) => <ZoneEditor draft={draft} writable={writable} apply={apply} />}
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

export function Repeat({ id, draft, writable, save, rule }: Props & { rule: string | null }) {
  const value = repeatChoiceOf(draft, rule);
  const summary = repeatSummary(draft, rule);
  return <Picker id={id} label={t("calendar.field.repeat")} testId="calendar-repeat" summary={summary} save={save}>
    {(apply) => value === "custom" ? <p className="break-words text-muted-foreground">{rule}</p> :
      <RepeatEditor draft={draft} apply={apply} writable={writable} />}
  </Picker>;
}

const units = { daily: "days", weekly: "weeks", monthly: "months", yearly: "years" } as const;
const singular = { daily: "day", weekly: "week", monthly: "month", yearly: "year" } as const;
const every = (r: CalendarRepeat) => [t("calendar.repeat.every"), r.interval, t(`calendar.repeat.${units[r.freq]}`).toLocaleLowerCase(getLocale())].join(" ");
const ordinal = ({ week, weekday: day }: NonNullable<CalendarRepeat["monthly"]>) => week === -1
  ? t("calendar.repeat.last", { weekday: weekday(day, "long") })
  : t("calendar.repeat.ordinal", { week, weekday: weekday(day, "long") });

function RepeatEditor({ draft, apply, writable }: { draft: CalendarEventDraft; apply: Apply; writable: boolean }) {
  const [r, set] = useState(draft.repeat ?? null);
  const date = partsOf(draft.start).date;
  const day = dayOf(date);
  const days = r?.weekdays ?? [day.getDay()];
  const end = r?.until !== undefined ? "until" : r?.count ? "after" : "forever";
  const first = r && r !== draft.repeat ? firstRepeatDate(date, r) : date;
  const error = r?.freq === "weekly" && !days.length ? t("calendar.repeat.chooseDay")
    : r?.until !== undefined && r.until < first ? t("calendar.repeat.invalidEnd") : undefined;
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
    {writable && <ApplyButton error={error} onClick={() => apply({ repeat: r })} />}
  </>;
}

const factors = { minutes: 1, hours: 60, days: 1440, weeks: 10080 };
type Unit = keyof typeof factors;
type Reminder = { email: boolean; minutes: number; unit: Unit };
const bestUnit = (m: number): Unit => !m || m % 60 ? "minutes" : m % 1440 ? "hours" : m % 10080 ? "days" : "weeks";
const reminder = (minutes: number, email: boolean): Reminder => ({ minutes, email, unit: bestUnit(minutes) });
export function reminderSummary(draft: CalendarEventDraft) {
  const count = (draft.alerts?.length ?? 0) + (draft.emailAlerts?.length ?? 0);
  if (count > 1) return t("calendar.alert.summary", { count });
  if (draft.emailAlerts?.length) return t("calendar.alert.email") + " · " + alertLabel(draft.emailAlerts[0]!);
  return alertLabel(draft.alerts?.[0] ?? -1);
}

export function Reminders({ id, draft, writable, save, google, graph }: Props & { google: boolean; graph: boolean }) {
  const rows = [...(draft.alerts ?? []).map((m) => reminder(m, false)), ...(draft.emailAlerts ?? []).map((m) => reminder(m, true))];
  return <Picker wide={google} id={id} label={t("calendar.field.alert")} testId="calendar-alert" summary={reminderSummary(draft)} save={save}>
    {(apply) => <ReminderEditor initial={rows} google={google} max={graph ? 1 : CALENDAR_ALERTS_MAX} writable={writable} apply={apply} />}
  </Picker>;
}

function ReminderEditor({ initial, google, max, writable, apply }: {
  initial: Reminder[]; google: boolean; max: number; writable: boolean; apply: Apply;
}) {
  const [rows, set] = useState(initial);
  const patch = (i: number, change: Partial<Reminder>) => set((all) => all.map((r, j) => i === j ? { ...r, ...change } : r));
  const invalid = rows.some((r, i) => !Number.isInteger(r.minutes) || r.minutes > 40320 || rows.some((s, j) => j < i && r.minutes === s.minutes && r.email === s.email));
  const add = () => {
    const minutes = [10, 30, 60, 1440, 0].find((m) => !rows.some((r) => !r.email && r.minutes === m))!;
    set([...rows, reminder(minutes, false)]);
  };
  return <>
    {!rows.length ? <span className="text-muted-foreground">{t("calendar.alert.none")}</span> :
      <div className="flex flex-col gap-2">
        <span className="text-xs text-muted-foreground">{t("calendar.alert.time")}</span>
        {rows.map((r, i) => <div key={i} className="flex items-center gap-2">
          <NumberField className="w-16 shrink-0" steppers={false} format={{ useGrouping: false, maximumFractionDigits: 0 }} aria-label={t("calendar.alert.time")} disabled={!writable} min={0} value={r.minutes / factors[r.unit]}
            onValueChange={(n) => { if (n !== null) patch(i, { minutes: n * factors[r.unit] }); }} />
          <Choice<Unit> label={t("calendar.alert.unit")} disabled={!writable} value={r.unit}
            options={(Object.keys(factors) as Unit[]).map((value) => ({ value, label: t(`calendar.alert.unit.${value}`, { count: r.minutes / factors[r.unit] }) }))}
            onChange={(unit) => patch(i, { unit, minutes: r.minutes / factors[r.unit] * factors[unit] })} />
          {google ? <Choice label={t("calendar.alert.type")} disabled={!writable} value={r.email ? "email" : "display"}
            options={([ "display", "email" ] as const).map((v) => ({ value: v, label: t(`calendar.alert.${v}`) }))}
            onChange={(v) => patch(i, { email: v === "email" })} /> : <span className="shrink-0 text-muted-foreground">{t("calendar.alert.display")}</span>}
          {writable && <CloseButton label={t("calendar.alert.remove", { index: i + 1 })} onClick={() => set(rows.filter((_, j) => i !== j))} />}
        </div>)}
      </div>}
    {invalid && <p role="alert" className="text-xs text-destructive">{t("calendar.alert.limit")}</p>}
    {writable && <div className="flex items-center gap-2">
      {rows.length < max && <Button variant="ghost" size="sm" onClick={add}>
        <Plus aria-hidden />{t("calendar.alert.add")}
      </Button>}
      <Button size="sm" className="ml-auto" data-testid="calendar-apply" disabled={invalid}
        onClick={() => apply({ alerts: rows.filter((r) => !r.email).map((r) => r.minutes), ...(google && { emailAlerts: rows.filter((r) => r.email).map((r) => r.minutes) }) })}>{t("calendar.field.apply")}</Button>
    </div>}
  </>;
}
