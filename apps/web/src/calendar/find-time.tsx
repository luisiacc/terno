import { isValidEmail } from "@terno/core";
import { Input } from "@terno/ui/components/input";
import { client } from "~/rpc/connection";
import { commonTimes, DEFAULT_SLOTS, type SlotRequest, type Stretch } from "@terno/client/calendar/availability";
import { addDays, dayStart, weekOf } from "@terno/client/calendar/view";
import { freeTimeText } from "@terno/client/calendar/format";
import { comparisonZone } from "./comparison-zone";
import { getLocale, t } from "@terno/i18n";
import { Calendar, CALENDAR_LOCALES } from "@terno/ui/components/calendar";
import { Button } from "@terno/ui/components/button";
import { Checkbox } from "@terno/ui/components/checkbox";
import { IconButton } from "@terno/ui/components/icon-button";
import { Popover, PopoverContent, PopoverTrigger } from "@terno/ui/components/popover";
import { CalendarClock, Check, ChevronLeft, ChevronRight } from "@terno/ui/icons";
import { useState } from "react";
import { saveBlob } from "~/lib/attachments";
import { snack } from "~/lib/snack";
import { spaceKey } from "~/lib/spaces";
import { useApp } from "~/state/app";
import { freeTimesText, insertFreeTimes, useFreeTimes } from "./free-times";
import { Choice } from "./scheduling";
import { calendar, newEvent, weekStart, useCalendarState, useScopedCalendars } from "./state";

