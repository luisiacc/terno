// Plan 475: the inspector, an event's details beside the grid (as the reader sits beside the list), never a modal. A change
// is saved as it's made (a text field when it's left or Enter is pressed); a new event once it has a title. A repeating
// event asks, here, which occurrences a change reaches. Times are edited as written: on the event's own zone's clock,
// which is named when it isn't this device's.

import { client } from "~/rpc/connection";
import { snack } from "~/lib/snack";
import { addDays, dayDate } from "@terno/client/calendar/view";
import { formatAddressList, isValidEmail, parseAddressList, type CalendarEventDraft, type CalendarEventView, type CalendarGuest, type CalendarRepeat, type CalendarTime } from "@terno/core";
import { getLocale, t } from "@terno/i18n";
import { Button, GHOST_DANGER_PRESS } from "@terno/ui/components/button";
import { Calendar, CALENDAR_LOCALES } from "@terno/ui/components/calendar";
import { CategoryDot } from "@terno/ui/components/category-dot";
import { CloseButton } from "@terno/ui/components/close-button";
import { Input } from "@terno/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@terno/ui/components/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@terno/ui/components/select";
import { Switch } from "@terno/ui/components/switch";
import { Textarea } from "@terno/ui/components/textarea";
import { Time, TimeField } from "@terno/ui/components/time-field";
import { cn } from "@terno/ui/lib/utils";
import { CalendarDays, Mail, Trash2 } from "@terno/ui/icons";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { RecipientInput } from "~/components/recipient-input";
import { dayText } from "~/components/when-fields";
import { useApp } from "~/state/app";
import { calendarColor } from "./format";
import { answerScope, answerTell, cancelScope, deleteEditing, leaveEditing, saveEditing, sendInvites, useEditing, useScopedCalendars, watchInvites } from "./state";
import { openThreadFromCalendar } from "./from-mail";

const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const ALERTS = [-1, 0, 5, 10, 15, 30, 60, 1440] as const;

