// Plan 491. Edit the selected part of an event in place, keeping the same autosave session.
import { draftOf, strandedIn } from "@terno/client/calendar/editing";
import { durationLabel } from "./zones";
import { elapsed, allDayToggled, endAfterDay, endBeforeStart, lastDayOf, movedStart } from "@terno/client/calendar/draft";
import { Checkbox } from "@terno/ui/components/checkbox";
import { EventDetails } from "./event-details";
import { Meeting, MeetingActions, MeetingMark } from "./meeting";
import { EventPopover, useEventExpansion, type EventOrigin } from "./event-popover";
import { Choice, Reminders, Repeat, TimeZones, repeatSummary } from "./scheduling";
import { CALENDAR_NOTES_MAX, calendarDescription, formatAddressList, isValidEmail, meetingLink, parseAddressList, type CalendarEventDraft, type CalendarEventView, type CalendarGuest, type CalendarTime } from "@terno/core";
import { getLocale, t } from "@terno/i18n";
import { Button, GHOST_DANGER_PRESS } from "@terno/ui/components/button";
import { When } from "./event-when";
import { CalendarDot } from "~/calendar/calendar-colors";
import { CalendarDisclosure } from "./disclosure";
import { CollapsiblePanel, CollapsibleTrigger } from "@terno/ui/components/collapsible";
import { IconButton } from "@terno/ui/components/icon-button";
import { CloseButton } from "@terno/ui/components/close-button";
import { Input } from "@terno/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@terno/ui/components/popover";
import { useEventDestinations } from "./use-event-destinations";
import { EventConflict } from "./event-conflict";
import { CalendarOptions } from "~/calendar/calendar-options";
import { Select, SelectTrigger, SelectValue } from "@terno/ui/components/select";
import { Switch } from "@terno/ui/components/switch";
import { Textarea } from "@terno/ui/components/textarea";
import { cn } from "@terno/ui/lib/utils";
import { AlarmClock, CalendarDays, Clock, Lock, Mail, MapPin, NotepadText, PenLine, Plus, Repeat as RepeatIcon, Trash2, Users } from "@terno/ui/icons";
import { useEffect, useLayoutEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { RecipientInput } from "~/components/recipient-input";
import { useApp } from "~/state/app";
import { useSuggestion } from "./suggested";
import { calendarColor, eventWhen } from "@terno/client/calendar/format";
import { answerScope, answerTell, cancelScope, closeEditing, dismissCalendarQuestion, escapeEditor, keepEditing, deleteEditing, discardTyped, edit, leaveEditing, resolveConflict, saveEditing, sendInvites, useEditing, useEventForm, type EventSection, useScopedCalendars, watchInvites } from "./state";
import { ProtectTime, TeamTime } from "./team-time";
import { AttendeeMail, DocumentLinks, SenderGuest } from "./event-actions";
import { firstInvalid } from "~/lib/recipient-field";
import { openThreadFromCalendar } from "./from-mail";

const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function Inspector({ restored, origin }: { restored?: number; origin: RefObject<EventOrigin | null> }) {
  const editing = useEditing((s) => s.editing);
  const scopeAsk = useEditing((s) => s.scopeAsk);
  const calendars = useScopedCalendars();
  const suggestion = useSuggestion(editing);
  const accounts = useApp((s) => s.accounts);
  const invited = editing?.event?.invites && editing.event.invites.state !== "unsent" ? editing.event.calendarId : undefined;
  const { destinations, items, guestCalendars } = useEventDestinations(calendars, accounts, editing?.draft, invited);
  const expansion = useEventExpansion();
  const titleRef = useRef<HTMLInputElement>(null);
  const askRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const scopeAtPress = useRef<typeof scopeAsk>(null);
  const headingId = useId();
  const editRef = useRef<HTMLButtonElement>(null);
  const decisionRef = useRef<HTMLDivElement>(null);
  const { title, section, extra, deciding, invalidGuest, incompleteGuest, editingReminder, sending } = useEventForm();
  useEffect(() => {
    if (!deciding) return;
    // Add event, or back to the fields when it can't be added yet: Return never discards by itself
    const [add, , back] = decisionRef.current?.querySelectorAll("button") ?? [];
    (add?.disabled ? back : add)?.focus();
  }, [deciding]);
  const returnShortcut = useRef<EventSection | null>(null);
  const optionsRef = useRef<HTMLButtonElement>(null);
  const [startComplete, setStartComplete] = useState(true);
  const [endComplete, setEndComplete] = useState(true);
  const ops = editing?.event?.invites?.ops.join(" ") ?? "";
  useEffect(() => watchInvites(ops ? ops.split(" ") : []), [ops]);
  useEffect(() => {
    setStartComplete(true);
    setEndComplete(true);
    if (editing?.keyboard && !editing.fresh) (editRef.current ?? closeRef.current)?.focus({ preventScroll: true });
  }, [editing?.session]);
  // a question asked here (which occurrences, tell the guests) takes the focus to its first answer
  useEffect(() => {
    if (scopeAsk && !(scopeAsk.action === "save" && scopeAsk.saving)) askRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    if (scopeAsk?.action === "save" && useEventForm.getState().deferScope) useEventForm.setState({ deferScope: false });
  }, [scopeAsk]);
  if (!editing) return null;
  const { draft, event } = editing;
  const writable = event ? event.writable : true;
  // A new event is kept by Return, Add event or a click away, never by a field losing focus (plan 529)
  const autosave = () => {
    if (event && !useEventForm.getState().deferScope) void saveEditing();
  };
  const set = (patch: Partial<CalendarEventDraft>, commit = true) => {
    edit(patch);
    if (commit && !deciding) autosave();
  };
  // a start moved keeps the length; an end before the start isn't saved (it says so)
  const setTime = (patch: Partial<CalendarEventDraft>, commit?: boolean) => {
    useEventForm.setState({ timed: true });
    set(patch, commit);
  };
  const setStart = (next: CalendarTime) => setTime(movedStart(draft, next));
  const invalid = endBeforeStart(draft);
  const setEnd = (next: CalendarTime) => {
    const bad = endBeforeStart({ ...draft, end: next });
    setTime({ end: next }, !bad);
  };
  const toggleAllDay = (on: boolean) => setTime(allDayToggled(draft, on, deviceZone()));
  const question = scopeAsk?.action === "delete" ? "calendar.scope.deleteQuestion" : "calendar.scope.question";
  const recipientsChanged = !!event && (event.invites?.state === "sent" || scopeAsk?.action === "save") &&
    JSON.stringify(draft.guests ?? []) !== JSON.stringify(draftOf(event).guests ?? []);
  const guestChange = scopeAsk?.action === "save" && recipientsChanged;
  const seriesOnly = guestChange || (scopeAsk?.action === "save" && draft.repeat !== undefined && JSON.stringify(draft.repeat) !== JSON.stringify(event?.repeat));
  // stage 6: guests on an event of the user's own in a plain IMAP account's calendar (a new one: by its calendar's account)
  const guestsShown = writable && (event ? event.canInvite : guestCalendars.has(draft.calendarId));
  // stages 2–3: an event in a provider's calendar names where else it lives
  const home = calendars.find((c) => c.id === draft.calendarId);
  const google = home?.source === "google";
  const graph = home?.source === "graph";
  const provider = home?.source === "google" ? t("calendar.provider.google") : home?.source === "graph" ? t("calendar.provider.outlook") : null;
  const sender = home?.accountId ?? null;
  // A guest can still be in the input. Keep the same footer across blur and the resulting save.
  const canSend = guestsShown && sender !== null && home?.source === "local" && !home.simulated;
  const organizer = canSend && accounts.find((a) => a.id === sender)?.email.toLowerCase();
  const hasRecipients = canSend && draft.guests?.some((g) => g.email.toLowerCase() !== organizer);
  const savedState = event?.invites?.state;
  const inviteState = canSend && savedState === "sent" && recipientsChanged ? "changed" :
    savedState === "unsent" || !savedState ? (hasRecipients ? "unsent" : null) : savedState;
  const sendable = canSend && (inviteState === "unsent" || inviteState === "changed" || event?.invites?.again);

  const guestError = guestsShown && sender !== null && invalidGuest;
  const incomplete = !draft.allDay && (!startComplete || !endComplete);
  const manual = meetingLink(draft.meetingUrl);
  const native = meetingLink(event?.meetLink);
  const place = meetingLink(draft.location);
  const legacy = !manual && !native && place?.provider ? place : null;
  const badLink = !!draft.meetingUrl?.trim() && !manual;
  const tooLong = (calendarDescription(draft)?.length ?? 0) > CALENDAR_NOTES_MAX;
  const active = badLink ? "meeting" : section;
  // a time read from the title shows where the time is, until it's taken or the fields are open
  const shown = suggestion && active !== "when" ? { ...draft, ...suggestion } : draft;
  const when = eventWhen(shown);
  const duration = shown.allDay ? null : durationLabel(elapsed(shown.start, shown.end, deviceZone()));
  const submitting = scopeAsk?.action === "save" && scopeAsk.saving;
  const invalidChange = incomplete || invalid || !!guestError || badLink || tooLong;
  const keep = () => {
    useEventForm.setState({ deciding: false });
    void leaveEditing();
  };
  const locked = !!scopeAsk && (scopeAsk.action !== "save" || !!editing.drop || submitting);
  const change = (next: EventSection | null) => {
    if (incomplete || invalid || guestError || badLink || locked) return;
    if (next) expansion.expand();
    useEventForm.setState({ section: next });
  };
  const finish = () => {
    if (!useEventForm.getState().deciding && useEditing.getState().editing?.session === editing.session) autosave();
  };
  const stage = (patch: Partial<CalendarEventDraft>) => {
    if (useEditing.getState().editing?.session === editing.session) edit(patch);
  };
  const organizerInFooter = inviteState === "sent" && event?.invites?.from?.toLowerCase() === event?.organizer?.toLowerCase();
  const participants = draft.guests ?? event?.attendees ?? [];
  const available = {
    meeting: !native && !manual && !legacy,
    place: !draft.location || !!legacy,
    guests: guestsShown && sender !== null && !participants.length,
    notes: !draft.notes,
  };
  const hasExtras = Object.values(available).some(Boolean);
  const detailsDisabled = locked || !!guestError || badLink;
  const shortcutFor = (name: keyof typeof available, label: string, icon: ReactNode) =>
    available[name] && active !== name && <IconButton size="icon-sm" label={label} disabled={detailsDisabled || incomplete || invalid}
      ref={(button) => {
        if (button && returnShortcut.current === name) {
          returnShortcut.current = null;
          button.focus({ preventScroll: true });
        }
      }}
      onClick={() => change(name)}>{icon}</IconButton>;
  const show = (key: keyof typeof available) => extra || !available[key] || active === key;
  const group = (name: EventSection, icon: ReactNode, summary: ReactNode, children: ReactNode, actions?: ReactNode) => (
    <CalendarDisclosure open={active === name} onOpenChange={(open) => {
      change(open ? name : null);
      if (!open && !extra && name !== "when" && name !== "options" && available[name] && !useEventForm.getState().section) returnShortcut.current = name;
    }} className="shrink-0">
      <div className="row-start-1 flex items-center gap-4">
        <CollapsibleTrigger ref={name === "options" ? optionsRef : undefined} disabled={locked} data-testid={name === "options" ? "calendar-options" : `calendar-section-${name}`}
          className="-mx-2 min-h-8 [@media(max-height:760px)]:min-h-7 min-w-0 flex-1 rounded-md border-b border-transparent bg-clip-padding px-2 pt-1 pb-0.75 text-sm hover:bg-muted">
          {icon}<span className="min-w-0 flex-1 wrap-anywhere">{summary}</span>
        </CollapsibleTrigger>
        {actions}
      </div>
      <CollapsiblePanel className="col-span-full">
        <div className={cn("pt-0.5 pb-1", name !== "when" && name !== "options" && "pl-7")}>{children}</div>
      </CollapsiblePanel>
    </CalendarDisclosure>
  );
  const glyph = "size-4 shrink-0 text-muted-foreground";
  const guestMail = event && sender !== null && !scopeAsk && !invalidGuest && <AttendeeMail
    key={editing.session} details={[when.date, draft.allDay ? when.time : when.time + " · " + deviceZone(), when.scheduled, draft.location].filter(Boolean).join("\n")}
    accountId={sender} subject={draft.title} guests={draft.guests ?? event.attendees} />;
  const answers = event && (home?.simulated || inviteState === "sent" || inviteState === "changed" || !guestsShown)
    ? (["accepted", "tentative", "declined", "needsAction"] as const).map((answer) => {
      const count = event.attendees.filter((g) => (g.answer === "unknown" ? "needsAction" : g.answer) === answer).length;
      return count > 0 && t(`calendar.guests.${answer}`, { count });
    }).filter(Boolean).join(", ") : null;
  const guestNames = participants.slice(0, 2).map((g) => g.name || g.email).join(", ");
  const protection = draft.protection ?? { kind: "busy" as const, before: 0, after: 0, departure: false };
  const local = home?.source === "local" || home?.simulated === true;
  const shortcut = writable && !locked && active !== "options" && (!!draft.alerts?.length || !!draft.emailAlerts?.length || editingReminder);
  const reminders = (id: string, compact = false) => <Reminders id={id} draft={draft} writable={writable} google={google} graph={graph}
    compact={compact} onToggle={(open) => {
      if (!compact) return;
      useEventForm.setState({ editingReminder: open });
      if (!open && !draft.alerts?.length && !draft.emailAlerts?.length) optionsRef.current?.focus({ preventScroll: true });
    }}
    save={(patch) => {
      if (useEditing.getState().editing?.session === editing.session) set(patch, !editing.recurring);
    }}
    finish={() => {
      if (editing.recurring && useEditing.getState().editing?.session === editing.session) autosave();
    }} />;
  // what was set, a line each under its own name; the reminders have their own row
  const schedule = ([
    ["calendar.field.repeat", draft.repeat || (draft.repeat === undefined && event?.rrule) ? repeatSummary(draft, event?.rrule ?? null) : null],
    ["calendar.field.showAs", draft.busy === false ? t("calendar.field.free") : local && protection.kind !== "busy" ? t(`calendar.field.${protection.kind}`) : null],
    ["calendar.block.before", local && !draft.allDay && protection.before > 0 ? durationLabel(protection.before) : null],
    ["calendar.block.after", local && !draft.allDay && protection.after > 0 ? durationLabel(protection.after) : null],
    ["calendar.field.visibility", !graph && draft.visibility && draft.visibility !== "default" ? t(`calendar.visibility.${draft.visibility}`) : null],
  ] as const).filter(([, value]) => value);
  const still = editing.byKey !== false || editing.session === restored;
  const fieldGrid = cn("grid items-center gap-x-3 gap-y-1", getLocale() === "es" ? "grid-cols-[6.25rem_minmax(0,1fr)]" : "grid-cols-[5rem_minmax(0,1fr)]");
  return (
    <EventPopover editing={editing} expansion={expansion} origin={origin} still={still} labelledBy={headingId} initialFocus={() => titleRef.current ?? editRef.current ?? closeRef.current}>
      <div className="flex shrink-0 items-center gap-2 px-4 pt-2 pb-1">
        {writable && destinations.length > 1 ? (
          <Select value={draft.calendarId} onValueChange={(v) => set({ calendarId: Number(v), ...(!event && !guestCalendars.has(Number(v)) && { guests: undefined }) })} items={items}>
            <SelectTrigger aria-label={t("calendar.field.calendar")} look="inline" size="sm" className="min-w-0 text-sm dark:inset-ring dark:inset-ring-input" title={home?.label} data-testid="calendar-calendar">
              <span className="flex min-w-0 items-center gap-2"><CalendarDot color={calendarColor(home, accounts)} /><SelectValue className="block min-w-0 truncate" /></span>
            </SelectTrigger>
            <CalendarOptions calendars={destinations} />
          </Select>
        ) : writable && invited !== undefined ? (
          <Popover>
            <PopoverTrigger render={<Button size="sm" variant="ghost" className="min-w-0 gap-2" data-testid="calendar-locked" />}>
              <CalendarDot color={calendarColor(home, accounts)} />
              <span className="truncate">{home?.label}</span>
              <Lock className="size-[1.15em] shrink-0 text-muted-foreground" aria-hidden />
            </PopoverTrigger>
            <PopoverContent className="w-64 text-sm">{t("calendar.refused.invitedMove")}</PopoverContent>
          </Popover>
        ) : <span className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
          <CalendarDot color={calendarColor(home, accounts)} /><span className="truncate" title={home?.label}>{home?.label}</span>
        </span>}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {event && writable && <IconButton label={t("calendar.delete")} className={GHOST_DANGER_PRESS} disabled={!!scopeAsk}
            onClick={() => { expansion.expand(); void deleteEditing(); }} data-testid="calendar-delete"><Trash2 aria-hidden /></IconButton>}
          <CloseButton size="sm" ref={closeRef} label={t("common.close")} data-testid="calendar-inspector-close"
            onPointerDown={() => { scopeAtPress.current = scopeAsk; }}
            onClick={(e) => {
              // A picker closing on this press can ask which occurrences to save before the click arrives.
              if (!scopeAsk) escapeEditor();
              else if (e.detail === 0 || scopeAtPress.current === scopeAsk) dismissCalendarQuestion();
            }} />
        </div>
      </div>
      <div
        key={editing.session}
        ref={expansion.body}
        data-testid="calendar-inspector-body"
        className={cn(
          "flex min-h-0 flex-col gap-3 overflow-y-auto px-4 pt-2 pb-4",
          writable && "gap-0 pt-1 pb-2 [scrollbar-gutter:stable] [overflow-anchor:none]",
          !still && "transition-opacity duration-fast ease-motion starting:opacity-80",
        )}
      >
        {deciding && !event && <div ref={decisionRef} className="mb-2 flex flex-col gap-2 border-b border-hairline pb-2" data-testid="calendar-draft-decision">
          <span className="font-medium">{t("calendar.saveNew")}</span>
          <div className="flex flex-wrap items-center gap-1">
            <Button size="sm" disabled={invalidChange || !draft.title.trim()} onClick={keep}>{t("calendar.addEvent")}</Button>
            <Button size="sm" variant="outline" className={GHOST_DANGER_PRESS} onClick={closeEditing}>{t("calendar.discardNew")}</Button>
            <Button size="sm" variant="ghost" onClick={keepEditing}>{t("calendar.editNew")}</Button>
          </div>
        </div>}
        {scopeAsk?.action === "tell" && (
          <div ref={askRef} role="group" aria-label={t("calendar.invites.tellQuestion")} className="flex flex-col gap-2 rounded-md bg-muted px-3 py-2.5 text-sm" data-testid="calendar-tell">
            <span>{t("calendar.invites.tellQuestion")}</span>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" data-testid="calendar-tell-yes" onClick={() => void answerTell(true)}>{t("calendar.invites.tellYes")}</Button>
              <Button size="sm" variant="outline" data-testid="calendar-tell-no" onClick={() => void answerTell(false)}>{t("calendar.invites.tellNo")}</Button>
              <Button size="sm" variant="ghost" disabled={submitting} onClick={cancelScope}>{t("common.cancel")}</Button>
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
          <div ref={askRef} role="group" aria-label={t(question)} className="flex flex-col gap-2 rounded-md bg-muted px-3 py-2.5 text-sm" data-testid="calendar-scope">
            <span className="font-medium">{t(guestChange ? "calendar.refused.guestsOfAll" : seriesOnly ? "calendar.repeat.seriesOnly" : question)}</span>
            {scopeAsk.action === "save" && !editing.drop && <span className="text-xs text-muted-foreground">{t("calendar.scopePending")}</span>}
            {draft.visibility === "public" && event?.visibility !== "public" && <span className="text-xs">{t("calendar.visibilityExceptions")}</span>}
            <div className="flex flex-wrap gap-2">
              {!seriesOnly && <Button size="sm" variant="outline" disabled={submitting || (scopeAsk.action === "save" && invalidChange)} data-testid="calendar-scope-this" onClick={() => void answerScope("this")}>{t(scopeAsk.action === "delete" ? "calendar.scope.deleteThis" : "calendar.scope.this")}</Button>}
              {!seriesOnly && event?.canSplit && event.calendarId === draft.calendarId && <Button size="sm" variant="outline" disabled={submitting || (scopeAsk.action === "save" && invalidChange)} data-testid="calendar-scope-future" onClick={() => void answerScope("future")}>{t(scopeAsk.action === "delete" ? "calendar.scope.deleteFuture" : "calendar.scope.future")}</Button>}
              <Button size="sm" variant="outline" disabled={submitting || (scopeAsk.action === "save" && invalidChange)} data-testid="calendar-scope-all" onClick={() => void answerScope("all")}>{t(scopeAsk.action === "delete" ? "calendar.scope.deleteAll" : "calendar.scope.all")}</Button>
              <Button size="sm" variant="ghost" disabled={submitting} onClick={cancelScope}>{t("common.cancel")}</Button>
            </div>
          </div>
        )}
        {!writable && event && !strandedIn(editing) ? <EventDetails event={event} draft={draft} headingId={headingId} simulated={home?.simulated} /> : <>
          {title || !event ? <Input
            ref={titleRef} id={headingId} autoFocus aria-label={t("calendar.field.title")}
            placeholder={t(event ? "calendar.field.titlePlaceholder" : "calendar.field.createTitle")}
            data-testid="calendar-title" value={draft.title}
            onChange={(e) => set({ title: e.target.value }, false)}
            onFocus={(e) => { if (event) e.currentTarget.select(); }} readOnly={!writable} onBlur={(e) => { if (event || !(e.relatedTarget instanceof Element && e.relatedTarget.closest("[data-testid=calendar-inspector]"))) finish(); }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (suggestion && !e.shiftKey) stage(suggestion);
                const input = e.currentTarget;
                const value = suggestion && !e.shiftKey ? suggestion.title : input.value;
                void saveEditing().then((saved) => {
                  if (saved && document.activeElement === input && input.value === value && useEditing.getState().editing?.session === editing.session) {
                    useEventForm.setState({ title: false });
                    requestAnimationFrame(() => {
                      if (document.activeElement === document.body && useEditing.getState().editing?.session === editing.session) editRef.current?.focus({ preventScroll: true });
                    });
                  }
                });
              }
            }}
            className="-mx-2 mb-1 h-9 w-auto shrink-0 border-transparent bg-transparent px-2 shadow-none font-semibold md:text-xl"
          /> : <h2 className="-mx-2 mb-1 shrink-0 text-xl font-semibold" data-testid="calendar-detail-title">
            <Button ref={editRef} aria-label={t("calendar.editTitle", { title: draft.title || t("calendar.untitled") })} title={t("common.edit")} variant="ghost" className="group h-auto min-h-9 w-full justify-start px-2 py-1 text-left text-xl font-semibold whitespace-normal wrap-anywhere" data-testid="calendar-edit"
              onKeyDown={(e) => {
                if (!writable || scopeAsk || e.repeat || e.metaKey || e.altKey || e.ctrlKey || e.shiftKey || (e.key !== "Backspace" && e.key !== "Delete")) return;
                e.preventDefault();
                void deleteEditing();
              }}
              onClick={() => useEventForm.setState({ title: true })}>
              <span id={headingId} className="min-w-0">{draft.title || t("calendar.untitled")}</span>
              <PenLine aria-hidden className="ml-auto size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground" />
            </Button>
          </h2>}
          {suggestion && <Button size="sm" variant="outline" data-quick-entry="" className="h-auto justify-start whitespace-normal py-2 text-start"
            onMouseDown={(e) => e.preventDefault()} onClick={() => set(suggestion)}>
            <CalendarDays /><span>{t("calendar.suggestWhen")}{suggestion.location && " · " + suggestion.location}
              <span className="block text-xs font-normal text-muted-foreground">{t("calendar.quickKeys")}</span>
            </span>
          </Button>}
          {writable && (!scopeAsk || scopeAsk.action === "save") && !invalid && !incomplete && <EventConflict key={editing.session} draft={suggestion ? { ...draft, ...suggestion } : draft}
            calendars={calendars} id={event?.id} occurrence={editing.occurrenceKey} />}
          {group("when", <Clock aria-hidden className={glyph} />, <>
            <span className="font-medium" data-suggested={shown !== draft || undefined}>{when.date}</span>
            <span className="block text-muted-foreground tabular-nums">{when.time}{duration && !invalid && " · " + duration}</span>
            {when.scheduled && <span className="block text-xs text-muted-foreground">{when.scheduled}</span>}
          </>, <div className={fieldGrid} data-testid="calendar-fields">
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
              {(id) => <TimeZones id={id} draft={draft} save={(patch) => { useEventForm.setState({ timed: true }); stage(patch); }} finish={finish} writable={writable} />}
            </Field>}
          </div>)}
          <div className="my-1 shrink-0 border-y border-hairline py-1">
            {native && <Meeting link={native} simulated={home?.simulated} />}
            {show("meeting") && (!native || active === "meeting" || (manual && manual.href !== native.href)) && group("meeting", <MeetingMark link={manual ?? legacy} />,
              manual || legacy ? manual?.provider ?? manual?.host ?? legacy?.provider : <span className="text-muted-foreground">{t("calendar.link.add")}</span>,
              <>
                <div className="flex items-center gap-1">
                  <Input readOnly={!writable} autoFocus aria-label={t("calendar.link.input")} data-testid="calendar-meeting" type="url" autoComplete="off" spellCheck={false}
                    aria-invalid={badLink} value={draft.meetingUrl ?? legacy?.href ?? ""} placeholder="https://"
                    onChange={(e) => set({ meetingUrl: e.target.value || null, ...(legacy && { location: null }) }, false)}
                    onBlur={finish} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); finish(); change(null); } }} />
                  {writable && (draft.meetingUrl || legacy) && <CloseButton label={t("calendar.link.remove")} onClick={() => set({ meetingUrl: null, ...(legacy && { location: null }) })} />}
                </div>
                {badLink && <p role="alert" className="text-xs text-destructive">{t("calendar.link.invalid")}</p>}
              </>, (manual || legacy) && !badLink && <MeetingActions link={(manual ?? legacy)!} />)}
            {active === "meeting" && (google || graph) && <p className="px-2 pb-2 text-xs text-muted-foreground">
              {t(home?.simulated ? "calendar.demoConferencing" : "calendar.providerConferencing")}
            </p>}
            {show("place") && group("place", <MapPin aria-hidden className={glyph} />,
              active === "place" ? t("calendar.field.location") : draft.location && !legacy ? draft.location : <span className="text-muted-foreground">{t("calendar.field.addLocation")}</span>,
              <>
                <Input readOnly={!writable} autoFocus aria-label={t("calendar.field.location")} value={draft.location ?? ""} onChange={(e) => set({ location: e.target.value }, false)}
                  onBlur={finish} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); finish(); change(null); } }} className="h-8" data-testid="calendar-location" />
                {writable && legacy && <Button variant="ghost" size="sm" onClick={() => set({ location: null, meetingUrl: legacy.href })}>{t("calendar.link.move")}</Button>}
              </>)}
            <div>
              {show("guests") && guestsShown && sender !== null && group("guests", <Users aria-hidden className={glyph} />,
                active === "guests" ? t("calendar.field.guests") : guestNames ? <>
                  <span className="line-clamp-2">{guestNames}{participants.length > 2 && ` +${participants.length - 2}`}</span>
                  {answers && <span className="block text-xs text-muted-foreground" data-testid="calendar-guest-summary">{answers}</span>}
                </> : <span className="text-muted-foreground">{t("calendar.field.addGuests")}</span>,
                <>
                  <Guests id={`${headingId}-guests`} onInvalid={(entry) => useEventForm.setState({ invalidGuest: entry })} simulated={home?.simulated} draft={draft} event={event} accountId={sender} onChange={(guests, commit) => set({ guests }, commit)} />
                  {guestError && <p role="alert" className="wrap-anywhere text-xs text-destructive">{t("compose.strip.invalid", { entry: guestError })}</p>}
                  {/* what's done now and then comes after the answers and the field */}
                  {!!draft.guests?.length && <div className="-ml-2 flex flex-wrap items-center gap-x-1 pt-0.5"><GuestRoles all={draft.guests} onChange={(guests) => set({ guests })} />{guestMail}</div>}
                </>                )}
              {event?.organizer && !organizerInFooter && (!guestsShown || !sender || !participants.length || active === "guests") && <p className="pb-1 pl-7 text-xs text-muted-foreground wrap-anywhere">{t("calendar.details.organizer")} · {event.organizer}</p>}
              {!guestsShown && !!event?.attendees.length && <ul aria-label={t("calendar.invites.answers")} className="pl-7 text-sm">
                {event.attendees.map((g) => <li key={g.email} className="flex justify-between gap-2 py-1">
                  <span className="truncate">{g.name || g.email}</span>
                  <span>{g.optional && t("calendar.field.optional") + " · "}{t(`calendar.invites.answer.${g.answer === "unknown" ? "needsAction" : g.answer}`)}</span>
                </li>)}
              </ul>}
              {show("notes") && group("notes", <NotepadText aria-hidden className={glyph} />,
                active === "notes" && draft.notes ? t("calendar.field.notes") : draft.notes ? <span className="block truncate">{draft.notes}</span> : <span className="text-muted-foreground">{t("calendar.field.addNotes")}</span>,
                <Textarea readOnly={!writable} autoFocus aria-label={t("calendar.field.notes")} value={draft.notes ?? ""} onChange={(e) => set({ notes: e.target.value }, false)}
                  onBlur={finish} rows={3} data-testid="calendar-notes" />)}
            </div>
            {hasExtras && <div className="-mx-2 flex items-center gap-px">
              <Button variant="ghost" size="sm" data-testid="calendar-add-details" aria-expanded={!!extra}
                className="h-8 min-w-0 flex-1 justify-start gap-3 px-2 text-muted-foreground [@media(max-height:760px)]:h-7"
                disabled={detailsDisabled} onClick={() => { expansion.expand(); useEventForm.setState({ extra: !extra }); }}>
                <Plus aria-hidden className={cn(glyph, extra && "rotate-45")} />
                {t(extra ? "calendar.lessDetails" : "calendar.moreDetails")}
              </Button>
              {!extra && <>
                {shortcutFor("meeting", t("calendar.link.add"), <MeetingMark link={null} />)}
                {shortcutFor("place", t("calendar.field.addLocation"), <MapPin aria-hidden />)}
                {shortcutFor("guests", t("calendar.field.addGuests"), <Users aria-hidden />)}
                {shortcutFor("notes", t("calendar.field.addNotes"), <NotepadText aria-hidden />)}
              </>}
            </div>}
          </div>
          {tooLong && <p className="text-xs text-destructive" role="alert">{t("calendar.link.tooLong")}</p>}
          {shortcut && <div className="flex min-h-8 shrink-0 items-center gap-3 text-sm">
            <AlarmClock aria-hidden className={glyph} /><span aria-hidden className="min-w-0 flex-1">{t("calendar.field.alert")}</span>
            {reminders(headingId + "-reminder", true)}
          </div>}
          {group("options", <RepeatIcon aria-hidden className={glyph} />,
            active !== "options" && schedule.length ? <span className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3">
              {schedule.map(([label, value]) => <span key={label} className="contents"><span className="text-muted-foreground">{t(label)}</span><span className="truncate" title={value!}>{value}</span></span>)}
            </span> : <span className="text-muted-foreground">{t(shortcut ? "calendar.repeatAndAvailability" : "calendar.details.options")}</span>,
              <div className={cn(fieldGrid, "gap-y-0.5 py-0.5")}>
                <Field label={t("calendar.field.repeat")}>
                  {(id) => <Repeat id={id} draft={draft} rule={event?.rrule ?? null} save={stage} finish={finish} writable={writable} />}
                </Field>
                <Field label={t("calendar.field.alert")}>{(id) => reminders(id)}</Field>
                <Field label={t("calendar.field.showAs")}>
                  {(id) => <Choice id={id} label={t("calendar.field.showAs")} value={draft.busy === false ? "free" : local ? protection.kind : "busy"} disabled={!writable}
                    testId="calendar-busy" onChange={(v) => set({ busy: v !== "free", protection: v === "free" || !local ? null : { ...protection, kind: v } })}
                    options={(["busy", "free", "focus", "away"] as const).filter((v) => local || v === "busy" || v === "free").map((value) => ({ value, label: t(`calendar.field.${value}`) }))} />}
                </Field>
                {local && draft.busy !== false && !draft.allDay && <>
                  {(["before", "after"] as const).map((side) => <Field key={side} label={t(`calendar.block.${side}`)}>
                    {(id) => <Choice id={id} testId={`calendar-buffer-${side}`} label={t(`calendar.block.${side}`)} value={String(protection[side])} disabled={!writable}
                      options={[0, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240].map((n) => ({ value: String(n), label: n ? durationLabel(n) : t("calendar.findNoBuffer") }))}
                      onChange={(v) => set({ protection: { ...protection, [side]: Number(v) } })} />}
                  </Field>)}
                </>}
                {!graph && <Field label={t("calendar.field.visibility")}>
                  {(id) => <Choice id={id} label={t("calendar.field.visibility")} value={draft.visibility ?? "default"} disabled={!writable}
                    testId="calendar-visibility" onChange={(visibility) => set({ visibility })}
                    options={([ "default", "private", "public", "confidential" ] as const).map((value) => ({ value, label: t(`calendar.visibility.${value}`) }))} />}
                </Field>}
                {local && draft.busy !== false && !draft.allDay && <>
                  {(protection.before > 0 || protection.after > 0) && <p className="col-start-2 text-xs text-muted-foreground">{t("calendar.buffersHint")}</p>}
                  {protection.before > 0 && <label className="col-start-2 flex items-center gap-2 text-xs">
                    <Checkbox checked={protection.departure} onCheckedChange={(departure) => set({ protection: { ...protection, departure } })} />
                    {t("calendar.departure")}
                  </label>}
                </>}
                {local && (protection.kind !== "busy" || protection.before > 0 || protection.after > 0) && <p className="col-start-2 text-xs text-muted-foreground">{t("calendar.privateBlock")}</p>}
                {!google && !graph && draft.visibility && draft.visibility !== "default" && <p className="col-start-2 text-xs text-muted-foreground">{t("calendar.field.localVisibility")}</p>}
              </div>
          )}
        </>}
        {home?.simulated && <p className="mt-2 text-xs text-muted-foreground" data-testid="calendar-simulated">{t("calendar.demo.offline")}</p>}
        {event && !writable && home?.writable && provider && <p className="text-xs text-muted-foreground" data-testid="calendar-provider-readonly">{t(event.meeting ? "calendar.providerMeeting" : "calendar.providerReadonly", { provider })}</p>}
        {draft.notes && active !== "notes" && <DocumentLinks notes={draft.notes} />}
        {event && local && !editing.recurring && !scopeAsk && !invalid && <ProtectTime
          key={JSON.stringify([event.id, event.start, event.end, event.protection?.kind])} event={event} calendars={calendars} />}
        {event && (graph || google) && !home?.simulated && !scopeAsk && !invalid && <TeamTime
          key={JSON.stringify([event.id, event.organizerRevision, event.start, event.end])} event={event} google={google}
          renderStart={(time, onChange, complete, onCompleteChange, disabled) => <When
            id="team-start" testId="calendar-team-start" label={t("calendar.field.starts")}
            {...{ time, onChange, complete, onCompleteChange, disabled }} />} />}
        {!guestsShown && guestMail}
        {event?.sourceThreadId != null && (
          <button type="button" className="flex items-center gap-2 self-start rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring" onClick={() => openThreadFromCalendar(event.sourceThreadId!)} data-testid="calendar-source">
            <Mail aria-hidden className="size-[1.15em]" />
            {t("calendar.field.fromEmail")}
          </button>
        )}
      </div>
      {writable && !deciding && !scopeAsk && (
        <div className="flex max-h-[30dvh] shrink-0 items-center gap-2 overflow-auto border-t border-hairline px-4 py-2">
          {inviteState ? <p className="mr-auto min-w-0 wrap-anywhere text-xs text-muted-foreground" data-testid="calendar-invites" data-state={inviteState} role={inviteState === "failed" || inviteState === "uncertain" || inviteState === "partial" ? "alert" : "status"}>
            {inviteState === "sent" ? t("calendar.invites.state.sent", { from: event?.invites?.from ?? "" }) : t(`calendar.invites.state.${inviteState}`)}
          </p> : <p className="mr-auto min-w-0 text-xs text-muted-foreground">{event && t("calendar.autosaves")}</p>}
          {sendable && (
          <Button size="sm" disabled={invalidChange || incompleteGuest || !!scopeAsk || deciding || sending || (!event && !draft.title.trim())}
            // Keep the chip field expanded until click. Send saves it, a cancelled press leaves it focused.
            data-testid="calendar-send-invites" onMouseDown={(e) => e.preventDefault()} onClick={() => void sendInvites()}>
            {t(inviteState === "changed" ? "calendar.invites.sendUpdate" : inviteState === "unsent" ? "calendar.invites.send" : "calendar.invites.sendAgain")}
          </Button>)}
          <Button size="sm" variant={event || sendable ? "outline" : "default"} disabled={invalidChange || sending || (!event && !draft.title.trim())}
            data-testid="calendar-keep" onMouseDown={(e) => e.preventDefault()} onClick={keep}>{event ? t("calendar.done") : t("calendar.addEvent")}</Button>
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
  const messageId = event?.sourceMessageId ?? draft.sourceMessageId;
  const told = new Set(event?.invites?.sentTo);
  const answers = new Map((event?.attendees ?? []).filter((a) => simulated || told.has(a.email.toLowerCase())).map((a) => [a.email.toLowerCase(), a]));
  const all = draft.guests ?? [];
  const listed = all.filter((g) => answers.has(g.email.toLowerCase()));
  const added = all.filter((g) => !answers.has(g.email.toLowerCase()));
  const [text, setText] = useState(() => formatAddressList(added.map((g) => ({ name: g.name ?? "", email: g.email }))));
  // Chips report their own errors. A partially typed address must also block delivery.
  useLayoutEffect(() => {
    const incompleteGuest = firstInvalid(text) !== null;
    if (!!useEventForm.getState().incompleteGuest !== incompleteGuest) useEventForm.setState({ incompleteGuest });
  }, [text]);
  // the guests as saved come back (in lower case, the organizer left out): the field shows them, unless it says the same
  const kept = JSON.stringify(added.map(({ email, name }) => ({ email, name })));
  useEffect(() => {
    setText((was) => (JSON.stringify(guestsOf(was)) === kept ? was : formatAddressList((JSON.parse(kept) as CalendarGuest[]).map((g) => ({ name: g.name ?? "", email: g.email })))));
  }, [kept]);
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5" data-testid="calendar-guests">
      {listed.length > 0 && (
        <ul className="flex max-h-28 flex-col gap-px overflow-y-auto" aria-label={t("calendar.invites.answers")} data-testid="calendar-guest-answers">
          {listed.map((g) => {
            const answer = answers.get(g.email.toLowerCase())!.answer;
            return (
              <li key={g.email} className="group/guest flex min-h-6 min-w-0 shrink-0 items-center gap-1.5 text-sm">
                <span className="min-w-0 flex-1 wrap-anywhere py-0.5" title={g.email}>{g.name || g.email}{g.optional && " · " + t("calendar.field.optional")}</span>
                <span className={cn("shrink-0", answer === "accepted" ? "text-foreground" : "text-muted-foreground")}>{t(`calendar.invites.answer.${answer === "unknown" ? "needsAction" : answer}`)}</span>
                <CloseButton size="sm" className="pointer-fine:opacity-0 pointer-fine:group-hover/guest:opacity-100 pointer-fine:focus-reveal:opacity-100" label={t("calendar.invites.remove", { name: g.name || g.email })} onClick={() => onChange(all.filter((x) => x !== g), true)} />
              </li>
            );
          })}
        </ul>
      )}
      <div
        // the filled field its neighbours are (Input's look), the chips and the caret inside it
        className="flex min-h-8 min-w-0 items-center rounded-lg border border-input bg-background px-2.5 transition-colors hover:border-ring focus-within:border-ring focus-within:ring-1 focus-within:ring-ring"
        // a saved event's guests are saved when the field is left (each chip isn't a save of its own)
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null) && !useEventForm.getState().deferScope && event) void saveEditing();
        }}
      >
        <RecipientInput
          id={id}
          autoFocus={!listed.length}
          testId="calendar-guests-input"
          inputLabel={t(listed.length ? "calendar.field.guestsMore" : "calendar.field.guestsPlaceholder")}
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
      {!all.length && !text.trim() && messageId != null && <SenderGuest messageId={messageId} threadId={event?.sourceThreadId}
        add={(guest) => onChange([guest], true)} />}
    </div>
  );
}

