// Plans 491, 531. The event's card: a line for each thing, changed in place, one at a time, in the same autosave session.
import { draftOf, onlyMoved, strandedIn } from "@terno/client/calendar/editing";
import { endBeforeStart } from "@terno/client/calendar/draft";
import { dayShort, eventWhen } from "@terno/client/calendar/format";
import { CALENDAR_NOTES_MAX, calendarDescription, type CalendarEventDraft } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { AlarmClock, CalendarDays, Mail, NotepadText, Repeat, Users } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { useApp } from "~/state/app";
import { GuestAnswers, GuestRoles, Guests, GuestsText } from "./card-guests";
import { CardCalendar, CardHead, CardMenu, CardTitle, PlainTitle } from "./card-head";
import { CARD_LINE, CardLine, LineIcon, LineSwap, LineText } from "./card-line";
import { ReadLines, SecondCall } from "./card-lines-read";
import { NotesFields } from "./card-notes";
import { ScheduleFields } from "./card-options";
import { CardQuestions } from "./card-questions";
import { deviceZone, WhenFields, WhenLine } from "./card-when";
import { WhereAction, WhereFields, whereIcon, whereOf, WhereText } from "./card-where";
import { emailGuests } from "./event-actions";
import { guestAddresses } from "./sender-guest";
import { EventConflict } from "./event-conflict";
import { STILL } from "./disclosure";
import { EventPopover, useEventExpansion, type EventOrigin } from "./event-popover";
import { When } from "./event-when";
import { openThreadFromCalendar } from "./from-mail";
import { Reminders, reminderSummary, scheduleIcon, scheduleSummary } from "./scheduling";
import { deleteEditing, edit, leaveEditing, saveEditing, sendInvites, useEditing, useEventForm, useScopedCalendars, watchInvites, type EventSection } from "./state";
import { useSuggestion } from "./suggested";
import { ProtectTime, TeamTime } from "./team-time";
import { useEventDestinations } from "./use-event-destinations";

