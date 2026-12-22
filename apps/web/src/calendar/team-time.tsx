import { workTime } from "./working-hours";
import { useWorkingDays } from "./free-times";
import { DEFAULT_SLOTS, laterOpening } from "@terno/client/calendar/availability";
import { dayStart } from "@terno/client/calendar/view";
import { windowAccounts } from "~/lib/spaces";
import { eventWhen, timeText } from "@terno/client/calendar/format";
import { Badge } from "@terno/ui/components/badge";
import { CollapsiblePanel, CollapsibleTrigger } from "@terno/ui/components/collapsible";
import { Switch } from "@terno/ui/components/switch";
import { CalendarDisclosure } from "./disclosure";
import { afterMinutes, instantOfTime } from "@terno/client/calendar/draft";
import { isValidEmail, type CalendarTime, type CalendarEventView, type CalendarSchedules } from "@terno/core";
import { getLocale, t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Checkbox } from "@terno/ui/components/checkbox";
import { Input } from "@terno/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@terno/ui/components/popover";
import { Ban, ChevronDown, CircleCheck, Info, Users } from "@terno/ui/icons";
import { useLayoutEffect, useRef, useState } from "react";
import { client } from "~/rpc/connection";
import type { DisplayCalendar } from "./calendar-groups";
import { Choice } from "./scheduling";
import { useEventForm } from "./state";
import { snack } from "~/lib/snack";

