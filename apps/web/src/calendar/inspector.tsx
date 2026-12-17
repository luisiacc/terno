// Plans 475, 483. Read an occurrence first. Edit the same session in place with the existing autosave and scope rules.
import { draftOf, strandedIn, unsavedIn } from "@terno/client/calendar/editing";
import { allDayToggled, dayOf, endAfterDay, endBeforeStart, lastDayOf, movedStart, partsOf, withDate, withParts } from "@terno/client/calendar/draft";
import { Checkbox } from "@terno/ui/components/checkbox";
import { EventDetails, Meeting } from "./event-details";
import { EventPopover, useEventExpansion, type EventOrigin } from "./event-popover";
import { Choice, Reminders, Repeat, TimeZones, repeatSummary, reminderSummary } from "./scheduling";
import { dayDate } from "@terno/client/calendar/view";
import { formatAddressList, isValidEmail, parseAddressList, type CalendarEventDraft, type CalendarEventView, type CalendarGuest, type CalendarTime } from "@terno/core";
import { getLocale, t } from "@terno/i18n";
import { Button, GHOST_DANGER_PRESS } from "@terno/ui/components/button";
import { EventDatePicker } from "./event-date-picker";
import { CategoryDot } from "@terno/ui/components/category-dot";
import { CalendarDisclosure } from "./disclosure";
import { CollapsiblePanel, CollapsibleTrigger } from "@terno/ui/components/collapsible";
import { IconButton } from "@terno/ui/components/icon-button";
import { CloseButton } from "@terno/ui/components/close-button";
import { Input } from "@terno/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@terno/ui/components/popover";
import { useEventDestinations } from "./use-event-destinations";
import { CalendarOptions } from "~/calendar/calendar-options";
import { Select, SelectTrigger, SelectValue } from "@terno/ui/components/select";
import { Switch } from "@terno/ui/components/switch";
import { Textarea } from "@terno/ui/components/textarea";
import { Time, TimeField } from "@terno/ui/components/time-field";
import { cn } from "@terno/ui/lib/utils";
import { CalendarDays, Mail, Pencil, Trash2 } from "@terno/ui/icons";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { RecipientInput } from "~/components/recipient-input";
import { dayText } from "~/components/when-fields";
import { useApp } from "~/state/app";
import { calendarColor } from "@terno/client/calendar/format";
import { answerScope, answerTell, cancelScope, deleteEditing, discardTyped, edit, leaveEditing, resolveConflict, saveEditing, sendInvites, useEditing, useEventForm, useScopedCalendars, watchInvites } from "./state";
import { openThreadFromCalendar } from "./from-mail";

