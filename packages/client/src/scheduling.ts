import { dateStyle, DEFAULT_MEETING_MS, type CalendarEventDraft, type CalendarInfo, type CalendarInstance, type ClashFinding, type SchedulingView, type OfferedTime, type TimeOption, zoneCity, zoneShort } from "@terno/core";
import { zonedAt } from "@terno/calendar/zoned";
import { getLocale, LOCALES, t, tIn, type LocaleId } from "@terno/i18n";
import type { Cell } from "./autosaved-list";
import { fitsOf, type Conflict, type Fit, type Stretch } from "./calendar/availability";
import { draftOf } from "./calendar/editing";
import { inScope } from "./calendar/engine";
import { dayShort, freeTimeText, spanText, timeText, weekdayShort } from "./calendar/format";
import type { RpcLike } from "./rpc";

/**
 * Plan 511: the line above an email that arranges something, for every host: what the conversation says (the backend's
 * `scheduling.read`), how its times sit among the user's events, and the one press that adds, changes or removes the event.
 * Nothing here sends anything. What a line says is `schedulingLine`'s; when one is read is the engine's.
 */
export interface SchedulingShown {
  view: SchedulingView;
  /** by the option's start; null: not read yet */
  fits: ReadonlyMap<number, Fit> | null;
}
export interface SchedulingState {
  byThread: ReadonlyMap<number, SchedulingShown>;
  /** conversations whose press is on its way: the line takes no other until it settles */
  busy: ReadonlySet<number>;
  /**
   * Conversations being read again after their messages changed: what shows may be an older message's, and takes no press
   * (plan 515). "ai": the account's AI is reading it, which takes a moment worth saying, with a line or before the first
   * (plan 523).
   */
  reading: ReadonlyMap<number, "messages" | "ai">;
}
export const NO_SCHEDULING: SchedulingState = { byThread: new Map(), busy: new Set(), reading: new Map() };

/** what an option takes of the day: the mail's own length, or the app's word for one that says none */
export const spanOf = (o: TimeOption): Stretch => ({ startMs: o.startMs, endMs: o.endMs ?? o.startMs + DEFAULT_MEETING_MS });

/** what it would take as the event it becomes: a change that says no length keeps the event's */
export function spanIn({ kind, event }: Pick<SchedulingView, "kind" | "event">, o: TimeOption): Stretch {
  const kept = kind === "moved" && event && !event.allDay && o.endMs === null ? event.endMs - event.startMs : null;
  return kept === null ? spanOf(o) : { startMs: o.startMs, endMs: o.startMs + kept };
}

// ───────────────────────────── what it says ─────────────────────────────

export interface SchedulingRow {
  option: TimeOption;
  when: string;
  /** the mail gave another zone's clock: this one is the reader's */
  elsewhere: string | null;
  status: string | null;
  inTheWay: boolean;
  /** plan 523: the event already in the calendar that this time seems to be: opened, and only added again on purpose */
  opens: SchedulingOpens | null;
}
export type SchedulingAction = "add" | "suggest" | "update" | "remove" | "reply" | "open";
/** what Open opens: the line's own event, or one of a row's already in the calendar that looks like it */
export interface SchedulingOpens {
  id: number;
  startMs: number;
}
export interface SchedulingLine {
  kind: SchedulingView["kind"];
  /** before the time: "In your calendar", "Cancelled" */
  lead: string | null;
  rows: SchedulingRow[];
  /** after it: "was Thu, 3:00 PM" */
  note: string | null;
  /** at most two, the likeliest first; of several times each row has its own (`each`) */
  actions: SchedulingAction[];
  /** what each of several times does; null: there's one, or the event isn't one a press may change */
  each: "add" | "update" | null;
  /** plan 514: the sender's words, when the time can be read another way: Add and Update open it to check first */
  quote: string | null;
  /** the line's own event */
  opens: SchedulingOpens | null;
}

