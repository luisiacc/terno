import { CollapsiblePanel, CollapsibleTrigger } from "@terno/ui/components/collapsible";
import { CalendarDisclosure } from "./disclosure";
import { isValidEmail } from "@terno/core";
import { Input } from "@terno/ui/components/input";
import { client } from "~/rpc/connection";
import { closedDays, commonTimes, DEFAULT_SLOTS, rememberedSearch, type SlotRequest, type Stretch } from "@terno/client/calendar/availability";
import { addDays, dayStart, weekOf, type ViewRange } from "@terno/client/calendar/view";
import { dayShort, freeTimeText, hourText, openingTime } from "@terno/client/calendar/format";
import { comparisonZone } from "./comparison-zone";
import { getLocale, t, type LocaleId } from "@terno/i18n";
import { Calendar, CALENDAR_LOCALES } from "@terno/ui/components/calendar";
import { Button } from "@terno/ui/components/button";
import { Checkbox } from "@terno/ui/components/checkbox";
import { IconButton } from "@terno/ui/components/icon-button";
import { Popover, PopoverContent, PopoverTrigger } from "@terno/ui/components/popover";
import { CalendarClock, Check, ChevronDown, ChevronLeft, ChevronRight, Users } from "@terno/ui/icons";
import { useState } from "react";
import { create } from "zustand";
import { snack } from "~/lib/snack";
import { spaceKey } from "~/lib/spaces";
import { useApp } from "~/state/app";
import { AvailabilityDays } from "./availability-days";
import { workTime, workWeek } from "./working-hours";
import { freeTimesText, insertFreeTimes, useFreeTimes, useWorkingDays } from "./free-times";
import { Choice } from "./scheduling";
import { newEvent, showOpening, weekStart, useCalendarState, useScopedCalendars } from "./state";

/** Plan 511: "Suggest another time" on an email: its reply's finder opens on the day it asked for, with its length. */
export interface TimesAsked {
  draftKey: string;
  startMs: number;
  /** to the end of the stretch they asked for any time in; the meeting's own end otherwise */
  endMs?: number;
  minutes: number;
  /** above the times picked: "Could we do one of these instead?" */
  intro?: string;
  /** the email's, for the times as for the words above them */
  language?: LocaleId;
}
/** Hours that hold what was asked when the usual ones don't (a dinner, a Saturday morning): an hour either side of it. */
function askedHours({ startMs, endMs, minutes }: TimesAsked): Pick<SlotRequest, "startHour" | "endHour" | "weekends"> | null {
  const from = new Date(startMs), hour = from.getHours(), weekend = from.getDay() % 6 === 0;
  const until = hour + (from.getMinutes() * 60_000 + (endMs ?? startMs + minutes * 60_000) - startMs) / 3_600_000;
  const outside = hour < DEFAULT_SLOTS.startHour || until > DEFAULT_SLOTS.endHour;
  if (!outside && !weekend) return null;
  return { startHour: outside ? Math.max(0, hour - 1) : DEFAULT_SLOTS.startHour, endHour: outside ? Math.min(24, Math.ceil(until) + 1) : DEFAULT_SLOTS.endHour, weekends: weekend };
}
const useTimesAsked = create<{ asked: TimesAsked | null }>(() => ({ asked: null }));
export const askTimes = (asked: TimesAsked): void => useTimesAsked.setState({ asked });

export function FindTime({ draftKey, disabled, range }: { draftKey?: string; disabled?: boolean; range?: ViewRange }) {
  const [pressed, setPressed] = useState(false);
  const asked = useTimesAsked((s) => (draftKey !== undefined && s.asked?.draftKey === draftKey ? s.asked : null));
  const open = pressed || asked !== null;
  const setOpen = (next: boolean) => {
    setPressed(next);
    if (!next && asked) useTimesAsked.setState({ asked: null });
  };
  const enabled = useApp((s) => s.settings?.calendarEnabled);
  const space = useApp(spaceKey);
  if (!enabled) return null;
  const label = t(draftKey ? "palette.insertFreeTimes" : "calendar.find");
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger render={draftKey ? <IconButton label={label} disabled={disabled} data-testid="find-time"><CalendarClock /></IconButton> :
      <Button size="sm" variant="ghost" aria-label={label} title={label} className="gap-1.5 max-[1099px]:size-8 max-[1099px]:p-0" disabled={disabled} data-testid="find-time"><CalendarClock aria-hidden className="size-[1.15em] max-[1099px]:size-4" /><span className="max-[1099px]:hidden">{label}</span></Button>} />
    <PopoverContent align={draftKey ? "start" : "end"} aria-label={label} className="max-h-(--available-height) w-96 max-w-(--available-width) overflow-y-auto p-4 text-sm"
      onKeyDown={(e) => { if (e.key !== "Escape") e.stopPropagation(); }}>
      {open && <Finder key={JSON.stringify([space, range?.fromMs, range?.toMs])} range={range} draftKey={draftKey} asked={asked} close={() => setOpen(false)} />}
    </PopoverContent>
  </Popover>;
}