const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function Inspector({ restored, origin }: { restored?: number; origin: RefObject<EventOrigin | null> }) {
  const editing = useEditing((s) => s.editing);
  const scopeAsk = useEditing((s) => s.scopeAsk);
  const calendars = useScopedCalendars();
  const accounts = useApp((s) => s.accounts);
  const { destinations, items, guestCalendars } = useEventDestinations(calendars, accounts, editing?.draft);
  const expansion = useEventExpansion();
  const titleRef = useRef<HTMLInputElement>(null);
  const askRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const scopeAtPress = useRef<typeof scopeAsk>(null);
  const headingId = useId();
  const editRef = useRef<HTMLButtonElement>(null);
  const editingForm = useEventForm((s) => s.open);
  // The form survives a trip through Mail. The gesture that opened it does not.
  const [gesture, setGesture] = useState<{ session: number; byKey: boolean }>();
  const [startComplete, setStartComplete] = useState(true);
  const [endComplete, setEndComplete] = useState(true);
  const [invalidGuest, setInvalidGuest] = useState<string | null>(null);
  const form = editing && (editing.fresh || !editing.event || editingForm || (!editing.drop && unsavedIn(editing)));
  const ops = editing?.event?.invites?.ops.join(" ") ?? "";
  useEffect(() => watchInvites(ops ? ops.split(" ") : []), [ops]);
  useEffect(() => {
    setStartComplete(true);
    setEndComplete(true);
    setInvalidGuest(null);
    if (form) titleRef.current?.focus({ preventScroll: true });
    else if (editing?.keyboard) (editRef.current ?? closeRef.current)?.focus({ preventScroll: true });
  }, [editing?.session, form]);
  // a question asked here (which occurrences, tell the guests) takes the focus to its first answer
  useEffect(() => {
    if (scopeAsk) askRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [scopeAsk]);
  if (!editing) return null;
  const { draft, event } = editing;
  const writable = event ? event.writable : true;
  const set = (patch: Partial<CalendarEventDraft>, commit = true) => {
    edit(patch);
    if (commit) void saveEditing();
  };
  // a start moved keeps the length; an end before the start isn't saved (it says so)
  const setStart = (next: CalendarTime) => set(movedStart(draft, next));
  const invalid = endBeforeStart(draft);
  const setEnd = (next: CalendarTime) => {
    const bad = endBeforeStart({ ...draft, end: next });
    set({ end: next }, !bad);
  };
  const toggleAllDay = (on: boolean) => set(allDayToggled(draft, on, deviceZone()));
  const guestChange = scopeAsk?.action === "save" && event && JSON.stringify(draft.guests) !== JSON.stringify(draftOf(event).guests);
  const seriesOnly = guestChange || (scopeAsk?.action === "save" && draft.repeat !== undefined && JSON.stringify(draft.repeat) !== JSON.stringify(event?.repeat));
  // stage 6: guests on an event of the user's own in a plain IMAP account's calendar (a new one: by its calendar's account)
  const guestsShown = writable && (event ? event.canInvite : guestCalendars.has(draft.calendarId));
  // stages 2–3: an event in a provider's calendar names where else it lives
  const home = calendars.find((c) => c.id === draft.calendarId);
  const google = home?.source === "google";
  const graph = home?.source === "graph";
  const provider = home?.source === "google" ? t("calendar.provider.google") : home?.source === "graph" ? t("calendar.provider.outlook") : null;
  const sender = home?.accountId ?? null;
  // stage 6: Send invitations (or Send update) while there's something its guests haven't been sent
  const inviteState = event?.invites?.state ?? null;
  const sendable = guestsShown && sender !== null && !!event?.invites && (inviteState === "unsent" || inviteState === "changed" || event.invites.again);

  const guestError = guestsShown && sender !== null && invalidGuest;
  const incomplete = !draft.allDay && (!startComplete || !endComplete);
  const showForm = (open: boolean, byKey: boolean) => {
    setGesture({ session: editing.session, byKey });
    useEventForm.setState({ open });
  };
  const done = async (byKey: boolean) => {
    if (incomplete || guestError) {
      const field = incomplete ? (startComplete ? "calendar-end-time" : "calendar-start-time") : "calendar-guests-input";
      const control = document.querySelector<HTMLElement>(`[data-testid="${field}"]`);
      (control?.querySelector<HTMLElement>("[data-placeholder], input") ?? control)?.focus();
      return;
    }
    if (!(await saveEditing())) return;
    const current = useEditing.getState();
    if (current.editing?.session !== editing.session || current.scopeAsk || unsavedIn(current.editing)) return;
    showForm(false, byKey);
    requestAnimationFrame(() => editRef.current?.focus({ preventScroll: true }));
  };
  const still = editing.byKey !== false || editing.session === restored;
  const fieldGrid = cn("grid items-center gap-x-3 gap-y-1.5", getLocale() === "es" ? "grid-cols-[6.25rem_minmax(0,1fr)]" : "grid-cols-[5rem_minmax(0,1fr)]");
  return (
    <EventPopover editing={editing} expansion={expansion} origin={origin} still={still} labelledBy={headingId} initialFocus={() => titleRef.current ?? editRef.current ?? closeRef.current}>
      <div className="flex shrink-0 items-center gap-2 px-4 pt-3 pb-1">
        {form ? <h2 id={headingId} className="truncate text-sm font-medium">{event ? t("calendar.inspector.title") : t("calendar.inspector.new")}</h2> :
          <span className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
            <CategoryDot color={calendarColor(home, accounts)} /><span className="truncate" title={home?.label}>{home?.label}</span>
          </span>}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {!event && draft.title.trim() && <span id={`${headingId}-save`} className="text-xs text-muted-foreground">{t("calendar.inspector.autosave")}</span>}
          {!form && writable && <Button ref={editRef} variant="ghost" size="sm" disabled={!!scopeAsk}
            onClick={(e) => showForm(true, e.detail === 0)} data-testid="calendar-edit">
            <Pencil aria-hidden />{t("common.edit")}
          </Button>}
          {!form && writable && <IconButton label={t("calendar.delete")} className={GHOST_DANGER_PRESS} disabled={!!scopeAsk}
            onClick={() => void deleteEditing()} data-testid="calendar-delete"><Trash2 aria-hidden /></IconButton>}
          <CloseButton ref={closeRef} label={t("common.close")} data-testid="calendar-inspector-close"
            onPointerDown={() => { scopeAtPress.current = scopeAsk; }}
            onClick={(e) => {
              // A picker closing on this press can ask which occurrences to save before the click arrives.
              if (!scopeAsk) void leaveEditing();
              else if (e.detail === 0 || scopeAtPress.current === scopeAsk) cancelScope();
            }} />
        </div>
      </div>
      <div
        key={editing.session + (form ? "-edit" : "-read")}
        ref={expansion.body}
        data-testid="calendar-inspector-body"
        className={cn(
          "flex min-h-0 flex-col gap-3 overflow-y-auto px-4 pt-2 pb-4",
          form && "gap-2 pb-3 [scrollbar-gutter:stable] [overflow-anchor:none]",
          !(gesture?.session === editing.session ? gesture.byKey : still) && "transition-opacity duration-fast ease-motion starting:opacity-80",
        )}
      >
        {scopeAsk?.action === "tell" && (
          <div ref={askRef} role="group" aria-label={t("calendar.invites.tellQuestion")} className="flex flex-col gap-2 rounded-md bg-muted px-3 py-2.5 text-sm" data-testid="calendar-tell">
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
        {event?.deviceConflict && (
          <div role="group" aria-label={t(`calendar.deviceConflict.${event.deviceConflict}`)} className="flex flex-col gap-2 rounded-md bg-muted px-3 py-2.5 text-sm" data-testid="calendar-device-conflict">
            <span>{t(`calendar.deviceConflict.${event.deviceConflict}`)}</span>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" data-testid="calendar-device-conflict-mine" onClick={() => void resolveConflict(event.id, "mine")}>{t("calendar.deviceConflict.mine")}</Button>
              <Button size="sm" variant="outline" data-testid="calendar-device-conflict-theirs" onClick={() => void resolveConflict(event.id, "theirs")}>{t("calendar.deviceConflict.theirs")}</Button>
            </div>
          </div>
        )}
        {strandedIn(editing) && (
          <div role="group" aria-label={t("calendar.stranded.text")} className="flex flex-col gap-2 rounded-md bg-muted px-3 py-2.5 text-sm" data-testid="calendar-stranded">
            <span>{t("calendar.stranded.text")}</span>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" data-testid="calendar-stranded-discard" onClick={discardTyped}>{t("calendar.stranded.discard")}</Button>
            </div>
          </div>
        )}
        {scopeAsk && scopeAsk.action !== "tell" && (
          <div ref={askRef} role="group" aria-label={t("calendar.scope.question")} className="flex flex-col gap-2 rounded-md bg-muted px-3 py-2.5 text-sm" data-testid="calendar-scope">
            <span>{t(guestChange ? "calendar.refused.guestsOfAll" : seriesOnly ? "calendar.repeat.seriesOnly" : "calendar.scope.question")}</span>
            <div className="flex flex-wrap gap-2">
              {!seriesOnly && <Button size="sm" variant="outline" data-testid="calendar-scope-this" onClick={() => void answerScope("this")}>{t(scopeAsk.action === "delete" ? "calendar.scope.deleteThis" : "calendar.scope.this")}</Button>}
              <Button size="sm" variant="outline" data-testid="calendar-scope-all" onClick={() => void answerScope("all")}>{t(scopeAsk.action === "delete" ? "calendar.scope.deleteAll" : "calendar.scope.all")}</Button>
              <Button size="sm" variant="ghost" onClick={cancelScope}>{t("common.cancel")}</Button>
            </div>
          </div>
        )}
        {!form && event ? <EventDetails event={event} draft={draft} headingId={headingId} simulated={home?.simulated} /> : <>
          <Input
            ref={titleRef}
            autoFocus
            aria-label={t("calendar.field.title")}
            aria-describedby={!event && draft.title.trim() ? `${headingId}-save` : undefined}
            placeholder={t(event ? "calendar.field.titlePlaceholder" : "calendar.field.createTitle")}
            data-testid="calendar-title"
            readOnly={!writable}
            value={draft.title}
            onChange={(e) => set({ title: e.target.value }, false)}
            onBlur={() => void saveEditing()}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void saveEditing();
              }
            }}
            className="h-9 shrink-0 font-semibold md:text-base"
          />
          {/* every field on one line: its name in a column of names, its value beside it */}
          <div className={cn(fieldGrid, "shrink-0")} data-testid="calendar-fields">
            <Field label={t("calendar.field.allDay")}>
              {(id) => <Switch id={id} checked={draft.allDay} disabled={!writable} onCheckedChange={toggleAllDay} data-testid="calendar-all-day" />}
            </Field>
            <Field label={t("calendar.field.starts")} top>
              {(id) => <When id={id} time={draft.start} disabled={!writable} label={t("calendar.field.starts")} testId="calendar-start" complete={startComplete} onCompleteChange={setStartComplete} onChange={setStart} />}
            </Field>
            <Field label={t("calendar.field.ends")} top>
              {(id) => <When id={id} time={draft.allDay ? lastDayOf(draft.end) : draft.end} disabled={!writable} label={t("calendar.field.ends")} testId="calendar-end" complete={endComplete} onCompleteChange={setEndComplete} invalid={invalid} onChange={(next) => setEnd(endAfterDay(next))} />}
            </Field>
            {incomplete && <p role="alert" className="col-start-2 -mt-1 text-xs text-destructive">{t("calendar.field.incompleteTime")}</p>}
            {invalid && <p role="alert" className="col-start-2 -mt-1 text-xs text-destructive">{t("calendar.field.endBeforeStart")}</p>}
            {!draft.allDay && <Field label={t("calendar.field.zones")}>
              {(id) => <TimeZones id={id} draft={draft} save={set} writable={writable} />}
            </Field>}
            <Field label={t("calendar.field.calendar")}>
              {(id) => (
                <Select value={draft.calendarId} disabled={!writable || destinations.length < 2} onValueChange={(v) => set({ calendarId: Number(v), ...(!event && !guestCalendars.has(Number(v)) && { guests: undefined }) })} items={items}>
                  <SelectTrigger id={id} size="sm" className="w-full min-w-0" title={home?.label} data-testid="calendar-calendar">
                    <span className="flex min-w-0 items-center gap-2"><CategoryDot color={calendarColor(home, accounts)} /><SelectValue className="block min-w-0 truncate" /></span>
                  </SelectTrigger>
                  <CalendarOptions calendars={destinations} />
                </Select>
              )}
            </Field>
            {event?.meetLink && <Field label={t("calendar.field.meeting")}>
              {() => <Meeting link={event.meetLink!} simulated={home?.simulated} />}
            </Field>}
            <Field label={t("calendar.field.location")}>
              {(id) => <Input id={id} readOnly={!writable} value={draft.location ?? ""} onChange={(e) => set({ location: e.target.value }, false)} onBlur={() => void saveEditing()} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), void saveEditing())} className="h-8" data-testid="calendar-location" />}
            </Field>
            {guestsShown && sender !== null && (
              <Field label={t(event?.attendees.length ? "calendar.field.guests" : "calendar.field.addGuests")} top>
                {(id) => <Guests id={id} onInvalid={setInvalidGuest} simulated={home?.simulated} draft={draft} event={event} accountId={sender} onChange={(guests, commit) => set({ guests }, commit)} />}
              </Field>
            )}
            {guestError && <p role="alert" className="col-start-2 -mt-1 wrap-anywhere text-xs text-destructive">{t("compose.strip.invalid", { entry: guestError })}</p>}
            {!guestsShown && !!event?.attendees.length && <Field label={t("calendar.field.guests")} top>
              {() => <ul aria-label={t("calendar.invites.answers")} className="min-w-0 flex-1 text-sm">
                {event.attendees.map((g, i) => <li key={i} className="flex flex-wrap justify-between gap-1 py-1">
                  <span className="truncate" title={g.email}>{g.name || g.email}</span>
                  <span className="text-muted-foreground">{g.optional && t("calendar.field.optional") + " · "}{t(`calendar.invites.answer.${g.answer === "unknown" ? "needsAction" : g.answer}`)}</span>
                </li>)}
              </ul>}
            </Field>}
            <Field label={t("calendar.field.notes")} top>
              {(id) => <Textarea id={id} readOnly={!writable} value={draft.notes ?? ""} onChange={(e) => set({ notes: e.target.value }, false)} onBlur={() => void saveEditing()} rows={1} className="min-h-9 py-1.5" data-testid="calendar-notes" />}
            </Field>
          </div>
          <CalendarDisclosure onOpenChange={expansion.onOpenChange} className="shrink-0 border-t border-hairline pt-2">
            <CollapsibleTrigger data-testid="calendar-options" className="rounded-md py-1 text-sm">
              <span className="min-w-0">
                <span className="font-medium">{t("calendar.details.options")}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {[
                    draft.repeat || (draft.repeat === undefined && event?.rrule) ? repeatSummary(draft, event?.rrule ?? null) : null,
                    draft.alerts?.length || draft.emailAlerts?.length ? reminderSummary(draft) : null,
                    t(draft.busy === false ? "calendar.field.free" : "calendar.field.busy"),
                    !graph && t(`calendar.visibility.${draft.visibility ?? "default"}`),
                  ].filter(Boolean).join(" · ")}
                </span>
              </span>
            </CollapsibleTrigger>
            <CollapsiblePanel ref={expansion.panelRef}>
              <div className={cn(fieldGrid, "py-1")}>
                <Field label={t("calendar.field.repeat")}>
                  {(id) => <Repeat id={id} draft={draft} rule={event?.rrule ?? null} save={set} writable={writable} />}
                </Field>
                <Field label={t("calendar.field.alert")}>
                  {(id) => <Reminders id={id} draft={draft} writable={writable} google={google} graph={graph}
                    save={(patch) => {
                      if (useEditing.getState().editing?.session === editing.session) set(patch, !editing.recurring);
                    }}
                    finish={() => {
                      if (editing.recurring && useEditing.getState().editing?.session === editing.session) void saveEditing();
                    }} />}
                </Field>
                <Field label={t("calendar.field.showAs")}>
                  {(id) => <Choice id={id} label={t("calendar.field.showAs")} value={draft.busy === false ? "free" : "busy"} disabled={!writable}
                    testId="calendar-busy" onChange={(v) => set({ busy: v === "busy" })}
                    options={([ "busy", "free" ] as const).map((value) => ({ value, label: t(`calendar.field.${value}`) }))} />}
                </Field>
                {!graph && <Field label={t("calendar.field.visibility")}>
                  {(id) => <Choice id={id} label={t("calendar.field.visibility")} value={draft.visibility ?? "default"} disabled={!writable}
                    testId="calendar-visibility" onChange={(visibility) => set({ visibility })}
                    options={([ "default", "private", "public", "confidential" ] as const).map((value) => ({ value, label: t(`calendar.visibility.${value}`) }))} />}
                </Field>}
                {!google && !graph && draft.visibility && draft.visibility !== "default" && <p className="col-start-2 text-xs text-muted-foreground">{t("calendar.field.localVisibility")}</p>}
              </div>
            </CollapsiblePanel>
          </CalendarDisclosure>
        </>}
        {home?.simulated && <p className="text-xs text-muted-foreground" data-testid="calendar-simulated">{t("calendar.demo.offline")}</p>}
        {event && !writable && home?.writable && provider && <p className="text-xs text-muted-foreground" data-testid="calendar-provider-readonly">{t(event.meeting ? "calendar.providerMeeting" : "calendar.providerReadonly", { provider })}</p>}
        {inviteState && event?.invites && (
          <p className="text-xs text-muted-foreground" data-testid="calendar-invites" data-state={inviteState} role={inviteState === "failed" || inviteState === "uncertain" || inviteState === "partial" ? "alert" : undefined}>
            {inviteState === "sent" ? t("calendar.invites.state.sent", { from: event.invites.from ?? "" }) : t(`calendar.invites.state.${inviteState}`)}
          </p>
        )}
        {event?.sourceThreadId != null && (
          <button type="button" className="flex items-center gap-2 self-start rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring" onClick={() => openThreadFromCalendar(event.sourceThreadId!)} data-testid="calendar-source">
            <Mail aria-hidden className="size-[1.15em]" />
            {t("calendar.field.fromEmail")}
          </button>
        )}
      </div>
      {((form && writable) || sendable) && (
        <div className="flex shrink-0 items-center gap-2 border-t border-hairline px-4 py-2.5">
          {form && event && writable && (
            <Button size="sm" variant="ghost" className={GHOST_DANGER_PRESS} onClick={() => void deleteEditing()} data-testid="calendar-delete">
              <Trash2 aria-hidden />
              {t("calendar.delete")}
            </Button>
          )}
          <div className="ml-auto" />
          {sendable && (
            <Button size="sm" variant={form ? "outline" : "default"} disabled={!!guestError || incomplete} data-testid="calendar-send-invites" onClick={() => void sendInvites()}>
              {t(inviteState === "changed" ? "calendar.invites.sendUpdate" : inviteState === "unsent" ? "calendar.invites.send" : "calendar.invites.sendAgain")}
            </Button>
          )}
          {form && writable && <Button size="sm" disabled={!!scopeAsk || invalid || (!event && !draft.title.trim())} data-testid="calendar-done" onClick={(e) => void done(e.detail === 0)}>
            {event ? t("calendar.details.done") : t("common.save")}
          </Button>}
        </div>
      )}
    </EventPopover>
  );
}

