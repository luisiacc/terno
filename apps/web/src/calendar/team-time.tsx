import { instantOfTime } from "@terno/client/calendar/draft";
import { isValidEmail, type CalendarTime, type CalendarEventView, type CalendarSchedules } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Checkbox } from "@terno/ui/components/checkbox";
import { Input } from "@terno/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@terno/ui/components/popover";
import { Users } from "@terno/ui/icons";
import { useState } from "react";
import { client } from "~/rpc/connection";
import type { DisplayCalendar } from "./calendar-groups";
import { Choice } from "./scheduling";
import { snack } from "~/lib/snack";

export function TeamTime({ event, google, renderStart }: {
  event: CalendarEventView; google: boolean;
  renderStart: (time: CalendarTime, change: (time: CalendarTime) => void, complete: boolean, setComplete: (value: boolean) => void, pending: boolean) => React.ReactNode;
}) {
  const [reschedule, setReschedule] = useState(false);
  const [start, setStart] = useState(event.start);
  const [complete, setComplete] = useState(true);
  const [open, show] = useState(false);
  const [text, setText] = useState("");
  const [room, setRoom] = useState("");
  const [conference, addVideo] = useState(false);
  const [pending, wait] = useState(false);
  const [results, display] = useState<CalendarSchedules>();
  const [accepted, sent] = useState(false);
  const guests = [...new Set(text.split(/[,;\s]+/).filter(Boolean).map((s) => s.toLowerCase()))];
  const resource = room.trim().toLowerCase();
  const targets = [...guests, ...(resource ? [resource] : [])];
  const addresses = [...new Set([...targets, ...event.attendees.map((a) => a.email.toLowerCase())])];
  const valid = (!reschedule || complete) && guests.length <= 19 && !guests.includes(resource) && targets.every((a) => isValidEmail(a));
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const original = instantOfTime(event.start, zone);
  const startMs = reschedule ? instantOfTime(start, zone) : original;
  const endMs = startMs + (instantOfTime(event.end, zone) - original);
  const moveTo = startMs !== original ? startMs : undefined;
  const revision = event.organizerRevision;
  const run = async (send: boolean) => {
    if (pending || !valid) return;
    wait(true);
    try {
      if (send && revision) {
        await client.call("calendar.organize", { id: event.id, revision, guests, moveTo, room: resource || undefined, conference });
        sent(true);
        show(false);
        snack.success(t("calendar.providerAccepted"));
      } else if (!send) {
        display(undefined);
        display(await client.call("calendar.schedules", { calendarId: event.calendarId, startMs, endMs, addresses }));
      }
    } catch (e) {
      snack.error(e instanceof Error ? e.message : t("calendar.scheduleUnavailable"));
    } finally { wait(false); }
  };
  const label = t("calendar.team");
  return <Popover open={open} onOpenChange={show}>
    <PopoverTrigger render={<Button size="sm" variant="ghost" className="-mx-2 self-start" disabled={accepted} />}>
      <Users />{label}
    </PopoverTrigger>
    <PopoverContent className="flex max-h-(--available-height) w-80 flex-col gap-2 overflow-auto p-3 text-sm" aria-label={label}
      onKeyDown={(e) => { if (e.key !== "Escape") e.stopPropagation(); }}>
      <span className="font-medium">{label}</span>
      <Input disabled={pending} value={text} aria-label={t("calendar.teamEmails")} placeholder={t("calendar.teamEmails")}
        onChange={(e) => { setText(e.target.value); display(undefined); }} />
      <Input disabled={pending} value={room} aria-label={t("calendar.room")} placeholder={t("calendar.room")}
        onChange={(e) => { setRoom(e.target.value); display(undefined); }} />
      {revision && !event.allDay && <label className="flex items-center gap-2">
        <Checkbox checked={reschedule} disabled={pending} onCheckedChange={(on) => {
          setReschedule(on); setComplete(true); display(undefined);
        }} />{t("calendar.moveTeam")}
      </label>}
      {reschedule && <>
        {renderStart(start, (time) => { setStart(time); display(undefined); }, complete, setComplete, pending)}
        <span className="text-xs text-muted-foreground">{start.kind === "zoned" ? start.zone : zone} · {t("calendar.moveDuration")}</span>
      </>}
      <p className="text-xs text-muted-foreground">{t("calendar.teamPrivacy", { provider: t(google ? "calendar.provider.google" : "calendar.provider.outlook") })}</p>
      <Button size="sm" variant="outline" disabled={pending || !valid || !addresses.length || addresses.length > 20 || !(startMs < endMs) || endMs - startMs > 7 * 86400000} onClick={() => void run(false)}>
        {t("calendar.checkSchedules")}
      </Button>
      {results && <div role="status">{results.map(({ email, busy }) => <p key={email} className="flex gap-2 text-xs">
        <span className="min-w-0 flex-1 truncate" title={email}>{email}</span>
        {t(!busy ? "calendar.teamUnknown" : busy.length ? "calendar.field.busy" : "calendar.field.free")}
      </p>)}</div>}
      {revision && <>
        {!event.meeting && !event.meetLink && !event.meetingUrl && <label className="flex items-center gap-2">
          <Checkbox checked={conference} disabled={pending} onCheckedChange={addVideo} />{t(google ? "calendar.createMeet" : "calendar.createTeams")}
        </label>}
        <p className="text-xs text-muted-foreground">{t("calendar.notifyTeam")}</p>
        <Button size="sm" disabled={!valid || pending || (!conference && !targets.length && moveTo === undefined)} onClick={() => void run(true)}>{t("calendar.sendTeam")}</Button>
      </>}
    </PopoverContent>
  </Popover>;
}