const minutes = (n: number) => ({ value: String(n), label: n + " min" });
const hours = () => Array.from({ length: 25 }, (_, h) => ({ value: String(h), label: h === 24 ? "24:00" : hourText(h) }));
const pageSize = 6;
const period = (days: number) => days === 1 ? t("calendar.oneDay") : t("calendar.findRange", { days });

// Keep repeated searches local to this window and Space. Never remember addresses.
const searches = new Map<string, SlotRequest>();
function Finder({ draftKey, range, asked, close }: { draftKey?: string; range?: ViewRange; asked: TimesAsked | null; close(): void }) {
  useCalendarState(!!draftKey);
  const calendars = useScopedCalendars();
  const scope = useApp(spaceKey);
  const today = dayStart(Date.now());
  const base = range?.fromMs ?? today;
  const offsetOf = (day: number) => Math.round((day - base) / 86_400_000);
  const todayOffset = offsetOf(today);
  const viewDates = range && { baseMs: base, offset: 0, days: range.days.length };
  const defaults = { ...DEFAULT_SLOTS, ...viewDates };
  const [beyond] = useState(() => asked && askedHours(asked));
  const [request, set] = useState(() => ({ ...(searches.get(scope) ?? DEFAULT_SLOTS), ...viewDates, ...(asked && { offset: Math.max(0, offsetOf(dayStart(asked.startMs))), minutes: asked.minutes, ...beyond }) }));
  const [chosen, chooseCalendar] = useState<number>();
  const [picking, pick] = useState(false);
  const [reserve, setReserve] = useState(true);
  const [creating, setCreating] = useState(false);
  const [comparison] = useState(comparisonZone);
  const nextWeek = offsetOf(addDays(weekOf(today, weekStart()), 7));
  const first = addDays(base, request.offset);
  const last = addDays(first, request.days - 1);
  const showYear = [first, last].some((day) => new Date(day).getFullYear() !== new Date(today).getFullYear());
  const dates = new Intl.DateTimeFormat(getLocale(), { month: "short", day: "numeric", year: showYear ? "numeric" : undefined });
  const compared = comparison ? new Intl.DateTimeFormat(getLocale(), { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: comparison }) : null;
  const [page, setPage] = useState(0);
  const [picked, select] = useState<number[]>([]);
  const savedHours = useWorkingDays();
  const [override, setOverride] = useState(beyond !== null);
  const schedule = override ? undefined : savedHours;
  const result = useFreeTimes(true, request, override);
  const update = (patch: Partial<SlotRequest>) => {
    const next = { ...request, ...patch };
    const mail = searches.get(scope) ?? DEFAULT_SLOTS;
    searches.delete(scope);
    if (searches.size >= 12) searches.delete(searches.keys().next().value!);
    searches.set(scope, rememberedSearch(next, mail, { hours: !!(savedHours || beyond), dates: !!range }));
    set(next);
    setPage(0);
    select([]);
  };
  const personal = result?.kind === "free" && !result.refreshing ? result.slots : [];
  const sources = calendars.filter((c) => !c.simulated && c.primary && (c.source === "google" || c.source === "graph"));
  const [source, chooseSource] = useState<number>();
  const [emails, changeEmails] = useState("");
  const [checking, wait] = useState(false);
  const [checked, show] = useState<{ key: string; slots: Stretch[]; unknown: string[] }>();
  const account = sources.find((c) => c.id === source);
  const addresses = [...new Set(emails.trim().toLowerCase().split(/[,;\s]+/).filter(Boolean))];
  const key = JSON.stringify([account?.id, addresses, request, schedule, personal]);
  const team = checked?.key === key ? checked : null;
  const slots = addresses.length ? team?.slots ?? [] : personal;
  // why a day isn't among the times: the user's own events, never what a guest's calendar removed (plan 529)
  const closed = result?.kind === "free" && !result.refreshing && result.days ? closedDays(result.days, personal) : [];
  const check = async () => {
    if (!account || checking) return;
    wait(true);
    show(undefined);
    select([]);
    setPage(0);
    try { show({ key, ...await commonTimes(client, account.id, addresses, personal) }); }
    catch { snack.error(t("calendar.scheduleUnavailable")); }
    finally { wait(false); }
  };
  const selection = slots.filter((s) => picked.includes(s.startMs));
  const at = Math.min(page, Math.max(0, Math.ceil(slots.length / pageSize) - 1));
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const writable = calendars.filter((c) => c.writable);
  const included = writable.filter((c) => !request.exclude.includes(c.id));
  const preferred = useApp((s) => s.settings?.calendarDefaults?.calendarId);
  const destination = writable.find((c) => c.id === chosen) ??
    (addresses.length && account?.writable ? account : undefined) ??
    included.find((c) => c.visible && c.id === preferred) ?? included.find((c) => c.visible && c.primary) ?? included.find((c) => c.visible) ?? included[0];
  const local = destination?.source === "local" || destination?.simulated;
  const book = async (slot: Stretch) => {
    if (!destination || creating) return;
    setCreating(true);
    const protection = local && reserve && request.buffer ? { kind: "busy" as const, before: 0, after: request.buffer, departure: false } : undefined;
    try {
      const span = { ...slot, onOpen: () => showOpening(slot.startMs) };
      if (await newEvent(span, { protection }, undefined, destination.id)) close();
    } finally { setCreating(false); }
  };
  const choose = (slot: Stretch) => {
    if (draftKey) {
      select(picked.includes(slot.startMs) ? picked.filter((n) => n !== slot.startMs) : [...picked, slot.startMs]);
    } else {
      void book(slot);
    }
  };
  const current = slots.slice(at * pageSize, (at + 1) * pageSize);
  const submit = () => {
    if (draftKey) {
      void insertFreeTimes(draftKey, selection, asked).then((done) => done && close());
    } else {
      void freeTimesText(current).then((text) => navigator.clipboard.writeText(text))
        .then(() => snack.success(t("calendar.findCopied")), () => snack.error(t("calendar.copyTimesFailed")));
    }
  };
  const changePeople = (value: string) => {
    changeEmails(value);
    select([]);
    show(undefined);
    setPage(0);
  };
  const remaining = Math.max(today, first);
  const weekday = new Date(remaining).getDay();
  const nextWeekday = addDays(remaining, weekday === 6 ? 2 : weekday === 0 ? 1 : 0);
  const weekendOnly = !schedule && !request.weekends && last >= today && last < nextWeekday;
  const allOff = result?.kind === "free" && result.days?.length && result.days.every((d) => d.off);
  const empty = last < today ? "calendar.findPast" : schedule && allOff ? "calendar.workClosed" : weekendOnly ? "calendar.findWeekend" : "calendar.findEmpty";
  const datesLabel = dates.formatRange(first, last);
  const city = (name: string) => name.split("/").at(-1)?.replaceAll("_", " ");
  const timeOptions = hours();
  const conflicts = calendars.filter((c) => !request.exclude.includes(c.id));
  const hasGuests = !!sources.length || !!emails;
  return <div className="flex flex-col gap-3" data-testid="time-options">
    <header className="flex items-center justify-between gap-2">
      <h2 className="font-semibold">{t("calendar.find")}</h2>
      {(override || JSON.stringify(request) !== JSON.stringify(defaults)) &&
        <Button variant="link-secondary" size="xs" onClick={() => { setOverride(false); update({ ...defaults, allDayFree: undefined }); }}>{t("common.reset")}</Button>}
      <span className="ml-auto text-right text-xs text-muted-foreground">{city(zone)}{comparison && " · " + city(comparison)}</span>
    </header>
    <div className="flex flex-wrap items-center gap-1.5">
      <Choice inline label={t("calendar.findLength")} value={String(request.minutes)} options={[...new Set([15, 30, 45, 60, 90, 120, request.minutes])].sort((a, b) => a - b).map(minutes)} onChange={(v) => update({ minutes: Number(v) })} />
      <Choice inline label={t("calendar.findGap")} value={String(request.buffer)}
        options={[0, 5, 10, 15, 30, 45, 60].map((n) => ({ value: String(n), label: n ? t("calendar.findBuffer", { minutes: n }) : t("calendar.findNoBuffer") }))}
        onChange={(v) => update({ buffer: Number(v) })} />
      <Popover>
        <PopoverTrigger render={<Button variant="ghost" size="sm" className="bg-muted px-2" />}>
          <span className="truncate">{schedule ? t("calendar.findHours") : timeOptions[request.startHour]!.label + " – " + timeOptions[request.endHour]!.label}</span><ChevronDown className="text-muted-foreground" />
        </PopoverTrigger>
        <PopoverContent className="max-h-(--available-height) w-72 overflow-y-auto text-sm" align="end" aria-label={t("calendar.findHours")}>
          <h3 className="font-medium">{t("calendar.findHours")}</h3>
          {savedHours && <label className="flex items-center gap-2">
            <Checkbox checked={!!schedule} onCheckedChange={(useSaved) => {
              setOverride(!useSaved);
              update({});
              show(undefined);
            }} />{t("calendar.useWorkHours")}
          </label>}
          {schedule ? <dl className="space-y-1.5 text-xs">
            {workWeek(schedule).map(({ index, label, day }) => <div key={index} className="flex justify-between gap-2">
              <dt>{label}</dt><dd className="tabular-nums text-muted-foreground">{day.enabled ? workTime(day.start) + " – " + workTime(day.end) : t("calendar.workOff")}</dd>
            </div>)}
          </dl> : <>
            <div className="flex items-center gap-2">
              <Choice label={t("calendar.field.starts")} value={String(request.startHour)} options={timeOptions.slice(0, request.endHour)} onChange={(v) => update({ startHour: Number(v) })} />
              <span>–</span>
              <Choice label={t("calendar.field.ends")} value={String(request.endHour)} options={timeOptions.slice(request.startHour + 1)} onChange={(v) => update({ endHour: Number(v) })} />
            </div>
            <label className="flex items-center gap-2"><Checkbox checked={request.weekends} onCheckedChange={(weekends) => update({ weekends })} />{t("calendar.findWeekends")}</label>
          </>}
        </PopoverContent>
      </Popover>
    </div>
    <div className="-my-1 -mx-1 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
      <Popover open={picking} onOpenChange={pick}>
        <PopoverTrigger render={<Button variant="ghost" size="xs" className="px-1 font-normal" />}>
          {datesLabel}<ChevronDown />
        </PopoverTrigger>
        <PopoverContent className="max-h-(--available-height) w-auto overflow-y-auto p-3" align="start" aria-label={t("calendar.findRangeLabel")}>
          <div className="grid grid-cols-2 gap-1.5">
            <Choice label={t("calendar.findPeriod")} value={String(request.offset)} options={Array.from(new Set([todayOffset, todayOffset + 1, nextWeek, nextWeek + 7, request.offset]), (n) => ({
              value: String(n), label: n === todayOffset ? t("calendar.today") : n === todayOffset + 1 ? t("calendar.tomorrow") : n === nextWeek ? t("calendar.nextWeek") : n === nextWeek + 7 ? t("calendar.inTwoWeeks") : dates.format(first),
            }))} onChange={(v) => update({ offset: Number(v) })} />
            <Choice label={period(request.days)} value={String(request.days)} options={Array.from(new Set([1, 3, 7, 14, defaults.days]), (n) => ({ value: String(n), label: period(n) }))} onChange={(v) => update({ days: Number(v) })} />
          </div>
          <Calendar key={first} mode="single" required selected={new Date(first)} defaultMonth={new Date(first)}
            disabled={range ? undefined : [{ before: new Date(today) }, { after: new Date(addDays(today, 90)) }]}
            locale={CALENDAR_LOCALES[getLocale() as keyof typeof CALENDAR_LOCALES] ?? CALENDAR_LOCALES.en}
            onSelect={(day) => { update({ offset: offsetOf(day.getTime()) }); pick(false); }} />
        </PopoverContent>
      </Popover>
      <span>·{!schedule && " " + t(request.weekends ? "calendar.findDaily" : "calendar.findWeekdays") + " ·"}</span>
      <Popover>
        <PopoverTrigger render={<Button size="xs" variant="ghost" className="px-1 font-normal" />}>
          {t("calendar.findCalendars", { selected: conflicts.length, total: calendars.length })}<ChevronDown />
        </PopoverTrigger>
        <PopoverContent className="max-h-64 w-72 gap-2 overflow-auto p-3 text-sm">
          <h3 className="font-medium">{t("calendar.findCheck")}</h3>
          {calendars.map((c) => <label key={c.id} className="flex items-center gap-2 wrap-anywhere"><Checkbox checked={!request.exclude.includes(c.id)}
            onCheckedChange={(on) => update({ exclude: on ? request.exclude.filter((id) => id !== c.id) : [...request.exclude, c.id] })} />{c.label}</label>)}
        </PopoverContent>
      </Popover>
    </div>
    {!!request.exclude.length && <p className="text-xs wrap-anywhere">{t("calendar.excludedTimes")} {calendars.filter((c) => request.exclude.includes(c.id)).map((c) => c.label).join(", ")}</p>}
    {!draftKey && !!writable.length && <>
      <div className="flex min-w-0 items-center gap-2"><span className="shrink-0 text-xs text-muted-foreground">{t("calendar.bookOn")}</span>
        <Choice inline label={t("calendar.bookOn")} value={String(destination?.id ?? "")} disabled={creating}
          options={[...(!destination ? [{ value: "", label: t("calendar.chooseSource") }] : []), ...writable.map((c) => ({ value: String(c.id), label: c.label }))]}
          onChange={(v) => chooseCalendar(Number(v))} /></div>
      {!!request.buffer && (local ? <label className="flex items-center gap-2 text-xs"><Checkbox checked={reserve} onCheckedChange={setReserve} />{t("calendar.reserveAfter", { minutes: request.buffer })}</label>
        : <p className="text-xs text-muted-foreground">{t("calendar.gapOnly")}</p>)}
    </>}
    {hasGuests && <CalendarDisclosure className="border-t border-hairline pt-2">
      <CollapsibleTrigger className="rounded-md py-1 font-medium">
        <Users className="size-[1.15em] text-muted-foreground" />{t("calendar.findGuests")}{!!addresses.length && " · " + addresses.length}
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="flex flex-col gap-2 pt-2 pb-1">
          <Input disabled={checking} aria-label={t("calendar.peopleRooms")} placeholder={t("calendar.peopleRooms")} value={emails}
            onChange={(e) => changePeople(e.target.value)} />
          {!!addresses.length && <>
            <Choice label={t("calendar.checkWith")} value={account ? String(account.id) : "none"} disabled={checking}
              options={[{ value: "none", label: t("calendar.checkWith") }, ...sources.map((c) => ({ value: String(c.id), label: c.label }))]}
              onChange={(v) => { chooseSource(Number(v)); select([]); show(undefined); }} />
            {account && <span className="text-xs text-muted-foreground">{t("calendar.teamLookup", { provider: t(account.source === "google" ? "calendar.provider.google" : "calendar.provider.outlook") })}</span>}
            {addresses.length > 20 && <p role="alert" className="text-xs text-destructive">{t("calendar.teamCheckLimit")}</p>}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button size="xs" variant="ghost" disabled={checking} onClick={() => changePeople("")}>{t("calendar.findClear")}</Button>
              <Button size="sm" variant="secondary" loading={checking} disabled={!account || !personal.length || addresses.length > 20 || !addresses.every((a) => isValidEmail(a))}
                onClick={() => void check()}>{t(checking ? "palette.freeTimes.reading" : "calendar.checkSchedules")}</Button>
            </div>
          </>}
        </div>
      </CollapsiblePanel>
    </CalendarDisclosure>}
    <div className="flex flex-col gap-2 border-t border-hairline pt-2" aria-live="polite">
      {!!addresses.length && !team && !!personal.length && <p className="text-xs text-muted-foreground">{t(checking ? "palette.freeTimes.reading" : "calendar.findUnchecked")}</p>}
      {!!slots.length && <div className="flex items-center gap-1 text-xs text-muted-foreground">
        <span className="mr-auto">{t(team ? "calendar.findShared" : "calendar.findOpen")} · {slots.length}</span>
        <IconButton label={t("calendar.findPrev")} disabled={!at} onClick={() => setPage(at - 1)}><ChevronLeft /></IconButton>
        <IconButton label={t("calendar.findNext")} disabled={(at + 1) * pageSize >= slots.length} onClick={() => setPage(at + 1)}><ChevronRight /></IconButton>
      </div>}
      {!!team?.unknown.length && <p className="text-muted-foreground wrap-anywhere">{t("calendar.teamUnknown")} · {team.unknown.join(", ")}</p>}
      {!slots.length && (!addresses.length || !personal.length || (team && !team.unknown.length)) && <p className="text-muted-foreground">{t(!result || (result.kind === "free" && result.refreshing) ? "palette.freeTimes.reading" :
        result.kind === "free" ? empty : result.kind === "incomplete" ? result.outsideWindow ? "calendar.findBeyondSync" : "palette.freeTimes.incomplete" : result.kind === "noCalendars" ? "palette.freeTimes.noCalendars" : "palette.freeTimes.failed")}</p>}
      {weekendOnly && result?.kind === "free" && <Button size="sm" variant="secondary" onClick={() => update({ weekends: true })}>{t("calendar.findWeekends")}</Button>}
      {!!current.length && <Openings slots={current} picked={draftKey ? picked : undefined}
        disabled={!draftKey && (!destination || creating)} compared={compared} choose={choose} />}
      {!!closed.length && <div className="flex flex-col gap-1 text-xs" data-testid="find-closed-days">
        <h3 className="font-medium">{t("calendar.findClosed")}</h3>
        <ul className="flex flex-col gap-0.5 text-muted-foreground">
          {closed.slice(0, 4).map((day) => <li key={day.dayMs} className="flex gap-2">
            <span className="w-24 shrink-0">{dayShort(day.dayMs)}</span>
            <span className="min-w-0 truncate">{!day.blocks.length ? t("calendar.findShort") : (day.blocks.find((b) => b.event.allDay) ?? day.blocks[0]!).event.title || t("calendar.untitled")}
              {day.blocks.length > 1 && " " + t("calendar.moreConflicts", { count: day.blocks.length - 1 })}</span>
          </li>)}
        </ul>
        {closed.length > 4 && <span className="text-muted-foreground">{t("calendar.findClosedMore", { count: closed.length - 4 })}</span>}
        {/* plan 514: what lasts the day often says where the user is, not that they can't: theirs to say */}
        {closed.some((day) => day.blocks.some((b) => b.event.allDay)) &&
          <Button size="sm" variant="secondary" className="mt-1 self-start" data-testid="find-all-day-free" onClick={() => update({ allDayFree: true })}>{t("calendar.findAllDayFree")}</Button>}
      </div>}
    </div>
    {result?.kind === "free" && !!result.days?.length &&
      <AvailabilityDays refreshing={result.refreshing} days={result.days} calendars={calendars} />}
    {!sources.length && calendars.some((c) => c.simulated) && <p className="text-xs text-muted-foreground">{t("calendar.noDemoSchedules")}</p>}
    {!!slots.length && <div className="flex justify-end border-t border-hairline pt-3">
      <Button size="sm" disabled={!!draftKey && !selection.length} onClick={submit}>{draftKey ? t("calendar.findInsert") + " · " + selection.length : t("calendar.findCopy")}</Button>
    </div>}
  </div>;
}