export function TeamTime({ event, google, renderStart }: {
  event: CalendarEventView; google: boolean;
  renderStart: (time: CalendarTime, change: (time: CalendarTime) => void, complete: boolean, setComplete: (value: boolean) => void, pending: boolean) => React.ReactNode;
}) {
  const [start, setStart] = useState(event.start);
  const [complete, setComplete] = useState(true);
  const [open, show] = useState(false);
  const [text, setText] = useState("");
  const [room, setRoom] = useState("");
  const [conference, addVideo] = useState(false);
  const header = useRef<HTMLHeadingElement>(null);
  const [reviewKey, setReview] = useState<string>();
  const [editing, edit] = useState(false);
  const [moving, move] = useState(false);
  const [pending, wait] = useState(false);
  const [checked, saveCheck] = useState<{ key: string; rows: CalendarSchedules }>();
  const [accepted, sent] = useState(false);
  const session = useRef(0);
  const existing = new Set(event.attendees.map((a) => a.email.toLowerCase()));
  const guests = [...new Set(text.toLowerCase().split(/[,;\s]+/).filter((email) => email && !existing.has(email)))];
  const resource = room.trim().toLowerCase();
  const targets = [...guests, ...(resource ? [resource] : [])];
  const addresses = [...new Set([...existing, ...targets])];
  const duplicate = !!resource && (guests.includes(resource) || existing.has(resource));
  const valid = complete && !duplicate && targets.every((a) => isValidEmail(a));
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const original = instantOfTime(event.start, zone);
  const startMs = instantOfTime(start, zone);
  const endMs = startMs + (instantOfTime(event.end, zone) - original);
  const moveTo = startMs !== original ? startMs : undefined;
  const checkKey = (at: number) => JSON.stringify([event.calendarId, at, endMs - startMs, addresses]);
  const results = checked?.key === checkKey(startMs) && complete ? checked.rows : undefined;
  const display = (rows: CalendarSchedules | undefined, at = startMs) => saveCheck(rows && { key: checkKey(at), rows });
  const review = reviewKey === checkKey(startMs);
  useLayoutEffect(() => {
    if (review) header.current?.focus();
  }, [review]);
  const revision = event.organizerRevision;
  const provider = t(google ? "calendar.provider.google" : "calendar.provider.outlook");
  const changed = !!(conference || targets.length || moveTo !== undefined);
  const canCheck = valid && addresses.length > 0 && addresses.length <= 20 && startMs < endMs && endMs - startMs <= 7 * 86400000;
  const video = t(google ? "calendar.createMeet" : "calendar.createTeams");
  const close = (next: boolean) => {
    show(next);
    if (!next) {
      session.current++;
      display(undefined);
      setReview(undefined);
    }
  };
  const check = async () => {
    if (pending || !canCheck) return;
    const current = session.current;
    wait(true);
    display(undefined);
    try {
      const rows = await client.call("calendar.schedules", { calendarId: event.calendarId, startMs, endMs, addresses });
      if (current === session.current) {
        display(rows);
        edit(false);
        move(false);
      }
    } catch (e) {
      snack.error(e instanceof Error ? e.message : t("calendar.scheduleUnavailable"));
    } finally { wait(false); }
  };
  const notify = async () => {
    if (!review || !revision || !valid || guests.length > 19 || !changed || pending || accepted) return;
    wait(true);
    try {
      await client.call("calendar.organize", { id: event.id, revision, guests, moveTo, room: resource || undefined, conference });
      sent(true);
      close(false);
      snack.success(t("calendar.providerAccepted"));
    } catch (e) {
      snack.error(e instanceof Error ? e.message : t("calendar.scheduleUnavailable"));
    } finally { wait(false); }
  };
  const label = t("calendar.team");
  const interval = new Intl.DateTimeFormat(getLocale(), {
    weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
  });
  const schedules = new Map(results?.map((row) => [row.email.toLowerCase(), row.busy]));
  const known = addresses.filter((email) => schedules.get(email) != null);
  const busy = results?.some((r) => r.busy?.length);
  const roomBusy = !!schedules.get(resource)?.length;
  return <Popover open={open} onOpenChange={close}>
    <PopoverTrigger render={<Button size="sm" variant="ghost" className="-mx-2 self-start" disabled={accepted} />}>
      <Users />{label}
    </PopoverTrigger>
    <PopoverContent className="max-h-(--available-height) w-96 max-w-(--available-width) gap-3 overflow-y-auto p-4 text-sm"
      aria-label={label} data-testid="team-time" onKeyDown={(e) => { if (e.key !== "Escape") e.stopPropagation(); }}>
      <header className="flex items-center justify-between gap-2">
        <h2 ref={header} tabIndex={-1} className="font-semibold outline-none">{review ? t("calendar.teamReview") : label}</h2>
        <span className="text-xs text-muted-foreground">{provider}</span>
      </header>
      <div className="flex flex-col gap-2">
        {review && moveTo !== undefined && <s className="text-xs text-muted-foreground">{interval.formatRange(original, instantOfTime(event.end, zone))}</s>}
        <div className="flex items-center justify-between gap-2">
          <div>
            {moveTo !== undefined && <p className="text-xs text-muted-foreground">{t("calendar.teamProposed")}</p>}
            <span className="font-medium">{event.allDay ? eventWhen(event).date : interval.formatRange(startMs, endMs)}</span>
            <p className="text-xs text-muted-foreground">{event.allDay ? t("calendar.allDay") : zone.split("/").at(-1)?.replaceAll("_", " ")}</p>
          </div>
          {!review && revision && !event.allDay && <Button variant="ghost" size="sm" disabled={pending}
            title={t("calendar.moveTeam")} aria-expanded={moving} onClick={() => { move(!moving); setComplete(true); }}>
            {t("calendar.teamMove")}<ChevronDown className={moving ? "rotate-180" : ""} />
          </Button>}
        </div>
        {moving && !review && <>
          {renderStart(start, (time) => { setStart(time); display(undefined); }, complete, setComplete, pending)}
          <div className="flex items-center justify-between gap-1 text-xs text-muted-foreground">
            <span>{start.kind === "zoned" ? start.zone : zone} · {t("calendar.moveDuration")}</span>
            <Button size="xs" variant="ghost" disabled={pending} onClick={() => {
              move(false); setStart(event.start); setComplete(true); display(undefined);
            }}>{t("common.reset")}</Button>
          </div>
        </>}
      </div>
      <div className="flex flex-col gap-2 border-t border-hairline pt-3">
        <div aria-live="polite" className="flex flex-col gap-2 empty:hidden">
          {(editing && !review && !results ? [...existing] : addresses).map((email) => <div key={email} className="flex items-center gap-2">
            <span className="min-w-0 wrap-anywhere">{email}</span>
            {email === resource ? <Badge variant="neutral">{t("calendar.teamRoom")}</Badge>
              : !existing.has(email) && <Badge variant="neutral">{t("calendar.teamNew")}</Badge>}
            <span className="ml-auto" />
            {results ? <Availability busy={schedules.get(email) ?? null} />
              : review && <span className="text-xs text-muted-foreground">{t("calendar.teamPending")}</span>}
          </div>)}
        </div>
        {!review && <>
          <CalendarDisclosure open={editing} onOpenChange={edit}>
            <CollapsibleTrigger disabled={pending} className="rounded-md py-1 text-sm font-medium">
              {t(text || room ? "calendar.teamEdit" : "calendar.teamAdd")}
            </CollapsibleTrigger>
            <CollapsiblePanel>
              <div className="flex flex-col gap-2 py-1">
                <Input disabled={pending} value={text} aria-label={t("calendar.teamEmails")} placeholder={t("calendar.teamEmails")}
                  onChange={(e) => { setText(e.target.value); display(undefined); }} />
                <Input disabled={pending} value={room} aria-label={t("calendar.room")} placeholder={t("calendar.room")}
                  onChange={(e) => { setRoom(e.target.value); display(undefined); }} />
              </div>
            </CollapsiblePanel>
          </CalendarDisclosure>
          {revision && guests.length > 19 && <p role="alert" className="text-xs text-destructive">{t("calendar.teamAddLimit")}</p>}
          {duplicate && <p role="alert" className="text-xs text-destructive">{t("calendar.teamDuplicate")}</p>}
          {addresses.length > 20 && <p role="alert" className="text-xs text-destructive">{t("calendar.teamCheckLimit")}</p>}
          {!!addresses.length && <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">{t(results ? "calendar.teamChecked" : "calendar.teamPrivacy", { provider })}</p>
            <Button size="sm" variant={results ? "link" : "secondary"} loading={pending} disabled={!canCheck} onClick={() => void check()}>
              {t(results ? "calendar.teamAgain" : "calendar.checkSchedules")}
            </Button>
          </div>}
        </>}
        {busy && <div className="flex flex-col gap-1.5 rounded-lg bg-muted p-2.5">
          <p className="text-xs font-medium">{t(roomBusy ? "calendar.teamBusyRoom" : "calendar.teamBusyGuest")}</p>
          {!review && revision && !event.allDay && known.length > 0 && dayStart(startMs) === dayStart(Math.max(Date.now(), endMs)) &&
            <LaterTime calendarId={event.calendarId} startMs={startMs} endMs={endMs} known={known}
              apply={(at) => {
                setStart(afterMinutes(event.start, event.start, (at - original) / 60000, zone));
                setComplete(true);
                move(false);
                display(addresses.map((email) => ({ email, busy: known.includes(email) ? [] : null })), at);
              }} />}
        </div>}
      </div>
      {revision && <>
        {!event.meeting && !event.meetLink && !event.meetingUrl && (!review || conference) &&
          <label className="flex items-center justify-between gap-2 border-t border-hairline pt-3">
            {video}{!review && <Switch checked={conference} disabled={pending} onCheckedChange={addVideo} />}
          </label>}
        <footer className="flex flex-col gap-2 border-t border-hairline pt-3">
          {review ? <>
            <p className="text-xs text-muted-foreground">{t("calendar.notifyTeam", { provider })}
              {resource && " " + t("calendar.teamConfirm")}</p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => setReview(undefined)}>{t("menu.back")}</Button>
              <Button size="sm" loading={pending} onClick={() => void notify()}>{t("calendar.sendTeam")}</Button>
            </div>
          </> : <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">{t("calendar.teamUnsent")}</p>
            <Button size="sm" disabled={!valid || pending || guests.length > 19 || !changed} onClick={() => setReview(checkKey(startMs))}>{t("calendar.teamReview")}</Button>
          </div>}
        </footer>
      </>}
    </PopoverContent>
  </Popover>;
}

