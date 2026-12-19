import { instantOfTime } from "@terno/client/calendar/draft";
import { isValidEmail, type CalendarEventView, type CalendarSchedules } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Checkbox } from "@terno/ui/components/checkbox";
import { Input } from "@terno/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@terno/ui/components/popover";
import { Users } from "@terno/ui/icons";
import { useState } from "react";
import { client } from "~/rpc/connection";
import { snack } from "~/lib/snack";

export function TeamTime({ event, google }: { event: CalendarEventView; google: boolean }) {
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
  const valid = guests.length <= 19 && !guests.includes(resource) && targets.every((a) => isValidEmail(a));
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const startMs = instantOfTime(event.start, zone), endMs = instantOfTime(event.end, zone);
  const revision = event.organizerRevision;
  const run = async (send: boolean) => {
    if (pending || !valid) return;
    wait(true);
    try {
      if (send && revision) {
        await client.call("calendar.organize", { id: event.id, revision, guests, room: resource || undefined, conference });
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
        <Button size="sm" disabled={!valid || pending || (!conference && !targets.length)} onClick={() => void run(true)}>{t("calendar.sendTeam")}</Button>
      </>}
    </PopoverContent>
  </Popover>;
}