/** a guest list as the backend keeps it: addresses in lower case, a name or none */
const guestsOf = (text: string): CalendarGuest[] =>
  parseAddressList(text)
    .filter((a) => isValidEmail(a.email))
    .map((a) => ({ email: a.email.trim().toLowerCase(), name: a.name.trim() || null }));

/**
 * Stage 6: an event's guests. Before they're told, the composer's recipient field holds them all; once invitations went,
 * each one told is a line with their answer (and a × to take them off), and the field under them holds who's added since.
 * Saving tells nobody: Send invitations (or Send update, after a change they'd see), in the inspector's foot, does.
 */
function Guests({ id, simulated, draft, event, accountId, onInvalid, onChange }: { onInvalid: (entry: string | null) => void; id: string; simulated?: boolean; draft: CalendarEventDraft; event: CalendarEventView | null; accountId: number; onChange: (guests: CalendarGuest[], commit: boolean) => void }) {
  const told = new Set(event?.invites?.sentTo);
  const answers = new Map((event?.attendees ?? []).filter((a) => simulated || told.has(a.email.toLowerCase())).map((a) => [a.email.toLowerCase(), a]));
  const all = draft.guests ?? [];
  const listed = all.filter((g) => answers.has(g.email.toLowerCase()));
  const added = all.filter((g) => !answers.has(g.email.toLowerCase()));
  const [text, setText] = useState(() => formatAddressList(added.map((g) => ({ name: g.name ?? "", email: g.email }))));
  // the guests as saved come back (in lower case, the organizer left out): the field shows them, unless it says the same
  const kept = JSON.stringify(added.map(({ email, name }) => ({ email, name })));
  useEffect(() => {
    setText((was) => (JSON.stringify(guestsOf(was)) === kept ? was : formatAddressList((JSON.parse(kept) as CalendarGuest[]).map((g) => ({ name: g.name ?? "", email: g.email })))));
  }, [kept]);
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5" data-testid="calendar-guests">
      {listed.length > 0 && (
        <ul className="flex flex-col" aria-label={t("calendar.invites.answers")} data-testid="calendar-guest-answers">
          {listed.map((g) => {
            const answer = answers.get(g.email.toLowerCase())!.answer;
            return (
              <li key={g.email} className="flex min-h-6 min-w-0 items-center gap-1.5 text-sm">
                <span className="min-w-0 flex-1 wrap-anywhere py-0.5" title={g.email}>{g.name || g.email}</span>
                <span className={cn("shrink-0", answer === "accepted" ? "text-foreground" : "text-muted-foreground")}>{t(`calendar.invites.answer.${answer === "unknown" ? "needsAction" : answer}`)}</span>
                <CloseButton label={t("calendar.invites.remove", { name: g.name || g.email })} onClick={() => onChange(all.filter((x) => x !== g), true)} />
              </li>
            );
          })}
        </ul>
      )}
      <div
        // the filled field its neighbours are (Input's look), the chips and the caret inside it
        className="flex min-h-8 min-w-0 items-center rounded-lg border border-transparent bg-field px-2.5 shadow-(--depth-field) transition-colors hover:border-input focus-within:border-ring focus-within:ring-2 focus-within:ring-ring"
        // the guests are saved when the field is left (each chip isn't a save of its own)
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) void saveEditing();
        }}
      >
        <RecipientInput
          id={id}
          testId="calendar-guests-input"
          onInvalid={onInvalid}
          label={t(event?.attendees.length ? "calendar.field.guests" : "calendar.field.addGuests")}
          value={text}
          onChange={(v) => {
            setText(v);
            onChange([...listed, ...guestsOf(v).map((g) => all.some((a) => a.email === g.email && a.optional) ? { ...g, optional: true } : g)], false);
          }}
          accountId={accountId}
          others={listed.map((g) => g.email)}
          placeholder={t(listed.length ? "calendar.field.guestsMore" : "calendar.field.guestsPlaceholder")}
          className="h-7 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-placeholder"
        />
      </div>
      {all.length > 0 && <Popover>
        <PopoverTrigger render={<Button size="sm" variant="ghost" className="h-6 self-start" data-testid="calendar-roles" />}>
          {t("calendar.field.optionalGuests")} · {all.filter((g) => g.optional).length}
        </PopoverTrigger>
        <PopoverContent align="end" className="flex max-h-72 w-72 flex-col gap-2 overflow-y-auto p-3 text-sm">
          <h3 className="font-medium">{t("calendar.field.optionalGuests")}</h3>
          {all.map((g, i) => <label key={i} className="flex min-w-0 items-center gap-2">
            <Checkbox checked={!!g.optional} aria-label={t("calendar.field.optionalFor", { name: g.name || g.email })}
              onCheckedChange={(optional) => onChange(all.map((a) => a !== g ? a : { email: g.email, name: g.name, ...(optional && { optional: true }) }), true)} />
            <span className="truncate" title={g.email}>{g.name || g.email}</span>
          </label>)}
        </PopoverContent>
      </Popover>}

    </div>
  );
}

