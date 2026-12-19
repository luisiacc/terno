import { DEFAULT_SLOTS, type SlotRequest, type Stretch } from "@terno/client/calendar/availability";
import { freeTimeText } from "@terno/client/calendar/format";
import { t } from "@terno/i18n";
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
import { calendar, newEvent, useCalendarState, useScopedCalendars } from "./state";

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

function Finder({ draftKey, close }: { draftKey?: string; close(): void }) {
  useCalendarState(!!draftKey);
  const calendars = useScopedCalendars();
  const [request, set] = useState(DEFAULT_SLOTS);
  const [page, setPage] = useState(0);
  const [picked, select] = useState<number[]>([]);
  const result = useFreeTimes(true, request);
  const update = (patch: Partial<SlotRequest>) => {
    set({ ...request, ...patch });
    setPage(0);
    select([]);
  };
  const slots = result?.kind === "free" && !result.refreshing ? result.slots : [];
  const selection = slots.filter((s) => picked.includes(s.startMs));
  const at = Math.min(page, Math.max(0, Math.ceil(slots.length / pageSize) - 1));
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const choose = (slot: Stretch) => {
    if (draftKey) {
      select(picked.includes(slot.startMs) ? picked.filter((n) => n !== slot.startMs) : [...picked, slot.startMs]);
    } else {
      close();
      void newEvent(slot).then((ok) => { if (ok) calendar.goTo(slot.startMs, "day"); });
    }
  };
  const current = slots.slice(at * pageSize, (at + 1) * pageSize);
  const prepare = () => {
    const output = { kind: "slots", zone, slots: current.map(({ startMs, endMs }) => ({ startMs, endMs })) };
    saveBlob(new Blob([JSON.stringify(output)], { type: "application/json" }), "booking.terno.json");
  };
  const submit = () => {
    if (draftKey) {
      if (insertFreeTimes(draftKey, selection, zone)) close();
    } else {
      void navigator.clipboard.writeText(zone + "\n" + freeTimesText(current))
        .then(() => snack.success(t("calendar.findCopied")), () => snack.error(t("calendar.menu.copyFailed")));
    }
  };
  return <div className="flex flex-col gap-3" data-testid="time-options">
    <h2 className="font-medium">{t("calendar.findPersonal", { zone })}</h2>
    <div className="grid grid-cols-2 gap-2">
      <Choice label={t("calendar.findPeriod")} value={String(request.offset)} options={[0, 1, 7, 14].map((n, i) => ({ value: String(n), label: t((["calendar.today", "calendar.tomorrow", "calendar.nextWeek", "calendar.inTwoWeeks"] as const)[i]!) }))} onChange={(v) => update({ offset: Number(v) })} />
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
    <div className="flex flex-col gap-px border-t border-hairline pt-2" aria-live="polite">
      {!slots.length && <p className="text-muted-foreground">{t(!result || (result.kind === "free" && result.refreshing) ? "palette.freeTimes.reading" :
        result.kind === "free" ? "calendar.findEmpty" : result.kind === "incomplete" ? "palette.freeTimes.incomplete" : result.kind === "noCalendars" ? "palette.freeTimes.noCalendars" : "palette.freeTimes.failed")}</p>}
      {current.map((s) => <Button key={s.startMs} size="sm" variant="ghost" data-testid="time-option" aria-pressed={draftKey ? picked.includes(s.startMs) : undefined}
        className="justify-start tabular-nums aria-pressed:bg-muted" onClick={() => choose(s)}>{freeTimeText(s)}{draftKey && picked.includes(s.startMs) && <Check className="ml-auto" />}</Button>)}
    </div>
    {!!slots.length && <div className="flex items-center gap-1">
      <IconButton label={t("calendar.findPrev")} disabled={!at} onClick={() => setPage(at - 1)}><ChevronLeft /></IconButton>
      <IconButton label={t("calendar.findNext")} disabled={(at + 1) * pageSize >= slots.length} onClick={() => setPage(at + 1)}><ChevronRight /></IconButton>
      {!draftKey && <Button variant="ghost" size="sm" onClick={prepare}>{t("calendar.bookingFile")}</Button>}
      <Button className="ml-auto" size="sm" disabled={!!draftKey && !selection.length} onClick={submit}>{draftKey ? t("calendar.findInsert") + " · " + selection.length : t("calendar.findCopy")}</Button>
    </div>}
  </div>;
}