export function ProtectTime({ event, calendars }: { event: CalendarEventView; calendars: readonly DisplayCalendar[] }) {
  const [open, show] = useState(false);
  const [target, select] = useState("");
  const [decline, setDecline] = useState(false);
  const [pending, wait] = useState(false);
  const [sent, accept] = useState(false);
  const status = event.protection?.kind;
  const eligible = calendars.filter((c) => c.source === "google" && !c.simulated && c.primary && c.writable);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const startMs = instantOfTime(event.start, zone), endMs = instantOfTime(event.end, zone);
  if (!eligible.length || !status || status === "busy" || event.allDay || event.rrule || endMs <= Date.now()) return null;
  const destination = eligible.find((c) => String(c.id) === target);
  const label = t("calendar.protect");
  const create = async () => {
    if (!destination || pending || sent) return;
    wait(true);
    try {
      await client.call("calendar.protect", { id: event.id, calendarId: destination.id, status, startMs, endMs, decline });
      accept(true);
      show(false);
      snack.success(t("calendar.providerAccepted"));
    } catch (error) {
      snack.error(error instanceof Error ? error.message : t("calendar.scheduleUnavailable"));
    } finally { wait(false); }
  };
  return <Popover open={open} onOpenChange={show}>
    <PopoverTrigger render={<Button size="sm" variant="ghost" className="-mx-2 self-start" disabled={sent} />}>{label}</PopoverTrigger>
    <PopoverContent className="flex max-h-(--available-height) w-80 flex-col gap-3 overflow-auto p-3 text-sm" aria-label={label} data-own-keys>
      <span className="font-medium">{t(status === "focus" ? "calendar.field.focus" : "calendar.field.away")}</span>
      <Choice label={t("calendar.manage.account")} value={destination ? target : ""} disabled={pending}
        options={[{ value: "", label: t("calendar.manage.account") }, ...eligible.map((c) => ({ value: String(c.id), label: c.label }))]}
        onChange={(v) => { select(v); setDecline(false); }} />
      <p className="text-xs text-muted-foreground">{t("calendar.blockInfo")}</p>
      <label className="flex items-start gap-2">
        <Checkbox checked={decline} disabled={pending || !destination} onCheckedChange={setDecline} />{t("calendar.declineNew")}
      </label>
      <Button size="sm" disabled={pending || !destination} onClick={() => void create()}>{t(decline ? "calendar.blockDecline" : "calendar.blockNow")}</Button>
    </PopoverContent>
  </Popover>;
}