function Field({ label, top, children }: { label: string; top?: boolean; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <>
      <label htmlFor={id} className={cn("text-sm text-muted-foreground", top && "self-start pt-1.5")}>{label}</label>
      <div className="flex min-w-0 items-center">{children(id)}</div>
    </>
  );
}

/** A day (BoardUI's date picker) and, for a timed event, a time of day (its Time Field). */
function When({ id, time, label, testId, disabled, invalid, complete, onCompleteChange, onChange }: { complete: boolean; onCompleteChange: (value: boolean) => void; id: string; time: CalendarTime; label: string; testId: string; disabled: boolean; invalid?: boolean; onChange: (next: CalendarTime) => void }) {
  const [open, setOpen] = useState(false);
  const { date, minutes } = partsOf(time);
  const [typed, setTyped] = useState<number | null>(minutes);
  useEffect(() => setTyped(minutes), [minutes]);
  // React Aria resets a partially typed segment when the controlled Time object changes.
  const value = useMemo(() => typed === null ? null : new Time(Math.floor(typed / 60), typed % 60), [typed]);
  const day = dayOf(date);
  return (
    <div className="flex min-w-0 flex-1 flex-wrap gap-1.5" onKeyDown={(e) => {
      // Cover both the trigger and its portal while focus moves into the picker.
      if (open && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) e.stopPropagation();
    }}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          disabled={disabled}
          render={
            <Button type="button" id={id} variant="outline" data-testid={`${testId}-date`} aria-label={`${label}: ${dayText(day)}`} aria-invalid={invalid || undefined} className="h-8 min-w-28 flex-1 justify-start gap-1.5 rounded-md px-2 text-sm font-normal text-foreground [&_svg]:text-muted-foreground">
              <CalendarDays className="size-[1.15em]" aria-hidden />
              <span className="truncate">{dayText(day)}</span>
            </Button>
          }
        />
        <PopoverContent side="bottom" align="start" sideOffset={6} data-own-keys data-testid={`${testId}-picker`} aria-label={label}
          className="max-h-(--available-height) w-auto max-w-(--available-width) flex-row gap-2.5 overflow-auto rounded-[calc(var(--radius-md)+var(--spacing)*2.5)] p-2.5">
          <EventDatePicker time={time} selected={day} onSelect={(d) => {
            setOpen(false);
            const next = dayDate(d.getTime());
            if (next !== date) onChange(withDate(time, next));
          }} />
        </PopoverContent>
      </Popover>
      {minutes !== null && (
        <div
          // the time is saved when it's left whole (each segment typed isn't a save of its own)
          onBlur={(e) => {
            if (e.currentTarget.contains(e.relatedTarget as Node | null) || !complete || typed === null || typed === minutes) return;
            onChange(withParts(time, date, typed));
          }}
        >
          <TimeField
            data-testid={`${testId}-time`}
            aria-label={label}
            locale={getLocale() === "en" ? "en-US" : getLocale()}
            hourCycle={getLocale() === "en" ? 12 : 24}
            isDisabled={disabled}
            isInvalid={invalid || !complete}
            onCompleteChange={onCompleteChange}
            value={value}
            onChange={(v) => setTyped(v ? v.hour * 60 + v.minute : null)}
            className="w-30 shrink-0"
          />
        </div>
      )}
    </div>
  );
}