// Only a separate, explicit click checks a wider interval with the provider.
interface LaterProps {
  calendarId: number;
  startMs: number;
  endMs: number;
  known: string[];
  apply: (ms: number) => void;
}

function LaterTime(props: LaterProps) {
  const workDays = useWorkingDays();
  const hours = workDays?.[new Date(props.startMs).getDay()];
  if (hours && !hours.enabled) return <p className="text-xs text-muted-foreground">{t("calendar.teamDayOff")}</p>;
  return <LaterCheck key={JSON.stringify(hours)} {...props} workDays={workDays} until={workTime(hours?.end ?? DEFAULT_SLOTS.endHour * 60)} />;
}

function LaterCheck({ calendarId, startMs, endMs, known, apply, workDays, until }: LaterProps & {
  workDays: ReturnType<typeof useWorkingDays>; until: string;
}) {
  const [pending, wait] = useState(false);
  const [suggestion, suggest] = useState<number | null>();
  const find = async () => {
    if (pending) return;
    wait(true);
    try {
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const at = await laterOpening(client, { workDays, now: Date.now(), zone, scope: windowAccounts(), calendarId, addresses: known, startMs, endMs });
      if (at === undefined) return void snack.error(t("calendar.scheduleUnavailable"));
      suggest(at);
    } catch {
      snack.error(t("calendar.scheduleUnavailable"));
    } finally { wait(false); }
  };
  if (suggestion === null) return <p className="text-xs text-muted-foreground">{t("calendar.teamNoLater", { until })}</p>;
  return <div className="flex flex-wrap items-center justify-between gap-1.5">
    <p className="text-xs text-muted-foreground">{t("calendar.teamKnown", { until })}</p>
    {suggestion ? <Button variant="secondary" size="sm" onClick={() => apply(suggestion)}>
      {t("calendar.teamMoveTo", { time: timeText(suggestion) })}
    </Button> : <Button variant="link-secondary" size="sm" loading={pending} onClick={() => void find()}>
      {t(pending ? "palette.freeTimes.reading" : "calendar.teamLater")}
    </Button>}
  </div>;
}