function GuestRoles({ all, onChange }: { all: CalendarGuest[]; onChange: (guests: CalendarGuest[]) => void }) {
  const optionalCount = all.filter((g) => g.optional).length;
  return (
    <Popover>
      <PopoverTrigger render={<Button size="sm" variant="ghost" className="h-7 text-xs text-muted-foreground" data-testid="calendar-roles" />}
        onKeyDown={(e) => {
          // The trigger can still have focus while the popup is opening.
          if (e.currentTarget.getAttribute("aria-expanded") === "true" && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) e.stopPropagation();
        }}>
        {t("calendar.field.optionalGuests")}{optionalCount > 0 && ` · ${optionalCount}`}
      </PopoverTrigger>
      <PopoverContent align="start" onKeyDown={(e) => { if (e.key !== "Escape") e.stopPropagation(); }} className="flex max-h-72 w-72 flex-col gap-2 overflow-y-auto p-3 text-sm">
        <h3 className="font-medium">{t("calendar.field.optionalGuests")}</h3>
        {all.map((g, i) => <label key={i} className="flex min-w-0 items-center gap-2">
          <Checkbox checked={!!g.optional} aria-label={t("calendar.field.optionalFor", { name: g.name || g.email })}
            onCheckedChange={(optional) => onChange(all.map((a) => a !== g ? a : { email: g.email, name: g.name, ...(optional && { optional: true }) }))} />
          <span className="truncate" title={g.email}>{g.name || g.email}</span>
        </label>)}
      </PopoverContent>
    </Popover>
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