/** "Thu, Oct 29, 3:00 PM", with its end when the mail says one; "between 2:00 and 5:00 PM" for any time in it */
export function optionWhen(o: TimeOption): string {
  const day = dayShort(o.startMs);
  if (o.window && o.endMs !== null) return t("scheduling.between", { day, from: timeText(o.startMs), to: timeText(o.endMs) });
  return t("scheduling.when", { day, time: o.endMs === null ? timeText(o.startMs) : spanText({ startMs: o.startMs, endMs: o.endMs, allDay: false }) });
}
const eventWhen = (e: { startMs: number; endMs: number; allDay: boolean }) => (e.allDay ? dayShort(e.startMs + new Date(e.startMs).getTimezoneOffset() * 60_000) : t("scheduling.when", { day: dayShort(e.startMs), time: spanText(e) }));

/** The time as the mail says it, on its own clock: "3:00 PM GMT". */
function timeThere(at: number, zone: string): string {
  const { tag, time } = dateStyle(getLocale());
  const there = zoneShort(zone, at, getLocale());
  return `${new Intl.DateTimeFormat(tag, { ...time, timeZone: zone }).format(at)} ${"name" in there ? there.name : t("scheduling.zone", { city: there.city })}`;
}

/** the old time beside the new one: the weekday is enough in the same week */
const whenBefore = (e: { startMs: number; endMs: number; allDay: boolean }, next: number) =>
  e.allDay || Math.abs(next - e.startMs) >= 6 * 86_400_000 ? eventWhen({ ...e, endMs: e.startMs }) : t("scheduling.when", { day: weekdayShort(e.startMs), time: timeText(e.startMs) });