export function FindTime({ draftKey, disabled }: { draftKey?: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const enabled = useApp((s) => s.settings?.calendarEnabled);
  const space = useApp(spaceKey);
  if (!enabled) return null;
  const label = t(draftKey ? "palette.insertFreeTimes" : "calendar.find");
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger render={<IconButton label={label} disabled={disabled} data-testid="find-time"><CalendarClock /></IconButton>} />
    <PopoverContent align={draftKey ? "start" : "end"} aria-label={label} className="max-h-(--available-height) w-96 overflow-y-auto p-4 text-sm"
      onKeyDown={(e) => { if (e.key !== "Escape") e.stopPropagation(); }}>
      {open && <Finder key={space} draftKey={draftKey} close={() => setOpen(false)} />}
    </PopoverContent>
  </Popover>;
}

const minutes = (n: number) => ({ value: String(n), label: n + " min" });
const hours = Array.from({ length: 25 }, (_, h) => ({ value: String(h), label: String(h).padStart(2, "0") + ":00" }));
const pageSize = 6;
const period = (days: number) => days === 1 ? t("calendar.oneDay") : t("calendar.findRange", { days });

// Keep repeated searches local to this window and Space. Never remember addresses.
const searches = new Map<string, SlotRequest>();
function Finder({ draftKey, close }: { draftKey?: string; close(): void }) {
  useCalendarState(!!draftKey);
  const calendars = useScopedCalendars();
  const scope = useApp(spaceKey);
  const [request, set] = useState(() => searches.get(scope) ?? DEFAULT_SLOTS);
  const [chosen, chooseCalendar] = useState<number>();
  const [picking, pick] = useState(false);
  const [reserve, setReserve] = useState(true);
  const [creating, setCreating] = useState(false);
  const [comparison] = useState(comparisonZone);
  const today = dayStart(Date.now());
  const nextWeek = Math.round((addDays(weekOf(today, weekStart()), 7) - today) / 86_400_000);
  const first = addDays(today, request.offset);
  const dates = new Intl.DateTimeFormat(getLocale(), { month: "short", day: "numeric" });
  const compared = comparison && new Intl.DateTimeFormat(getLocale(), { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: comparison });
  const [page, setPage] = useState(0);
  const [picked, select] = useState<number[]>([]);
  const result = useFreeTimes(true, request);
  const update = (patch: Partial<SlotRequest>) => {
    const next = { ...request, ...patch };
    searches.delete(scope);
    if (searches.size >= 12) searches.delete(searches.keys().next().value!);
    searches.set(scope, next);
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
  const key = JSON.stringify([source, addresses, request, personal]);
  const team = checked?.key === key ? checked : null;
  const slots = addresses.length ? team?.slots ?? [] : personal;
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
  const destination = writable.find((c) => c.id === chosen) ??
    (addresses.length && account?.writable ? account : undefined) ??
    included.find((c) => c.visible && c.primary) ?? included.find((c) => c.visible) ?? included[0];
  const local = destination?.source === "local" || destination?.simulated;
  const book = async (slot: Stretch) => {
    if (!destination || creating) return;
    setCreating(true);
    const protection = local && reserve && request.buffer ? { kind: "busy" as const, before: 0, after: request.buffer, departure: false } : undefined;
    try {
      if (await newEvent(slot, { protection }, undefined, destination.id)) {
        close();
        calendar.goTo(slot.startMs, "day");
      }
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
  const withinHorizon = () => current.every((s) => s.startMs > Date.now() && s.endMs <= Date.now() + 90 * 86_400_000);
  const prepare = () => {
    if (!withinHorizon()) return void snack.error(t("calendar.bookingLimit"));
    const output = { kind: "slots", zone, slots: current.map(({ startMs, endMs }) => ({ startMs, endMs })) };
    saveBlob(new Blob([JSON.stringify(output)], { type: "application/json" }), "booking.terno.json");
  };
  const submit = () => {
    if (draftKey) {
      if (insertFreeTimes(draftKey, selection, zone)) close();
    } else {
      void navigator.clipboard.writeText(zone + "\n" + freeTimesText(current))
        .then(() => snack.success(t("calendar.findCopied")), () => snack.error(t("calendar.copyTimesFailed")));
    }
  };
  return <div className="flex flex-col gap-3" data-testid="time-options">
    <h2 className="font-medium">{t("calendar.findPersonal", { zone })}</h2>
    <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
      <Popover open={picking} onOpenChange={pick}>
        <PopoverTrigger render={<Button variant="ghost" size="xs" className="-ml-2" />}>
          <CalendarClock />{dates.formatRange(first, addDays(first, request.days - 1))}
        </PopoverTrigger>
        <PopoverContent className="w-auto p-2" align="start">
          <Calendar mode="single" required selected={new Date(first)} defaultMonth={new Date(first)}
            disabled={[{ before: new Date(today) }, { after: new Date(addDays(today, 90)) }]}
            locale={CALENDAR_LOCALES[getLocale() as keyof typeof CALENDAR_LOCALES] ?? CALENDAR_LOCALES.en}
            onSelect={(day) => { update({ offset: Math.round((day.getTime() - today) / 86_400_000) }); pick(false); }} />
        </PopoverContent>
      </Popover>
      {comparison && <span>{comparison.split("/").at(-1)?.replaceAll("_", " ")}</span>}
    </div>
    <div className="grid grid-cols-2 gap-2">
      <Choice label={t("calendar.findPeriod")} value={String(request.offset)} options={Array.from(new Set([0, 1, nextWeek, nextWeek + 7, request.offset]), (n) => ({
        value: String(n), label: n === 0 ? t("calendar.today") : n === 1 ? t("calendar.tomorrow") : n === nextWeek ? t("calendar.nextWeek") : n === nextWeek + 7 ? t("calendar.inTwoWeeks") : dates.format(first),
      }))} onChange={(v) => update({ offset: Number(v) })} />
      <Choice label={period(request.days)} value={String(request.days)} options={[1, 3, 7, 14].map((n) => ({ value: String(n), label: period(n) }))} onChange={(v) => update({ days: Number(v) })} />
      <div className="col-span-2 flex items-center gap-2">
        <span className="shrink-0 text-muted-foreground">{t("calendar.findHours")}</span>
        <Choice label={t("calendar.field.starts")} value={String(request.startHour)} options={hours.slice(0, request.endHour)} onChange={(v) => update({ startHour: Number(v) })} />
        <span>–</span>
        <Choice label={t("calendar.field.ends")} value={String(request.endHour)} options={hours.slice(request.startHour + 1)} onChange={(v) => update({ endHour: Number(v) })} />
      </div>
      <div className="flex flex-col gap-1"><span className="text-xs text-muted-foreground">{t("calendar.findLength")}</span>
        <Choice label={t("calendar.findLength")} value={String(request.minutes)} options={[15, 30, 45, 60, 90, 120].map(minutes)} onChange={(v) => update({ minutes: Number(v) })} /></div>
      <div className="flex flex-col gap-1"><span className="text-xs text-muted-foreground">{t("calendar.findGap")}</span>
        <Choice label={t("calendar.findGap")} value={String(request.buffer)} options={[0, 5, 10, 15, 30, 45, 60].map(minutes)} onChange={(v) => update({ buffer: Number(v) })} /></div>
    </div>
    <label className="flex items-center gap-2"><Checkbox checked={request.weekends} onCheckedChange={(weekends) => update({ weekends })} />{t("calendar.findWeekends")}</label>
    <Popover>
      <PopoverTrigger render={<Button size="sm" variant="outline" />}>{t("calendar.findCheck")} · {calendars.filter((c) => !request.exclude.includes(c.id)).length}/{calendars.length}</PopoverTrigger>
      <PopoverContent className="flex max-h-64 w-72 flex-col gap-2 overflow-auto p-3 text-sm">
        {calendars.map((c) => <label key={c.id} className="flex items-center gap-2"><Checkbox checked={!request.exclude.includes(c.id)}
          onCheckedChange={(on) => update({ exclude: on ? request.exclude.filter((id) => id !== c.id) : [...request.exclude, c.id] })} />{c.label}</label>)}
      </PopoverContent>
    </Popover>
    {!!request.exclude.length && <p className="text-xs text-muted-foreground">{t("calendar.excludedTimes")} {calendars.filter((c) => request.exclude.includes(c.id)).map((c) => c.label).join(", ")}</p>}
    {!draftKey && !!writable.length && <>
      <div className="flex items-center gap-2"><span className="shrink-0 text-xs text-muted-foreground">{t("calendar.bookOn")}</span>
        <Choice label={t("calendar.bookOn")} value={String(destination?.id ?? "")} disabled={creating}
          options={[...(!destination ? [{ value: "", label: t("calendar.chooseSource") }] : []), ...writable.map((c) => ({ value: String(c.id), label: c.label }))]}
          onChange={(v) => chooseCalendar(Number(v))} /></div>
      {!!request.buffer && (local ? <label className="flex items-center gap-2 text-xs"><Checkbox checked={reserve} onCheckedChange={setReserve} />{t("calendar.reserveAfter", { minutes: request.buffer })}</label>
        : <p className="text-xs text-muted-foreground">{t("calendar.gapOnly")}</p>)}
    </>}
    {!sources.length && calendars.some((c) => c.simulated) && <p className="text-xs text-muted-foreground">{t("calendar.noDemoSchedules")}</p>}
    {(!!sources.length || !!emails) && <div className="flex flex-col gap-2">
      <Input disabled={checking} aria-label={t("calendar.peopleRooms")} placeholder={t("calendar.peopleRooms")} value={emails}
        onChange={(e) => { changeEmails(e.target.value); select([]); show(undefined); setPage(0); }} />
      {!!addresses.length && <>
        <Choice label={t("calendar.checkWith")} value={account ? String(account.id) : "none"}
          options={[{ value: "none", label: t("calendar.checkWith") }, ...sources.map((c) => ({ value: String(c.id), label: c.label }))]}
          onChange={(v) => { chooseSource(Number(v)); select([]); show(undefined); }} />
        {account && <span className="text-xs text-muted-foreground">{t("calendar.teamLookup", { provider: t(account.source === "google" ? "calendar.provider.google" : "calendar.provider.outlook") })}</span>}
        <Button size="sm" variant="outline" disabled={!account || checking || !personal.length || addresses.length > 20 || !addresses.every((a) => isValidEmail(a))}
          onClick={() => void check()}>{t(checking ? "palette.freeTimes.reading" : "calendar.checkSchedules")}</Button>
      </>}
    </div>}
    <div className="flex flex-col gap-px border-t border-hairline pt-2" aria-live="polite">
      {!!team?.unknown.length && <p className="text-muted-foreground wrap-anywhere">{t("calendar.teamUnknown")} · {team.unknown.join(", ")}</p>}
      {!slots.length && (!addresses.length || !personal.length || (team && !team.unknown.length)) && <p className="text-muted-foreground">{t(!result || (result.kind === "free" && result.refreshing) ? "palette.freeTimes.reading" :
        result.kind === "free" ? "calendar.findEmpty" : result.kind === "incomplete" ? "palette.freeTimes.incomplete" : result.kind === "noCalendars" ? "palette.freeTimes.noCalendars" : "palette.freeTimes.failed")}</p>}
      {result?.kind === "free" && !result.refreshing && !!result.blockers?.length && <p className="text-xs wrap-anywhere">
        {t("calendar.allDayBlocks")} {result.blockers.map((i) => [i.title, calendars.find((c) => c.id === i.calendarId)?.label].filter(Boolean).join(" · ")).join(", ")}
      </p>}
      {current.map((s) => <Button disabled={!draftKey && (!destination || creating)} key={s.startMs} size="sm" variant="ghost" data-testid="time-option" aria-pressed={draftKey ? picked.includes(s.startMs) : undefined}
        className="h-auto flex-wrap justify-start py-1 tabular-nums aria-pressed:bg-muted" onClick={() => choose(s)}>{freeTimeText(s)}
        {compared && <span className="ml-auto text-xs text-muted-foreground">{compared.formatRange(s.startMs, s.endMs)}</span>}{draftKey && picked.includes(s.startMs) && <Check className="ml-auto" />}</Button>)}
    </div>
    {!draftKey && !withinHorizon() && <p className="text-xs text-muted-foreground">{t("calendar.bookingLimit")}</p>}
    {!!slots.length && <div className="flex items-center gap-1">
      <IconButton label={t("calendar.findPrev")} disabled={!at} onClick={() => setPage(at - 1)}><ChevronLeft /></IconButton>
      <IconButton label={t("calendar.findNext")} disabled={(at + 1) * pageSize >= slots.length} onClick={() => setPage(at + 1)}><ChevronRight /></IconButton>
      {!draftKey && <Button variant="ghost" size="sm" disabled={!withinHorizon()} onClick={prepare}>{t("calendar.bookingFile")}</Button>}
      <Button className="ml-auto" size="sm" disabled={!!draftKey && !selection.length} onClick={submit}>{draftKey ? t("calendar.findInsert") + " · " + selection.length : t("calendar.findCopy")}</Button>
    </div>}
  </div>;
}