/** A time's day (`YYYY-MM-DD`) and minutes into it (null for a date). */
function partsOf(time: CalendarTime): { date: string; minutes: number | null } {
  if (time.kind === "date") return { date: time.date, minutes: null };
  const [date, clock] = time.local.split("T") as [string, string];
  const [h, m] = clock.split(":").map(Number) as [number, number];
  return { date, minutes: h * 60 + m };
}
const pad = (n: number) => String(n).padStart(2, "0");
const withParts = (time: CalendarTime, date: string, minutes: number | null): CalendarTime => {
  if (time.kind === "date" || minutes === null) return { kind: "date", date };
  const local = `${date}T${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  return time.kind === "zoned" ? { kind: "zoned", local, zone: time.zone } : { kind: "floating", local };
};
/** a wall time as a number to compare and shift (its zone's clock read as local; only differences are used) */
const wallMs = (time: CalendarTime) => {
  const { date, minutes } = partsOf(time);
  const [y, mo, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(y, mo - 1, d, 0, minutes ?? 0).getTime();
};
const timeAtWall = (like: CalendarTime, ms: number): CalendarTime => {
  const d = new Date(ms);
  return withParts(like, dayDate(ms), like.kind === "date" ? null : d.getHours() * 60 + d.getMinutes());
};
const dayOf = (date: string) => {
  const [y, mo, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(y, mo - 1, d);
};

export function Inspector() {
  const editing = useEditing((s) => s.editing);
  const scopeAsk = useEditing((s) => s.scopeAsk);
  const calendars = useScopedCalendars();
  const accounts = useApp((s) => s.accounts);
  const titleRef = useRef<HTMLInputElement>(null);
  const headingId = useId();
  useEffect(() => {
    if (editing?.fresh) titleRef.current?.focus();
  }, [editing?.fresh, editing?.draft.start]);
  if (!editing) return null;
  const { draft, event } = editing;
  const writable = event ? event.writable : true;
  const set = (patch: Partial<CalendarEventDraft>, commit = true) => {
    useEditing.setState((s) => (s.editing ? { editing: { ...s.editing, draft: { ...s.editing.draft, ...patch } } } : s));
    if (commit) void saveEditing();
  };
  const start = partsOf(draft.start), end = partsOf(draft.end);
  // a start moved keeps the length; an end before the start isn't saved (it says so)
  const setStart = (next: CalendarTime) => set({ start: next, end: timeAtWall(draft.end, wallMs(draft.end) + (wallMs(next) - wallMs(draft.start))) });
  const invalid = wallMs(draft.end) < wallMs(draft.start) || (draft.allDay && wallMs(draft.end) <= wallMs(draft.start));
  const setEnd = (next: CalendarTime) => {
    const bad = wallMs(next) < wallMs(draft.start);
    set({ end: next }, !bad);
  };
  const toggleAllDay = (on: boolean) => {
    if (on) {
      const last = end.minutes === 0 && end.date > start.date ? dayDate(addDays(dayOf(end.date).getTime(), -1)) : end.date;
      set({ allDay: true, start: { kind: "date", date: start.date }, end: { kind: "date", date: dayDate(addDays(dayOf(last < start.date ? start.date : last).getTime(), 1)) } });
    } else {
      const zone = deviceZone();
      set({ allDay: false, start: { kind: "zoned", local: `${start.date}T09:00`, zone }, end: { kind: "zoned", local: `${start.date}T10:00`, zone } });
    }
  };
  const zone = draft.start.kind === "zoned" && draft.start.zone !== deviceZone() ? draft.start.zone : null;
  const repeatValue = draft.repeat ? draft.repeat.freq : event?.rrule && draft.repeat === undefined ? "custom" : "never";
  const writableCalendars = calendars.filter((c) => c.writable);
  const alert = draft.alerts?.[0] ?? -1;
  // stage 6: guests on an event of the user's own in a plain IMAP account's calendar (a new one: by its calendar's account)
  const imapCalendar = (id: number) => {
    const cal = calendars.find((c) => c.id === id);
    return cal?.source === "local" && accounts.some((a) => a.id === cal.accountId && a.kind === "imap");
  };
  const guestsShown = writable && (event ? event.canInvite : imapCalendar(draft.calendarId));
  // stages 2–3: an event in a provider's calendar names where else it lives
  const home = calendars.find((c) => c.id === (event?.calendarId ?? draft.calendarId));
  const provider = home?.source === "google" ? t("calendar.provider.google") : home?.source === "graph" ? t("calendar.provider.outlook") : null;
  const sender = calendars.find((c) => c.id === draft.calendarId)?.accountId ?? null;

  return (
    <aside aria-labelledby={headingId} className="pane-card relative flex min-h-0 flex-col" data-testid="calendar-inspector"
      data-own-keys
      onKeyDown={(e) => {
        // a text field keeps Esc from the keys' table (it types there): here it leaves, saved. A menu portaled out of the
        // inspector (a picker, a select) handles its own Esc, so only what's inside the aside counts
        if (e.key !== "Escape" || e.defaultPrevented || !e.currentTarget.contains(e.target as Node) || !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) return;
        e.preventDefault();
        void leaveEditing();
      }}
    >
      <div className="flex h-(--pane-bar) shrink-0 items-center justify-between gap-2 border-b border-hairline px-4">
        <h2 id={headingId} className="truncate text-sm font-medium">{event ? t("calendar.inspector.title") : t("calendar.inspector.new")}</h2>
        <CloseButton label={t("common.close")} onClick={() => void leaveEditing()} data-testid="calendar-inspector-close" />
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
        {scopeAsk?.action === "tell" && (
          <div role="group" aria-label={t("calendar.invites.tellQuestion")} className="flex flex-col gap-2 rounded-md bg-muted px-3 py-2.5 text-sm" data-testid="calendar-tell">
            <span>{t("calendar.invites.tellQuestion")}</span>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" data-testid="calendar-tell-yes" onClick={() => void answerTell(true)}>{t("calendar.invites.tellYes")}</Button>
              <Button size="sm" variant="outline" data-testid="calendar-tell-no" onClick={() => void answerTell(false)}>{t("calendar.invites.tellNo")}</Button>
              <Button size="sm" variant="ghost" onClick={cancelScope}>{t("common.cancel")}</Button>
            </div>
          </div>
        )}
        {event?.conflict && provider && (
          <div role="group" aria-label={t("calendar.conflict.text", { provider })} className="flex flex-col gap-2 rounded-md bg-muted px-3 py-2.5 text-sm" data-testid="calendar-conflict">
            <span>{t("calendar.conflict.text", { provider })}</span>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" data-testid="calendar-conflict-mine" onClick={() => void resolveConflict(event.id, "mine")}>{t("calendar.conflict.mine")}</Button>
              <Button size="sm" variant="outline" data-testid="calendar-conflict-theirs" onClick={() => void resolveConflict(event.id, "theirs")}>{t("calendar.conflict.theirs", { provider })}</Button>
            </div>
          </div>
        )}
        {event && !writable && home?.writable && provider && <p className="text-xs text-muted-foreground" data-testid="calendar-provider-readonly">{t(event.meeting ? "calendar.providerMeeting" : "calendar.providerReadonly", { provider })}</p>}
        {scopeAsk && scopeAsk.action !== "tell" && (
          <div role="group" aria-label={t("calendar.scope.question")} className="flex flex-col gap-2 rounded-md bg-muted px-3 py-2.5 text-sm" data-testid="calendar-scope">
            <span>{t("calendar.scope.question")}</span>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" data-testid="calendar-scope-this" onClick={() => void answerScope("this")}>{t(scopeAsk.action === "delete" ? "calendar.scope.deleteThis" : "calendar.scope.this")}</Button>
              <Button size="sm" variant="outline" data-testid="calendar-scope-all" onClick={() => void answerScope("all")}>{t(scopeAsk.action === "delete" ? "calendar.scope.deleteAll" : "calendar.scope.all")}</Button>
              <Button size="sm" variant="ghost" onClick={cancelScope}>{t("common.cancel")}</Button>
            </div>
          </div>
        )}
        <Input
          ref={titleRef}
          aria-label={t("calendar.field.title")}
          placeholder={t("calendar.field.titlePlaceholder")}
          data-testid="calendar-title"
          disabled={!writable}
          value={draft.title}
          onChange={(e) => set({ title: e.target.value }, false)}
          onBlur={() => void saveEditing()}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void saveEditing();
            }
          }}
          className="h-9 text-base font-medium"
        />
        <Field label={t("calendar.field.allDay")}>
          {(id) => <Switch id={id} checked={draft.allDay} disabled={!writable} onCheckedChange={toggleAllDay} data-testid="calendar-all-day" />}
        </Field>
        <Field label={t("calendar.field.starts")} block>
          {() => <When time={draft.start} disabled={!writable} label={t("calendar.field.starts")} testId="calendar-start" onChange={setStart} />}
        </Field>
        <Field label={t("calendar.field.ends")} block>
          {() => <When time={draft.allDay ? { kind: "date", date: dayDate(addDays(dayOf(end.date).getTime(), -1)) } : draft.end} disabled={!writable} label={t("calendar.field.ends")} testId="calendar-end" invalid={invalid} onChange={(next) => setEnd(next.kind === "date" ? { kind: "date", date: dayDate(addDays(dayOf(next.date).getTime(), 1)) } : next)} />}
        </Field>
        {invalid && <p role="alert" className="-mt-2 text-xs text-destructive">{t("calendar.field.endBeforeStart")}</p>}
        {zone && <p className="-mt-2 text-xs text-muted-foreground">{t("calendar.field.zone", { zone })}</p>}
        <Field label={t("calendar.field.repeat")}>
          {(id) => (
            <Select value={repeatValue} disabled={!writable || (editing.recurring && editing.occurrenceKey !== null && draft.repeat === undefined && repeatValue === "custom")} onValueChange={(v) => set({ repeat: v === "never" ? null : v === "custom" ? undefined : ({ freq: v, interval: 1 } as CalendarRepeat) })} items={repeatChoices(repeatValue === "custom")}>
              <SelectTrigger id={id} size="sm" className="w-40" data-testid="calendar-repeat"><SelectValue /></SelectTrigger>
              <SelectContent>
                {repeatChoices(repeatValue === "custom").map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
        </Field>
        <Field label={t("calendar.field.calendar")}>
          {(id) => (
            <Select value={draft.calendarId} disabled={!writable || writableCalendars.length < 2} onValueChange={(v) => set({ calendarId: Number(v), ...(!event && !imapCalendar(Number(v)) && { guests: undefined }) })} items={writableCalendars.map((c) => ({ value: c.id, label: c.name }))}>
              <SelectTrigger id={id} size="sm" className="w-40" data-testid="calendar-calendar"><SelectValue /></SelectTrigger>
              <SelectContent>
                {writableCalendars.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    <span className="flex min-w-0 items-center gap-2"><CategoryDot color={calendarColor(c, accounts)} /><span className="truncate">{c.name}</span></span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        <Field label={t("calendar.field.alert")}>
          {(id) => (
            <Select value={alert} disabled={!writable} onValueChange={(v) => set({ alerts: Number(v) < 0 ? [] : [Number(v)] })} items={alertChoices()}>
              <SelectTrigger id={id} size="sm" className="w-40" data-testid="calendar-alert"><SelectValue /></SelectTrigger>
              <SelectContent>
                {alertChoices().map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
        </Field>
        <Input aria-label={t("calendar.field.location")} placeholder={t("calendar.field.location")} disabled={!writable} value={draft.location ?? ""} onChange={(e) => set({ location: e.target.value }, false)} onBlur={() => void saveEditing()} data-testid="calendar-location" />
        {guestsShown && sender !== null && <Guests key={editing.session} draft={draft} event={event} accountId={sender} onChange={(guests) => set({ guests }, false)} />}
        <Textarea aria-label={t("calendar.field.notes")} placeholder={t("calendar.field.notes")} disabled={!writable} value={draft.notes ?? ""} onChange={(e) => set({ notes: e.target.value }, false)} onBlur={() => void saveEditing()} rows={4} data-testid="calendar-notes" />
        {event?.sourceThreadId != null && (
          <button type="button" className="flex items-center gap-2 self-start rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring" onClick={() => openThreadFromCalendar(event.sourceThreadId!)} data-testid="calendar-source">
            <Mail aria-hidden className="size-[1.15em]" />
            {t("calendar.field.fromEmail")}
          </button>
        )}
      </div>
      {event && writable && (
        <div className="flex shrink-0 justify-end border-t border-hairline px-4 py-2.5">
          <Button size="sm" variant="ghost" className={GHOST_DANGER_PRESS} onClick={() => void deleteEditing()} data-testid="calendar-delete">
            <Trash2 aria-hidden />
            {t("calendar.delete")}
          </Button>
        </div>
      )}
    </aside>
  );
}

/** a guest list as the backend keeps it: addresses in lower case, a name or none */
const guestsOf = (text: string): CalendarGuest[] =>
  parseAddressList(text)
    .filter((a) => isValidEmail(a.email))
    .map((a) => ({ email: a.email.trim().toLowerCase(), name: a.name.trim() || null }));

/**
 * Stage 6: an event's guests (the composer's recipient field), each one's answer once they were told, and whether they
 * have been: saving tells nobody, Send invitations (or Send update, after a change they'd see) does.
 */
function Guests({ draft, event, accountId, onChange }: { draft: CalendarEventDraft; event: CalendarEventView | null; accountId: number; onChange: (guests: CalendarGuest[]) => void }) {
  const id = useId();
  const [text, setText] = useState(() => formatAddressList((draft.guests ?? []).map((g) => ({ name: g.name ?? "", email: g.email }))));
  // the guests as saved come back (in lower case, the organizer left out): the field shows them, unless it says the same
  const kept = JSON.stringify(draft.guests ?? []);
  useEffect(() => {
    setText((was) => (JSON.stringify(guestsOf(was)) === kept ? was : formatAddressList((JSON.parse(kept) as CalendarGuest[]).map((g) => ({ name: g.name ?? "", email: g.email })))));
  }, [kept]);
  const state = event?.invites?.state ?? null;
  const told = state !== null && state !== "unsent";
  // a send in the outbox: shown as it goes or fails, no polling (the outbox says when)
  const ops = event?.invites?.ops.join(" ") ?? "";
  useEffect(() => watchInvites(ops ? ops.split(" ") : []), [ops]);
  return (
    <div className="flex flex-col gap-2" data-testid="calendar-guests">
      <div
        // the filled field its neighbours are (Input's look), the chips and the caret inside it
        className="flex min-w-0 items-start gap-2 rounded-lg border border-transparent bg-field px-2.5 shadow-(--depth-field) transition-colors hover:border-input focus-within:border-ring focus-within:ring-2 focus-within:ring-ring"
        // the guests are saved when the field is left (each chip isn't a save of its own)
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) void saveEditing();
        }}
      >
        <label htmlFor={id} className="flex h-9 shrink-0 items-center text-sm text-muted-foreground">{t("calendar.field.guests")}</label>
        <RecipientInput
          id={id}
          testId="calendar-guests-input"
          label={t("calendar.field.guests")}
          value={text}
          onChange={(v) => {
            setText(v);
            onChange(guestsOf(v));
          }}
          accountId={accountId}
          others={[]}
          placeholder={t("calendar.field.guestsPlaceholder")}
          className="h-7 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-placeholder"
        />
      </div>
      {told && event && event.attendees.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm" aria-label={t("calendar.invites.answers")} data-testid="calendar-guest-answers">
          {event.attendees.map((g) => (
            <li key={g.email} className="flex min-w-0 items-baseline justify-between gap-3">
              <span className="truncate">{g.name || g.email}</span>
              <span className="shrink-0 text-muted-foreground">{t(`calendar.invites.answer.${g.answer === "unknown" ? "needsAction" : g.answer}`)}</span>
            </li>
          ))}
        </ul>
      )}
      {state && event?.invites && (
        <div className="flex min-h-8 items-center justify-between gap-3 text-sm" data-testid="calendar-invites" data-state={state}>
          <span className="min-w-0 text-muted-foreground" role={state === "failed" || state === "uncertain" || state === "partial" ? "alert" : undefined}>{state === "sent" ? t("calendar.invites.state.sent", { from: event.invites.from ?? "" }) : t(`calendar.invites.state.${state}`)}</span>
          {(state === "unsent" || state === "changed" || event.invites.again) && (
            <Button size="sm" variant="outline" className="shrink-0" data-testid="calendar-send-invites" onClick={() => void sendInvites()}>
              {t(state === "changed" ? "calendar.invites.sendUpdate" : state === "unsent" ? "calendar.invites.send" : "calendar.invites.sendAgain")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function repeatChoices(custom: boolean) {
  const list = [
    { value: "never", label: t("calendar.repeat.never") },
    { value: "daily", label: t("calendar.repeat.daily") },
    { value: "weekly", label: t("calendar.repeat.weekly") },
    { value: "monthly", label: t("calendar.repeat.monthly") },
    { value: "yearly", label: t("calendar.repeat.yearly") },
  ];
  return custom ? [...list, { value: "custom", label: t("calendar.repeat.custom") }] : list;
}

function alertChoices() {
  return ALERTS.map((m) => ({ value: m, label: m < 0 ? t("calendar.alert.none") : m === 0 ? t("calendar.alert.atTime") : m < 60 ? t("calendar.alert.minutes", { count: m }) : m < 1440 ? t("calendar.alert.hours", { count: m / 60 }) : t("calendar.alert.days", { count: m / 1440 }) }));
}

function Field({ label, block, children }: { label: string; block?: boolean; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className={cn("flex gap-3 text-sm", block ? "flex-col gap-1.5" : "items-center justify-between")}>
      <label htmlFor={id} className="text-muted-foreground">{label}</label>
      {children(id)}
    </div>
  );
}

/** A day (BoardUI's date picker) and, for a timed event, a time of day (its Time Field). */
function When({ time, label, testId, disabled, invalid, onChange }: { time: CalendarTime; label: string; testId: string; disabled: boolean; invalid?: boolean; onChange: (next: CalendarTime) => void }) {
  const [open, setOpen] = useState(false);
  const { date, minutes } = partsOf(time);
  const [typed, setTyped] = useState<number | null>(minutes);
  useEffect(() => setTyped(minutes), [minutes]);
  const day = dayOf(date);
  return (
    <div className="flex gap-1.5">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          disabled={disabled}
          render={
            <Button type="button" variant="outline" data-testid={`${testId}-date`} aria-label={`${label}: ${dayText(day)}`} aria-invalid={invalid || undefined} className="h-8 min-w-0 flex-1 justify-start gap-2 rounded-md px-2 text-sm font-normal text-foreground [&_svg]:text-muted-foreground">
              <CalendarDays className="size-[1.15em]" aria-hidden />
              <span className="truncate">{dayText(day)}</span>
            </Button>
          }
        />
        <PopoverContent side="bottom" align="start" sideOffset={6} className="w-auto rounded-[calc(var(--radius-md)+var(--spacing)*2.5)] p-2.5">
          <Calendar
            mode="single"
            required
            selected={day}
            defaultMonth={day}
            locale={CALENDAR_LOCALES[getLocale() as keyof typeof CALENDAR_LOCALES] ?? CALENDAR_LOCALES.en}
            onSelect={(d) => {
              setOpen(false);
              onChange(withParts(time, dayDate(d.getTime()), minutes));
            }}
          />
        </PopoverContent>
      </Popover>
      {minutes !== null && (
        <div
          // the time is saved when it's left whole (each segment typed isn't a save of its own)
          onBlur={(e) => {
            if (e.currentTarget.contains(e.relatedTarget as Node | null) || typed === null || typed === minutes) return;
            onChange(withParts(time, date, typed));
          }}
        >
          <TimeField
            data-testid={`${testId}-time`}
            aria-label={label}
            locale={getLocale() === "en" ? "en-US" : getLocale()}
            hourCycle={getLocale() === "en" ? 12 : 24}
            isDisabled={disabled}
            isInvalid={invalid}
            value={typed === null ? null : new Time(Math.floor(typed / 60), typed % 60)}
            onChange={(v) => setTyped(v ? v.hour * 60 + v.minute : null)}
            className="w-30 shrink-0"
          />
        </div>
      )}
    </div>
  );
}


/** Stages 2–3: an edit that met a change made in the provider's calendar: the user's sent over it, or theirs kept. */
async function resolveConflict(id: number, keep: "mine" | "theirs"): Promise<void> {
  try {
    await client.call("calendar.resolve", { id, keep });
  } catch (e) {
    snack.error(e instanceof Error ? e.message : String(e));
  }
}