function Openings({ slots, picked, disabled, compared, choose }: {
  slots: Stretch[];
  picked?: number[];
  disabled: boolean;
  compared: Intl.DateTimeFormat | null;
  choose: (slot: Stretch) => void;
}) {
  const days = new Map<number, Stretch[]>();
  for (const slot of slots) {
    const day = dayStart(slot.startMs);
    const group = days.get(day);
    if (group) group.push(slot);
    else days.set(day, [slot]);
  }
  const date = new Intl.DateTimeFormat(getLocale(), { weekday: "short", month: "short", day: "numeric",
    year: slots.some((s) => new Date(s.startMs).getFullYear() !== new Date().getFullYear()) ? "numeric" : undefined });
  return <div className="flex flex-col gap-2">
    {Array.from(days, ([day, group]) => <div key={day} className="flex items-start gap-2">
      <span className="w-22 shrink-0 pt-1.5 text-xs font-medium">{date.format(day)}</span>
      <div className="grid min-w-0 flex-1 grid-cols-2 gap-1.5">
        {group.map((slot) => {
          const selected = picked?.includes(slot.startMs);
          const other = compared && compared.format(slot.startMs);
          const label = freeTimeText(slot) + (compared ? " · " + compared.formatRange(slot.startMs, slot.endMs) : "");
          return <Button key={slot.startMs} data-testid="time-option" disabled={disabled}
            size="sm" variant={selected ? "default" : "secondary"} aria-pressed={selected}
            aria-description={label} title={label} onClick={() => choose(slot)}
            className="h-auto min-h-8 flex-col gap-0 px-1 py-1 tabular-nums">
            <span className="flex items-center gap-1 whitespace-normal">{selected && <Check />}{openingTime(slot.startMs)}</span>
            <span className="sr-only">{date.format(day)}</span>
            {other && <span className="text-xs whitespace-normal">{other}</span>}
          </Button>;
        })}
      </div>
    </div>)}
  </div>;
}