export function Inspector({ restored, origin }: { restored?: number; origin: RefObject<EventOrigin | null> }) {
  const editing = useEditing((s) => s.editing);
  const scopeAsk = useEditing((s) => s.scopeAsk);
  const calendars = useScopedCalendars();
  const suggestion = useSuggestion(editing);
  const accounts = useApp((s) => s.accounts);
  const invited = editing?.event?.invites && editing.event.invites.state !== "unsent" ? editing.event.calendarId : undefined;
  const { destinations, items, guestCalendars } = useEventDestinations(calendars, accounts, editing?.draft, invited);
  const expansion = useEventExpansion();
  // one line closes as another opens: a key's opening is at once for both (plan 460), a click's moves both
  const [keyed, setKeyed] = useState(true);
  const titleRef = useRef<HTMLInputElement>(null);
  const editRef = useRef<HTMLButtonElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const optionsRef = useRef<HTMLButtonElement>(null);
  const headingId = useId();
  const { section, deciding, invalidGuest, incompleteGuest, sending, titleNeeded } = useEventForm();
  const [complete, setComplete] = useState({ start: true, end: true });
  const ops = editing?.event?.invites?.ops.join(" ") ?? "";
  useEffect(() => watchInvites(ops ? ops.split(" ") : []), [ops]);
  const first = () => titleRef.current ?? editRef.current ?? expansion.popup.current?.querySelector<HTMLElement>("[data-testid=calendar-inspector-close]") ?? null;
  useEffect(() => {
    setComplete({ start: true, end: true });
    if (editing?.keyboard && !editing.fresh) first()?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing?.session]);
  if (!editing) return null;
  const { draft, event } = editing;
  const writable = event ? event.writable : true;
  const here = () => useEditing.getState().editing?.session === editing.session;
  // A new event is kept by Return, Add event or a click away, never by a field losing focus (plan 529)
  const autosave = () => {
    if (event && !useEventForm.getState().deferScope) void saveEditing();
  };
  const set = (patch: Partial<CalendarEventDraft>, commit = true) => {
    edit(patch);
    if (commit && !deciding) autosave();
  };
  const stage = (patch: Partial<CalendarEventDraft>) => { if (here()) edit(patch); };
  const finish = () => { if (!useEventForm.getState().deciding && here()) autosave(); };

  // stages 2–3: an event in a provider's calendar names where else it lives
  const home = calendars.find((c) => c.id === draft.calendarId);
  const google = home?.source === "google";
  const graph = home?.source === "graph";
  const local = home?.source === "local" || home?.simulated === true;
  const provider = google ? t("calendar.provider.google") : graph ? t("calendar.provider.outlook") : null;
  const sender = home?.accountId ?? null;
  // stage 6: guests on an event of the user's own in a plain IMAP account's calendar (a new one: by its calendar's account)
  const guestsShown = writable && sender !== null && (event ? event.canInvite : guestCalendars.has(draft.calendarId));
  const guestsChanged = !!event && (event.invites?.state === "sent" || scopeAsk?.action === "save") &&
    JSON.stringify(draft.guests ?? []) !== JSON.stringify(draftOf(event).guests ?? []);
  // A guest can still be in the input. Keep the same footer across blur and the resulting save.
  const canSend = guestsShown && home?.source === "local" && !home.simulated;
  const organizer = canSend && accounts.find((a) => a.id === sender)?.email.toLowerCase();
  const hasRecipients = canSend && draft.guests?.some((g) => g.email.toLowerCase() !== organizer);
  const savedState = event?.invites?.state;
  const inviteState = canSend && savedState === "sent" && guestsChanged ? "changed" :
    savedState === "unsent" || !savedState ? (hasRecipients ? "unsent" : null) : savedState;
  const sendable = canSend && (inviteState === "unsent" || inviteState === "changed" || event?.invites?.again);

  const invalid = endBeforeStart(draft);
  const incomplete = !draft.allDay && !(complete.start && complete.end);
  const guestError = guestsShown && invalidGuest;
  const where = whereOf(draft, event);
  const tooLong = (calendarDescription(draft)?.length ?? 0) > CALENDAR_NOTES_MAX;
  const blocked = incomplete || invalid || !!guestError || where.badLink || tooLong;
  const active = where.badLink ? "where" : section;
  // a time read from the title shows where the time is, until it's taken or the fields are open
  const shown = suggestion && active !== "when" ? { ...draft, ...suggestion } : draft;
  const locked = !!scopeAsk && (scopeAsk.action !== "save" || onlyMoved(editing) || !!scopeAsk.saving);
  const change = (next: EventSection | null) => {
    // what's typed is put right before its line closes; an event that came with a wrong end still opens every line
    const unfinished = writable && (active === "when" ? incomplete || invalid : active === "guests" ? !!guestError : where.badLink);
    if (locked || unfinished) return;
    if (next) expansion.expand();
    // a repeating event's reminders are saved once, when their line closes
    if (section === "reminders") finish();
    useEventForm.setState({ section: next });
  };
  const keep = () => {
    useEventForm.setState({ deciding: false });
    void leaveEditing(true);
  };
  const untitled = titleNeeded && sendable && !blocked && !draft.title.trim();
  const line = (name: EventSection) => ({
    testId: name === "options" ? "calendar-options" : `calendar-section-${name}`,
    open: active === name, disabled: locked, onOpenChange: (open: boolean) => change(open ? name : null),
  });

  const participants = draft.guests ?? event?.attendees ?? [];
  const answers = event && (home?.simulated || inviteState === "sent" || inviteState === "changed" || !guestsShown) ? event.attendees : null;
  const team = event && (graph || google) && !home?.simulated && !scopeAsk && !invalid && <TeamTime
    key={JSON.stringify([event.id, event.organizerRevision, event.start, event.end])} event={event} google={google}
    renderStart={(time, onChange, done, onCompleteChange, disabled) => <When id="team-start" testId="calendar-team-start" label={t("calendar.field.starts")}
      {...{ time, onChange, complete: done, onCompleteChange, disabled }} />} />;
  const schedule = scheduleSummary(draft, event?.rrule ?? null, { local, graph });
  const reminders = reminderSummary(draft);
  const to = event && sender !== null && !invalidGuest ? guestAddresses(participants, accounts) : [];
  const read = !writable && event && !strandedIn(editing);
  const still = editing.byKey !== false || editing.session === restored;
  return (
    <EventPopover editing={editing} expansion={expansion} origin={origin} still={still} labelledBy={headingId} initialFocus={first}>
      <CardHead key={`head-${editing.session}`}
        menu={(writable || to.length > 0) && <CardMenu ref={moreRef}
          options={writable && !read ? () => {
            change("options");
            requestAnimationFrame(() => optionsRef.current?.focus({ preventScroll: true }));
          } : undefined}
          email={to.length > 0 ? (details) => {
            const when = eventWhen(draft);
            emailGuests(sender!, draft.title, to, details ? [when.date, draft.allDay ? when.time : when.time + " · " + deviceZone(), when.scheduled, draft.location].filter(Boolean).join("\n") : undefined);
          } : undefined}
          remove={event && writable ? () => { expansion.expand(); void deleteEditing(); } : undefined} />}
        calendar={<CardCalendar value={draft.calendarId} home={home} destinations={destinations} items={items} locked={invited !== undefined} writable={writable}
          onChange={(id) => set({ calendarId: id, ...(!event && !guestCalendars.has(id) && { guests: undefined }) })} />}>
        {read ? <PlainTitle id={headingId} title={draft.title} />
          : <CardTitle id={headingId} editing={editing} writable={writable} blocked={blocked} suggestion={suggestion} inputRef={titleRef} editRef={editRef} set={set} finish={finish} />}
      </CardHead>
      <div key={editing.session} ref={expansion.body} data-testid="calendar-inspector-body"
        onKeyDownCapture={() => setKeyed(true)} onClickCapture={(e) => setKeyed(e.detail === 0)}
        className={cn(keyed && STILL, "flex min-h-0 flex-col overflow-y-auto px-2 pb-2 [overflow-anchor:none]", !still && "transition-opacity duration-fast ease-motion starting:opacity-80")}>
        <CardQuestions editing={editing} provider={provider} guestsChanged={guestsChanged} blocked={blocked} keep={keep} />
        {read ? <ReadLines event={event} draft={draft} simulated={home?.simulated} open={section} change={change} team={team} /> : <>
          {suggestion && <Button size="sm" variant="outline" data-quick-entry="" className="mx-2 mb-1.5 h-auto shrink-0 justify-start py-1.5 text-start whitespace-normal"
            onMouseDown={(e) => e.preventDefault()} onClick={() => set(suggestion)}>
            <CalendarDays /><span>{t("calendar.suggestWhen")}{suggestion.location && " · " + suggestion.location}
              <span className="block text-xs font-normal text-muted-foreground">{t("calendar.quickKeys")}</span>
            </span>
          </Button>}
          {writable && (!scopeAsk || scopeAsk.action === "save") && !invalid && !incomplete && <EventConflict key={editing.session} draft={shown} calendars={calendars} id={event?.id} occurrence={editing.occurrenceKey} />}
          <WhenLine {...line("when")} when={eventWhen(shown, dayShort)} suggested={shown !== draft}>
            <WhenFields draft={draft} writable={writable} complete={complete} setComplete={(patch) => setComplete((was) => ({ ...was, ...patch }))} set={set} stage={stage} finish={finish} />
          </WhenLine>
          {(schedule || active === "options") && <CardLine {...line("options")} ref={optionsRef} icon={<LineIcon icon={schedule ? scheduleIcon(draft, event?.rrule ?? null) : Repeat} />}
            onOpenChange={(open) => {
              change(open ? "options" : null);
              // with nothing set the line goes as it closes: back to what opened it
              if (!open && !schedule) moreRef.current?.focus({ preventScroll: true });
            }}
            text={<LineText title={schedule} empty={!schedule}>{schedule || t("calendar.repeatAndAvailability")}</LineText>}>
            <ScheduleFields draft={draft} rule={event?.rrule ?? null} writable={writable} local={local} google={google} graph={graph} set={set} stage={stage} finish={finish} />
            {event && local && !editing.recurring && !scopeAsk && !invalid && <ProtectTime
              key={JSON.stringify([event.id, event.start, event.end, event.protection?.kind])} event={event} calendars={calendars} />}
          </CardLine>}
          <CardLine {...line("where")} icon={whereIcon(where)} text={<WhereText where={where} simulated={home?.simulated} />}
            action={<WhereAction where={where} simulated={home?.simulated} copy={active === "where"} />}>
            <WhereFields where={where} draft={draft} writable={writable} set={set} save={finish} done={() => change(null)}
              hint={google || graph ? t(home?.simulated ? "calendar.demoConferencing" : "calendar.providerConferencing") : null} />
          </CardLine>
          {where.second && active !== "where" && <SecondCall where={where} />}
          {(guestsShown || participants.length > 0 || team || event?.organizer) && <CardLine {...line("guests")} keepMounted={!!team} icon={<LineIcon icon={Users} />}
            text={<GuestsText open={active === "guests"} guests={participants} attendees={answers} organizer={guestsShown || team ? null : event?.organizer}
              // Outlook's are only looked up here, not added
              empty={guestsShown || event?.organizerRevision ? undefined : t("calendar.team")} />}>
            {guestsShown ? <>
              <Guests id={`${headingId}-guests`} onInvalid={(entry) => useEventForm.setState({ invalidGuest: entry })} simulated={home?.simulated} draft={draft} event={event} accountId={sender} onChange={(guests, commit) => set({ guests }, commit)} />
              {guestError && <p role="alert" className="wrap-anywhere text-xs text-destructive">{t("compose.strip.invalid", { entry: guestError })}</p>}
              {/* what's done now and then comes after the answers and the field */}
              {!!draft.guests?.length && <div className="-ml-2.5 pt-0.5"><GuestRoles all={draft.guests} onChange={(guests) => set({ guests })} /></div>}
              {event?.organizer && !(inviteState === "sent" && event.invites?.from?.toLowerCase() === event.organizer.toLowerCase()) && <p className="pt-1 text-xs text-muted-foreground wrap-anywhere">{t("calendar.details.organizer")} · {event.organizer}</p>}
            </> : <GuestAnswers attendees={event?.attendees ?? []} organizer={event?.organizer} />}
            {team}
            {home?.simulated && <p className="pt-1 text-xs text-muted-foreground" data-testid="calendar-simulated">{t("calendar.demo.offline")}</p>}
          </CardLine>}
          <CardLine {...line("reminders")} icon={<LineIcon icon={AlarmClock} />}
            text={reminders ? <LineText title={reminders.all.join(", ")} more={reminders.more}>{reminders.first}</LineText> : <LineText empty>{t("calendar.alert.add")}</LineText>}>
            <Reminders key={draft.calendarId} draft={draft} writable={writable} google={google} graph={graph} save={(patch) => { if (here()) set(patch, !editing.recurring); }} />
          </CardLine>
          <CardLine {...line("notes")} icon={<LineIcon icon={NotepadText} />}
            text={<LineSwap open={active === "notes"} title={t("calendar.field.notes")}><LineText empty={!draft.notes}>{draft.notes || t("calendar.field.addNotes")}</LineText></LineSwap>}>
            <NotesFields notes={draft.notes ?? ""} writable={writable} onChange={(notes) => set({ notes }, false)} finish={finish} />
          </CardLine>
          {tooLong && <p className="px-2 pt-1 text-xs text-destructive" role="alert">{t("calendar.link.tooLong")}</p>}
        </>}
        {event?.sourceThreadId != null && <button type="button" data-testid="calendar-source" onClick={() => openThreadFromCalendar(event.sourceThreadId!)}
          className={cn(CARD_LINE, "flex-none cursor-pointer outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring")}>
          <LineIcon icon={Mail} />{t("calendar.field.fromEmail")}
        </button>}
        {event && !writable && home?.writable && provider && <p className="px-2 pt-1 text-xs text-muted-foreground" data-testid="calendar-provider-readonly">{t(event.meeting ? "calendar.providerMeeting" : "calendar.providerReadonly", { provider })}</p>}
      </div>
      {writable && !deciding && !scopeAsk && (!event || inviteState || sendable) && (
        <div className="flex max-h-[30dvh] shrink-0 flex-wrap items-center justify-end gap-2 overflow-auto border-t border-hairline px-4 py-2">
          {untitled ? <p className="mr-auto min-w-0 flex-1 basis-32 wrap-anywhere text-xs text-destructive" role="alert" data-testid="calendar-title-needed">{t("calendar.invites.titleNeeded")}</p>
            : inviteState && <p className="mr-auto min-w-0 flex-1 basis-32 wrap-anywhere text-xs text-muted-foreground" data-testid="calendar-invites" data-state={inviteState} role={inviteState === "failed" || inviteState === "uncertain" || inviteState === "partial" ? "alert" : "status"}>
            {inviteState === "sent" ? t("calendar.invites.state.sent", { from: event?.invites?.from ?? "" }) : t(`calendar.invites.state.${inviteState}`)}
          </p>}
          {sendable && <Button size="sm" disabled={blocked || incompleteGuest || sending}
            // Keep the chip field expanded until click. Send saves it, a cancelled press leaves it focused.
            data-testid="calendar-send-invites" onMouseDown={(e) => e.preventDefault()} onClick={() => void sendInvites()}>
            {t(inviteState === "changed" ? "calendar.invites.sendUpdate" : inviteState === "unsent" ? "calendar.invites.send" : "calendar.invites.sendAgain")}
          </Button>}
          {!event && <Button size="sm" variant={sendable ? "outline" : "default"} disabled={blocked || sending}
            data-testid="calendar-keep" onMouseDown={(e) => e.preventDefault()} onClick={keep}>{t("calendar.addEvent")}</Button>}
        </div>
      )}
    </EventPopover>
  );
}