/** words any meeting's title, place or mail has, and days and months: they tell no meeting from another (plan 516) */
const MINOR = new Set([
  ..."meeting meet call with chat catch sync about your from the and for you appointment reminder confirmed confirmation reservation booking booked today tonight tomorrow office room time week new quick fwd".split(" "),
  // where many meetings are: a room's own name or number is what tells them apart (Astra's review)
  ..."conference floor building street avenue suite hall online virtual zoom teams google piso edificio calle avenida planta".split(" "),
  ..."reunion llamada cita para sobre con que del los las una por recordatorio confirmada confirmado confirmacion reserva hoy manana noche oficina sala hora semana".split(" "),
  ..."monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december".split(" "),
  ..."lunes martes miercoles jueves viernes sabado domingo enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre".split(" "),
]);
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/’/g, "'");
const wordsOf = (s: string) => new Set(plain(s).match(/\p{L}{3,}/gu)?.filter((w) => !MINOR.has(w)));
/** a last name is evidence only whole: "Smith-Jones" isn't a call with Bob Smith (Astra's review) */
const named = (s: string, name: string) => !MINOR.has(plain(name)) && (plain(s).match(/\p{L}[\p{L}'-]*/gu) ?? []).some((w) => w.replace(/'s$/, "") === plain(name));
/**
 * Plan 514: an event at the same time that seems to be this one, put in by hand or from the calendar itself ("Dinner with
 * Ana"): its title or place shares a word with the email's title, its place or the other person's first name. Plan 516:
 * whichever of the events in the way it is, and one only; never one the user declined. Plan 523: or the name the booking is
 * under. Only ever opened, never changed.
 */
export function sameMeeting(v: Pick<SchedulingView, "title" | "person" | "place" | "name">, c: Conflict, startMs: number): CalendarInstance | null {
  if (c.protectedOnly) return null;
  const ours = wordsOf(`${v.title} ${v.place ?? ""} ${v.person?.name.split(/\s+/)[0] ?? ""}`);
  const found = c.hits.filter((h) => !h.allDay && h.startMs === startMs && h.myAnswer !== "declined" && ([...wordsOf(`${h.title} ${h.location ?? ""}`)].some((w) => ours.has(w)) || (v.name !== null && named(h.title, v.name))));
  return found.length === 1 ? found[0]! : null;
}

export function conflictText(c: Conflict, startMs: number): string {
  const title = c.first.title || t("invitation.untitled");
  if (c.protectedOnly) return t("scheduling.near", { title });
  if (c.count > 1) return t("scheduling.overlapsMore", { title, count: c.count - 1 });
  return t(!c.first.allDay && c.first.startMs === startMs ? "scheduling.sameTime" : "scheduling.overlaps", { title });
}

/** Null: nothing left to say (every time it names is past). */
export function schedulingLine({ view: v, fits }: SchedulingShown, now = Date.now()): SchedulingLine | null {
  const event = v.event;
  if (v.kind === "saved" || v.kind === "cancelled") {
    if (!event || event.endMs <= now) return null;
    const row: SchedulingRow = { option: { startMs: event.startMs, endMs: event.endMs, window: false, zone: null }, when: eventWhen(event), elsewhere: null, status: null, inTheWay: false, opens: null };
    // what the mail does to it isn't plain: it's read, and the event opened, with no press that guesses
    const opens = { id: event.id, startMs: event.startMs };
    if (v.unsure) return { kind: v.kind, lead: t("scheduling.unsure"), rows: [row], note: t("scheduling.stillSaved"), actions: ["open"], each: null, quote: null, opens };
    const reply = v.kind === "saved" && !v.answered && v.person !== null;
    return { kind: v.kind, lead: t(v.kind === "saved" ? "scheduling.saved" : "scheduling.cancelled"), rows: [row], note: v.kind === "cancelled" ? event.title || null : null, actions: v.kind === "cancelled" ? [event.plain ? "remove" : "open"] : reply ? ["reply", "open"] : ["open"], each: null, quote: null, opens };
  }
  const opens: SchedulingOpens | null = v.event && { id: v.event.id, startMs: v.event.startMs };
  const rows = v.options
    .filter((o) => (o.window ? (o.endMs ?? 0) : o.startMs) > now)
    .map((o): SchedulingRow => {
      const fit = fits?.get(o.startMs);
      // of a whole afternoon, only that it's all free is worth saying
      const busy = fit?.kind === "busy" && !o.window;
      const same = busy && !v.event ? sameMeeting(v, fit.conflict, o.startMs) : null;
      const row = { option: o, when: optionWhen(o), elsewhere: o.zone && timeThere(o.startMs, o.zone) };
      if (same) return { ...row, status: t("scheduling.already", { title: same.title || t("invitation.untitled") }), inTheWay: false, opens: { id: same.eventId, startMs: same.startMs } };
      return { ...row, status: busy ? conflictText(fit.conflict, o.startMs) : fit?.kind === "allDay" ? t("scheduling.allDay", { title: fit.event.title || t("invitation.untitled") }) : fit?.kind === "free" ? t("scheduling.free") : null, inTheWay: busy, opens: null };
    });
  if (!rows.length) return null;
  // a time they settled isn't asked again, and mail no one reads isn't answered
  const suggest = v.person !== null && !(v.kind === "agreed" && !rows[0]!.inTheWay) && !(v.kind === "moved" && v.answered);
  const each = rows.length === 1 && !rows[0]!.option.window;
  const act: SchedulingAction | null = v.kind === "moved" && event ? (!event.plain ? "open" : each ? "update" : null) : each ? "add" : null;
  // what's there already, at that time: theirs to open, not to add beside itself (plan 523), and not answered with a yes again
  const there = rows.length === 1 ? rows[0]!.opens : null;
  const both = there ? ["open" as const] : [act, suggest ? ("suggest" as const) : null].filter((a) => a !== null);
  return {
    kind: v.kind,
    lead: v.doubt === null ? null : t("scheduling.check"),
    quote: v.doubt,
    opens: opens ?? there,
    rows,
    note: v.kind === "moved" && event && rows.length === 1 ? t("scheduling.instead", { when: whenBefore(event, rows[0]!.option.startMs) }) : null,
    actions: rows.length === 1 && rows[0]!.inTheWay ? both.reverse() : both,
    each: rows.length === 1 ? null : v.kind === "moved" && event ? (event.plain ? "update" : null) : "add",
  };
}

/**
 * Plan 523: the times a reply here answers, for what its own words mean ("4pm works"): those of the line that shows. None
 * while it's read again, nor from one that's cancelled or not plain.
 */
export function offeredTimes(s: SchedulingState, threadId: number, now = Date.now()): OfferedTime[] {
  const shown = s.byThread.get(threadId);
  if (!shown || s.reading.has(threadId) || shown.view.unsure || shown.view.kind === "cancelled") return [];
  return (schedulingLine(shown, now)?.rows ?? []).map(({ option: o }) => ({ startMs: o.startMs, endMs: o.window ? o.endMs : spanIn(shown.view, o).endMs, window: o.window }));
}

/** The user's yes, in the email's language and on its clock, for them to edit. */
export async function yesText({ language }: Pick<SchedulingView, "language">, o: { startMs: number; zone: string | null }): Promise<string> {
  const { tag, time: clock } = dateStyle(language);
  const at = new Intl.DateTimeFormat(tag, { weekday: "long", month: "long", day: "numeric", ...(o.zone && { timeZone: o.zone }) }).format(o.startMs);
  // "el miércoles 28 de octubre": no comma where Spanish has none
  const day = language === "es" ? at.replace(",", "") : at;
  const words = await LOCALES[language].load();
  const there = o.zone ? zoneShort(o.zone, o.startMs, language) : null;
  const zone = there && ("name" in there ? there.name : tIn(language, words, "scheduling.zone", { city: there.city }));
  const time = new Intl.DateTimeFormat(tag, { ...clock, ...(o.zone && { timeZone: o.zone }) }).format(o.startMs);
  return tIn(language, words, "scheduling.yes", { day, time: zone ? `${time} ${zone}` : time });
}

/**
 * Times to offer, a line each and the zone they're in on its own below ("(Mexico City time)"): in the email's language when
 * they answer one, and as `zoneLine` reads them back at the other end.
 */
export async function timesText(slots: readonly Stretch[], zone: string, language: LocaleId = getLocale()): Promise<string> {
  const { tag, time } = dateStyle(language);
  const f = new Intl.DateTimeFormat(tag, { weekday: "short", month: "short", day: "numeric", ...time, timeZone: zone });
  const lines = slots.map((s) => (language === getLocale() ? freeTimeText(s) : f.formatRange(s.startMs, s.endMs)));
  return [...lines, `(${tIn(language, await LOCALES[language].load(), "scheduling.zone", { city: zoneCity(zone, language) })})`].join("\n");
}

/** What goes above the times they suggest instead. */
export const anotherText = async ({ language }: Pick<SchedulingView, "language">): Promise<string> => tIn(language, await LOCALES[language].load(), "scheduling.another");

// ───────────────────────────── while writing ─────────────────────────────

/**
 * The times a draft names that something is in the way of (`draftTimes`). Never the events made from its own conversation,
 * asked for only when something is. Null: none, or Calendar is off.
 */
export async function draftClash(rpc: RpcLike, o: { now: number; zone: string; scope?: readonly number[]; spans: readonly (Stretch & { window?: true })[]; threadId: number | null }): Promise<ClashFinding | null> {
  const { threadId, ...at } = o;
  const fits = await fitsOf(rpc, at);
  const busyAt = o.spans.flatMap((span, i) => {
    const fit = fits?.[i];
    return fit?.kind === "busy" ? [{ span, conflict: fit.conflict }] : [];
  });
  const view = busyAt.length && threadId !== null ? (await rpc.call("scheduling.read", { threadId, zone: o.zone, accountIds: o.scope && [...o.scope] })).view : null;
  const own = view?.event?.id ?? null;
  // what's in the way, but its own event, and the one already there that is this meeting at a time the mail offered
  // (plan 516): from what was read, so nothing is read twice (Astra's review)
  const times = busyAt.flatMap(({ span, conflict }) => {
    // never of a window: the match is for the exact time the mail offered
    const offered = view && !view.event && !span.window && view.options.some((x) => !x.window && x.startMs === span.startMs);
    // nor by a booking's name alone, which is too little to stay silent for (plan 523)
    const same = offered ? sameMeeting({ ...view, name: null }, conflict, span.startMs) : null;
    const left = conflict.hits.filter((h) => h.eventId !== own && !(same && h.eventId === same.eventId && h.occurrenceKey === same.occurrenceKey));
    const first = left.includes(conflict.first) ? conflict.first : left[0];
    return first ? [{ ...span, title: first.title || t("invitation.untitled") }] : [];
  });
  return times.length ? { kind: "clash", times } : null;
}

// ───────────────────────────── the engine ─────────────────────────────

export interface SchedulingHost {
  rpc: RpcLike;
  onAttach?: (listener: () => void) => () => void;
  state: Cell<SchedulingState>;
  zone(): string;
  weekStartsOn(): 0 | 1;
  /** the accounts the window shows (undefined: every one) */
  scope(): readonly number[] | undefined;
  now?(): number;
  /** done, with its way back */
  said(text: string, undo: () => Promise<void>): void;
  error(text: string): void;
  /** no one calendar to add to: the event opens in Calendar, filled in, for the user to pick */
  pick(draft: NewScheduled): void;
  /** plan 514: the account's AI may read what its rules can't settle (`schedulingAiOffered`) */
  ai?(accountId: number): boolean;
  /** how long a conversation shows before its AI is asked (`SCHEDULING_DWELL_MS`) */
  dwellMs?: number;
}
/** a conversation passed over with j and k asks no model */
export const SCHEDULING_DWELL_MS = 400;

/** Plan 514: the time as the user put it right before it goes in: on the clock they chose. */
export interface CheckedTime {
  span: Stretch;
  zone: string;
}
export interface NewScheduled {
  accountId: number;
  title: string;
  meetingUrl: string | null;
  /** where the mail says */
  location: string | null;
  sourceMessageId: number;
  span: Stretch;
}

export interface Scheduling {
  /**
   * A conversation shows, or what it holds changed: it's read, and kept right until every watcher lets go. `key`: what its
   * messages are as the reader sees them; another than the last one's means a message may have changed what it says.
   */
  watch(threadId: number, key?: string): () => void;
  /** The calendars to look in changed (another space): those on screen are read again. */
  refresh(): void;
  /**
   * Plan 519: live mail that comes to a conversation no line shows is read early, so its line is there when it's opened.
   * Only while Calendar and its AI are on: returns what stops it.
   */
  follow(): () => void;
  /**
   * Presses on the line `seen` showed: one that says otherwise since does nothing. `checked`: the time as the user put it
   * right (plan 514), in place of the option's.
   */
  add(threadId: number, seen: SchedulingView, option: TimeOption, checked?: CheckedTime): Promise<void>;
  /** the linked event to the line's one new time, its length kept when the mail says none */
  update(threadId: number, seen: SchedulingView, option: TimeOption, checked?: CheckedTime): Promise<void>;
  remove(threadId: number, seen: SchedulingView): Promise<void>;
  stop(): void;
}

interface Entry {
  /** what the line says now, and so what a press means */
  shown: SchedulingShown | null;
  watchers: number;
  /** the newest read asked for: an older one's answer is dropped */
  asked: number;
  /** stops the wait before its AI is asked: no one looks at it any more */
  left?: () => void;
  /** the read under way that may change what shows (its messages changed, or its AI is on its way), by `asked` */
  reading?: { asked: number; ai: boolean };
  /** what its messages were when last watched, as the reader keys them */
  key?: string;
  /** how many times its messages changed: a press that started before a change writes nothing */
  changes: number;
}
const KEEP = 12;
/** plan 519: the conversations waiting for an early read, the newest arrivals kept; one is read at a time */
const EARLY = 4;

/** what a press on a line rests on: everything it would write, and what it would change */
export const schedulingMeaning = (v: SchedulingView | null) =>
  v && JSON.stringify([v.kind, v.accountId, v.messageId, v.sourceMessageId, v.options, v.doubt, v.title, v.place, v.meetingUrl, v.event && { ...v.event, updatedMs: 0 }]);

/** Where an event of an account's mail goes: its main calendar, or its only one. Null: the user picks. */
export function calendarFor(calendars: readonly CalendarInfo[], accountId: number): CalendarInfo | null {
  const own = calendars.filter((c) => c.writable && c.accountId === accountId);
  return own.find((c) => c.primary) ?? (own.length === 1 ? own[0]! : null);
}

/**
 * One read a conversation shown, its calendars' read after it; again when the calendars change or the window comes back.
 * No timer, nothing for the list, nothing kept beyond the last few conversations.
 */
export function scheduling(host: SchedulingHost): Scheduling {
  const entries = new Map<number, Entry>();
  const busy = new Set<number>();
  const offs: (() => void)[] = [];
  const now = () => host.now?.() ?? Date.now();
  let stopped = false;
  /** plan 519: what's waiting for an early read, oldest first; nothing of it is a line's until one watches it */
  const waiting = new Set<number>();
  let following = 0;
  let draining = false;

  const publish = () => {
    const byThread = new Map<number, SchedulingShown>();
    const reading = new Map<number, "messages" | "ai">();
    for (const [id, e] of entries) {
      if (e.shown) byThread.set(id, e.shown);
      if (e.reading) reading.set(id, e.reading.ai ? "ai" : "messages");
    }
    host.state.set({ byThread, busy: new Set(busy), reading });
  };

  /** `ai`: one the rules can't settle is read by the account's AI too; without, a reading it made already is taken */
  const said = (threadId: number, ai = false) => {
    const scope = host.scope();
    return host.rpc.call("scheduling.read", { threadId, zone: host.zone(), weekStartsOn: host.weekStartsOn(), ...(scope && { accountIds: [...scope] }), ...(ai && { ai }) });
  };
  const dwell = (e: Entry) => {
    let leave: (() => void) | undefined;
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(e.watchers > 0), host.dwellMs ?? SCHEDULING_DWELL_MS);
      leave = e.left = () => {
        clearTimeout(timer);
        resolve(false);
      };
    }).finally(() => {
      // another read's wait is its own to clear
      if (e.left === leave) e.left = undefined;
    });
  };
  /** `changed`: its messages changed, and what shows may be an older message's until this read says otherwise (plan 515) */
  const read = async (threadId: number, e: Entry, changed = false): Promise<void> => {
    const asked = ++e.asked;
    // a hold an older read had is this one's now: that one's end, whichever comes first, lets go of nothing (Astra's review)
    if ((changed && e.shown) || e.reading) {
      // a refresh while its AI reads waits on the same thing: it says so all along (plan 523)
      e.reading = { asked, ai: e.reading?.ai ?? false };
      publish();
    }
    const current = () => !stopped && entries.get(threadId) === e && e.asked === asked;
    // what's on screen stays until what replaces it is whole: nothing blinks, and a press never means what isn't shown yet
    const show = (shown: SchedulingShown | null) => {
      e.shown = shown;
      publish();
    };
    let view = e.shown?.view ?? null;
    try {
      let r = await said(threadId);
      if (!current()) return;
      // unclear to the rules: nothing until the AI has read it, and only once it's been looked at a moment; what shows
      // meanwhile, an older message's line, stays without a press (plan 515)
      if (r.unclear && r.accountId !== null && host.ai?.(r.accountId)) {
        e.reading = { asked, ai: true };
        publish();
        if (!(await dwell(e)) || !current()) return;
        r = await said(threadId, true);
        if (!current()) return;
      }
      view = r.view;
      const v = view;
      const open = v === null || v.kind === "saved" ? [] : v.options.filter((o) => spanIn(v, o).endMs > now());
      if (!v || !open.length) return show(v && { view: v, fits: null });
      const fits = await fitsOf(host.rpc, { now: now(), zone: host.zone(), scope: host.scope(), spans: open.map((o) => spanIn(v, o)), without: (hit) => hit.eventId === v.event?.id });
      if (current()) show(fits && { view: v, fits: new Map(open.map((o, i) => [o.startMs, fits[i]!])) });
    } catch {
      // the times still show, with nothing said about a calendar that couldn't be read
      if (current()) show(view && { view, fits: null });
    } finally {
      // however it ended: read, given up, left or stopped; a newer read's own stays its own
      if (e.reading?.asked === asked) {
        e.reading = undefined;
        if (!stopped) publish();
      }
    }
  };
  const refresh = () => entries.forEach((e, threadId) => e.watchers > 0 && void read(threadId, e));

  /** One at a time, no timer: the next starts as the last one ends. */
  const drain = async () => {
    if (draining) return;
    draining = true;
    try {
      for (let id = first(waiting); id !== undefined && following > 0 && !stopped; id = first(waiting)) {
        waiting.delete(id);
        // a line that shows it reads it itself, as it should be read
        if ((entries.get(id)?.watchers ?? 0) > 0) continue;
        const scope = host.scope();
        await host.rpc.call("scheduling.read", { threadId: id, zone: host.zone(), weekStartsOn: host.weekStartsOn(), ...(scope && { accountIds: [...scope] }), early: true }).catch(() => {});
      }
    } finally {
      draining = false;
    }
  };
  /** what came, in the order it came: again for one being read (its newest message may be what came) */
  const arrive = (ids: readonly number[]) => {
    for (const id of ids.slice(-EARLY)) {
      waiting.delete(id);
      waiting.add(id);
    }
    for (const id of waiting) if (waiting.size > EARLY) waiting.delete(id);
    void drain();
  };

  const listen = () => {
    if (offs.length || stopped) return;
    offs.push(host.rpc.on("calendar", refresh));
    // mail that came to a conversation on screen: no press goes on from what it may change, from now, before the reader
    // has even fetched it (Astra's review)
    offs.push(
      host.rpc.on("changed", ({ arrived }) => {
        const early: number[] = [];
        for (const id of arrived ?? []) {
          const e = entries.get(id);
          if (!e || e.watchers === 0) {
            early.push(id);
            continue;
          }
          e.changes++;
          void read(id, e, true);
        }
        if (following > 0 && early.length) arrive(early);
      }),
    );
    if (host.onAttach) offs.push(host.onAttach(refresh));
  };

  const undoOf = (token: string) => async () => {
    if (!(await host.rpc.call("calendar.undo", { token }))) host.error(t("calendar.undoGone"));
  };

  /**
   * One press at a time a conversation: a second click never makes a second event. What the line said is read again first,
   * and a press on what isn't so any more (it was saved in another window, called off since) changes nothing.
   */
  const act = async (threadId: number, seen: SchedulingView, run: (view: SchedulingView, still: () => void) => Promise<void>, option?: TimeOption) => {
    const e = entries.get(threadId);
    const view = e?.shown?.view;
    if (stopped || !view || busy.has(threadId) || e?.reading) return;
    busy.add(threadId);
    publish();
    try {
      // what was pressed is what's shown, still so, and its own time: never a model's new reading of it (a kept one is taken)
      if (schedulingMeaning(view) !== schedulingMeaning(seen) || (option && !seen.options.some((o) => o.startMs === option.startMs))) throw new Error(t("calendar.menu.changed"));
      const changes = e!.changes;
      // read as the line would be, its AI's reading included: a newer message may say otherwise, and then it shows (plan 515)
      const fresh = await said(threadId, host.ai?.(view.accountId) === true);
      if (schedulingMeaning(fresh.view) !== schedulingMeaning(view)) throw new Error(t("calendar.menu.changed"));
      await run(view, () => {
        // a message came while it was on its way: nothing is written from what it may have changed
        if (stopped || e!.changes !== changes) throw new Error(t("calendar.menu.changed"));
      });
    } catch (error) {
      host.error(error instanceof Error ? error.message : String(error));
    } finally {
      const e = entries.get(threadId);
      // the line as it is after the change, before it takes another press
      if (e && !stopped) await read(threadId, e);
      busy.delete(threadId);
      if (!stopped) publish();
    }
  };
  /** the linked event as it is now, when it's still one a press may change */
  const plain = async (view: SchedulingView) => {
    const event = view.event && (await host.rpc.call("calendar.event", { id: view.event.id }));
    if (!event || !event.writable || event.rrule || event.seriesId || event.attendees.length) throw new Error(t("calendar.menu.changed"));
    return event;
  };

  return {
    watch(threadId, key) {
      if (stopped) return () => {};
      listen();
      const e: Entry = entries.get(threadId) ?? { shown: null, watchers: 0, asked: 0, changes: 0 };
      // its messages changed since it was last watched (no key: it can't tell, and takes it they did)
      const changed = key === undefined || (e.key !== undefined && e.key !== key);
      if (changed) e.changes++;
      e.key = key;
      entries.delete(threadId);
      e.watchers++;
      entries.set(threadId, e);
      for (const [id, other] of entries) {
        if (entries.size <= KEEP) break;
        if (other.watchers === 0) entries.delete(id);
      }
      void read(threadId, e, changed);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (--e.watchers === 0) e.left?.();
      };
    },
    refresh,
    follow() {
      if (stopped) return () => {};
      listen();
      following++;
      let off = false;
      return () => {
        if (off) return;
        off = true;
        // a read under way ends as it would; nothing after it
        if (--following === 0) waiting.clear();
      };
    },
    add: (threadId, seen, option, checked) =>
      act(threadId, seen, async (view, still) => {
        const span = checked?.span ?? spanOf(option);
        const title = view.title || (view.person?.name ? t("scheduling.meetingWith", { name: view.person.name }) : t("scheduling.meeting"));
        const state = await host.rpc.call("calendar.state", {});
        const calendar = calendarFor(state.calendars.filter((c) => inScope(c, host.scope())), view.accountId);
        still();
        if (!calendar) return host.pick({ accountId: view.accountId, title, meetingUrl: view.meetingUrl, location: view.place, sourceMessageId: view.sourceMessageId, span });
        const zone = checked?.zone ?? host.zone();
        const draft: CalendarEventDraft = { calendarId: calendar.id, title, start: zonedAt(span.startMs, zone), end: zonedAt(span.endMs, zone), allDay: false, sourceMessageId: view.sourceMessageId, ...(view.meetingUrl && { meetingUrl: view.meetingUrl }), ...(view.place && { location: view.place }) };
        still();
        const { undo } = await host.rpc.call("calendar.save", { draft });
        host.said(t("scheduling.added", { title, calendar: calendar.name }), undoOf(undo));
      }, option),
    update: (threadId, seen, option, checked) =>
      act(threadId, seen, async (view, still) => {
        const event = await plain(view);
        const span = checked?.span ?? spanIn(view, option);
        const zone = checked?.zone ?? host.zone();
        // set from this message now: read again, its move is done, at the time read or the one the user put right (Astra's review)
        const draft: CalendarEventDraft = { ...draftOf(event), start: zonedAt(span.startMs, zone), end: zonedAt(span.endMs, zone), allDay: false, sourceMessageId: view.messageId };
        delete draft.guests;
        still();
        const { undo } = await host.rpc.call("calendar.save", { id: event.id, draft });
        host.said(t("scheduling.updated", { title: event.title || t("invitation.untitled"), when: optionWhen({ ...option, startMs: span.startMs, endMs: null }) }), undoOf(undo));
      }, option),
    remove: (threadId, seen) =>
      act(threadId, seen, async (view, still) => {
        const event = await plain(view);
        still();
        const { undo } = await host.rpc.call("calendar.delete", { id: event.id });
        const title = event.title || t("invitation.untitled");
        host.said(t("calendar.deleted", { title }), undo ? undoOf(undo) : async () => {});
      }),
    stop() {
      stopped = true;
      waiting.clear();
      for (const off of offs.splice(0)) off();
      entries.clear();
      busy.clear();
      host.state.set(NO_SCHEDULING);
    },
  };
}

const first = (set: ReadonlySet<number>): number | undefined => set.values().next().value;