function Availability({ busy }: Pick<CalendarSchedules[number], "busy">) {
  return <span className="flex shrink-0 items-center gap-1 text-xs font-medium [&_svg]:size-[1.15em]">
    {busy === null ? <><Info aria-hidden className="text-muted-foreground" />{t("calendar.teamUnknown")}</>
      : busy.length ? <><Ban aria-hidden className="text-destructive" />{t("calendar.field.busy")}</>
      : <><CircleCheck aria-hidden className="text-success-ink" />{t("calendar.field.free")}</>}
  </span>;
}

export function ProtectTime({ event, calendars }: { event: CalendarEventView; calendars: readonly DisplayCalendar[] }) {
  const [open, show] = useState(false);
  const [target, select] = useState("");
  const [decline, setDecline] = useState(false);
  const status = event.protection?.kind;
  // kept with the card, not here: its line can close and open again (plan 531)
  const of = JSON.stringify([event.id, event.start, event.end, status]);
  const block = useEventForm((s) => s.block?.of === of ? s.block : undefined);
  const sent = !!block?.sent, pending = !!block && !sent;
  const eligible = calendars.filter((c) => c.source === "google" && !c.simulated && c.primary && c.writable);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const startMs = instantOfTime(event.start, zone), endMs = instantOfTime(event.end, zone);
  if (!eligible.length || !status || status === "busy" || event.allDay || event.rrule || endMs <= Date.now()) return null;
  const destination = eligible.find((c) => String(c.id) === target);
  const label = t("calendar.protect");
  const create = async () => {
    if (!destination || pending || sent) return;
    const asked = { of, sent: false };
    const now = (next?: typeof asked) => { if (useEventForm.getState().block === asked) useEventForm.setState({ block: next }); };
    useEventForm.setState({ block: asked });
    try {
      await client.call("calendar.protect", { id: event.id, calendarId: destination.id, status, startMs, endMs, decline });
      now({ of, sent: true });
      show(false);
      snack.success(t("calendar.providerAccepted"));
    } catch (error) {
      now();
      snack.error(error instanceof Error ? error.message : t("calendar.scheduleUnavailable"));
    }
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
