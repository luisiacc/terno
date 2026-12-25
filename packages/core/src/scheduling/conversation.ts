import { regionClock } from "../zone-clock";
import { dayEndMs, DAYISH, wallOf } from "./find-times";
import { fold } from "./fold";
import { asksToJoin, forwardedTime } from "./forward";
import { readScheduling, type MailScheduling, type TimeOption } from "./intent";
import { weekdayOf } from "./weekday";

/**
 * Plan 511: what a conversation is arranging, from its messages in order: what's offered and still open, what was agreed, and
 * a later change to it. One answer a conversation, on the message that gave it: the newest word wins, and a reply of the
 * user's closes what it answered.
 */
export interface ScheduledMessage {
  id: number;
  /** its sender's address, folded */
  from: string;
  /** the user wrote it */
  mine: boolean;
  /** others it went to besides the user: one person's yes isn't a group's */
  others: number;
  sentAt: number;
  /** only a copy was the user's (Cc): what it asks, it asks of someone else */
  copied?: boolean;
  /** a list sent it: it can say what's booked, it asks and agrees to nothing */
  list?: boolean;
  /** a machine sent it: no one reads what's answered */
  automated?: boolean;
  /** its own words: no history, no signature */
  text: string;
  /** plan 520: what it forwards, cleaned the same way, and when that was sent (null: its header doesn't say) */
  forwarded?: { text: string; sentAt: number | null };
}

export type ConversationScheduling =
  /** times someone offered the user, unanswered */
  | { kind: "proposed"; messageId: number; options: TimeOption[] }
  /** one time both sides said yes to, or a booking's confirmation; `answered`: the user said so themselves */
  | { kind: "agreed"; messageId: number; option: TimeOption; answered: boolean }
  /** asked to another time, or to one of several, whatever was arranged before (`withEvents` knows whether it was saved); `from`: the old one, when named */
  | { kind: "moved"; messageId: number; options: TimeOption[]; from: { startMs: number; allDay: boolean; endMs?: number } | null; answered: boolean }
  | { kind: "cancelled"; messageId: number; byUser: boolean; at: { startMs: number; allDay: boolean; endMs?: number } | null }
  /** something arranged that this message seems to change, in words that don't say how */
  | { kind: "unsure"; messageId: number };

/** an event already made from one of its messages */
export interface ArrangedEvent {
  messageId: number;
  startMs: number;
  /** when it was last changed: a mail it was changed after has been dealt with */
  updatedMs: number;
}

interface Open {
  messageId: number;
  mine: boolean;
  from: string;
  options: TimeOption[];
  others: number;
  /** it asks to change what was arranged, and says from when; `was`: what had been settled, should the ask be taken back */
  move: { from: { startMs: number; allDay: boolean; endMs?: number } | null; was: ConversationScheduling | null } | null;
}

/** the newest messages read: a long conversation's beginning arranges nothing any more */
const MESSAGES = 20;
/** of what was said before, what a later message's "the walk" is looked for in */
const MAX_WORDS = 2_000;
const DAY_MS = 86_400_000;

export interface ReadConversation {
  said: ConversationScheduling | null;
  /** every time its messages were read to offer, settle or move to: what `unclear` checks their clocks against */
  named: TimeOption[];
  /** the last message that took back a time still open, and nothing more: its words are read (plan 522) */
  withdrawn: number | null;
}
export interface ConversationOptions {
  zone: string;
  weekStartsOn?: 0 | 1;
  events?: readonly ArrangedEvent[];
}
export const conversationScheduling = (messages: readonly ScheduledMessage[], o: ConversationOptions): ConversationScheduling | null => readConversation(messages, o).said;

export function readConversation(messages: readonly ScheduledMessage[], o: ConversationOptions): ReadConversation {
  const named: TimeOption[] = [];
  let withdrawn: number | null = null;
  let open: Open | null = null;
  let last: ConversationScheduling | null = null;
  // how long it takes is said once, often before its time is
  let length: number | null = null;
  /** every time named so far, for what's moved "by half an hour" */
  const known = new Set<number>();
  let words = "";
  const lasting = (p: TimeOption): TimeOption => (p.endMs === null && length && !p.window ? { ...p, endMs: p.startMs + length } : p);
  for (const m of messages.slice(-MESSAGES)) {
    const days: string[] = open ? [...new Set(open.options.map((p) => dayOf(p.startMs, o.zone)))] : [];
    const before = (o.events ?? []).filter((e) => earlier(messages, e.messageId, m.id));
    const saved = before.length === 1 ? before[0]! : null;
    const agreed: number | null = last?.kind === "agreed" ? last.option.startMs : last?.kind === "moved" && last.answered ? last.options[0]!.startMs : null;
    // "4 PM works" is 4 PM of the day they're talking about, when there's one; today's only when no day was named before
    // it, for one named in words the rules didn't read isn't today (plan 514)
    const on = (near?: number, arranged = false) => readScheduling(m.text, { sentAt: m.sentAt, zone: o.zone, weekStartsOn: o.weekStartsOn, near, arranged, offered: open !== null || last !== null, before: words, today: !open && !arranged && !DAYISH.test(words) });
    const about: number | null = saved?.startMs ?? agreed;
    const arranged: boolean = before.length > 0 || agreed !== null;
    const read: MailScheduling = open && days.length === 1 && !saved ? on(open.options[0]!.startMs) : arranged ? on(open && days.length > 1 ? undefined : (about ?? undefined), true) : on();
    const r: MailScheduling = m.list ? { ...read, proposes: [], accepts: null, declines: false, moves: null, shiftMs: null, cancels: null } : read;
    if (words.length < MAX_WORDS) words += ` ${fold(m.text.slice(0, MAX_WORDS))}`;
    length = r.lengthMs ?? length;
    for (const p of [...r.proposes, ...(r.settled ? [r.settled] : []), ...(r.moves ? [r.moves.to] : []), ...(r.states ? [r.states] : [])]) named.push(p);
    for (const p of [...r.proposes, ...(r.settled ? [r.settled] : []), ...(r.moves ? [r.moves.to] : [])]) known.add(p.startMs);
    // plan 520: "can you join this one?" above a forward offers its one time, as a meeting of its own: never a yes to
    // what was offered before, and never as long as one before it (Astra's critique)
    const joining = m.forwarded && !m.mine && !m.list && !m.copied && !m.automated && quiet(r) && asksToJoin(m.text, { sentAt: m.sentAt, zone: o.zone, weekStartsOn: o.weekStartsOn });
    const forwarded = joining ? forwardedTime(m.forwarded!.text, { sentAt: m.forwarded!.sentAt, forwardedAt: m.sentAt, zone: o.zone, weekStartsOn: o.weekStartsOn }) : null;
    if (forwarded) {
      named.push(forwarded);
      known.add(forwarded.startMs);
      // its own length from now on, or none: never an earlier meeting's (Astra's review)
      length = forwarded.endMs === null ? null : forwarded.endMs - forwarded.startMs;
      open = { messageId: m.id, mine: false, from: m.from, options: [forwarded], others: m.others, move: null };
      last = { kind: "proposed", messageId: m.id, options: [forwarded] };
      continue;
    }
    if (r.cancels && !one(r.proposes) && !r.moves) {
      // "scratch the 2pm", of 2 or 4 still offered: the other one stands; the time something would move to: it stays where
      // it is (plan 522). A clock alone is of the days still open
      const r2: MailScheduling = open && (!r.cancels.at || r.loose.get(r.cancels.at.startMs) === "day") ? on(open.options[0]!.startMs, true) : r;
      const off = r2.cancels?.at ?? null;
      // what's arranged already isn't open, nor any offer it was last set from, wherever the user put it: taking that back
      // cancels it
      const was: ConversationScheduling | null = open?.move?.was ?? null;
      const stands: number | null = saved?.startMs ?? (was?.kind === "agreed" ? was.option.startMs : was?.kind === "moved" ? was.options[0]!.startMs : null);
      const asked: TimeOption[] = open && (!saved || earlier(messages, saved.messageId, open.messageId)) ? open.options.filter((p) => p.startMs !== stands) : [];
      const theirs: TimeOption[] = off && (!m.mine || open?.mine) ? matching(asked, off, r2, o.zone) : [];
      const said = fold(m.text);
      const both: boolean = theirs.length > 0 && stands !== null && (r.cancels.more || (!KEEPS.test(said) && ((open!.move !== null && !TAKES_BACK.test(said)) || matching([{ ...theirs[0]!, startMs: stands, window: false }], off!, r2, o.zone).length > 0)));
      if (open && theirs.length && !(both && (!saved || m.mine))) {
        if (both) {
          // "cancel our 3pm", with one saved at 3 and another asked for; "she must cancel Friday's meeting", of the one that
          // was to move there: it may be all of it
          open = null;
          last = { kind: "unsure", messageId: m.id };
          continue;
        }
        const left: TimeOption[] = asked.filter((p) => !theirs.includes(p));
        if (left.length) {
          open = { ...open, messageId: m.id, from: m.from, options: left, others: m.others };
          last = open.mine ? null : open.move ? { kind: "moved", messageId: m.id, options: left, from: open.move.from, answered: false } : { kind: "proposed", messageId: m.id, options: left.map(lasting) };
        } else {
          last = was;
          open = null;
        }
        // "…and we can't make Thursday either" is more than that
        if (!r.declines && !r.touches) withdrawn = m.id;
        continue;
      }
      open = null;
      last = { kind: "cancelled", messageId: m.id, byUser: m.mine, at: r.cancels.at };
      continue;
    }
    // "Confirmed for Friday at 10", of the time it was asked to move to, by whoever asked: that move, never a second event
    // (plan 522); any other time may be another meeting's
    const move: { options: TimeOption[]; from: { startMs: number; allDay: boolean; endMs?: number } | null; was?: ConversationScheduling | null } | null = open ? (open.move ? { options: open.options, ...open.move } : null) : last?.kind === "moved" ? last : null;
    const confirmed: TimeOption[] = move && r.settled && !m.list && r.settled.startMs !== saved?.startMs ? matching(move.options, { ...r.settled, allDay: false }, r, o.zone) : [];
    if (move && confirmed.length) {
      const options = confirmed.map((p) => ({ ...p, endMs: p.endMs ?? (r.settled!.endMs && p.startMs + r.settled!.endMs - r.settled!.startMs) }));
      last = { kind: "moved", messageId: m.id, options, from: move.from, answered: options.length === 1 };
      open = options.length === 1 ? null : { messageId: m.id, mine: false, from: m.from, options, others: m.others, move: { from: move.from, was: move.was ?? null } };
      continue;
    }
    const answers: boolean = open !== null && open.from !== m.from && (m.mine || open.others === 0);
    let taken: TimeOption | null = answers && !r.cancels ? pick(open!.options, r, o.zone) : null;
    if (answers && !taken && days.length > 1 && r.accepts) {
      // several days: the clock it names is one of theirs, or none's
      const each = open!.options.filter((p, i, all) => all.findIndex((q) => dayOf(q.startMs, o.zone) === dayOf(p.startMs, o.zone)) === i).map((p) => pick(open!.options, on(p.startMs), o.zone)).filter((p) => p !== null);
      if (new Set(each.map((p) => p.startMs)).size === 1) taken = each[0]!;
    }
    // "Friday works", of this week's or that one's: which isn't said (plan 522)
    if (open?.move && taken && undated(r) && matching(open.options, { startMs: taken.startMs, allDay: false }, "week", o.zone).length > 1) continue;
    if (open && taken) {
      const answered: boolean = open.mine || m.mine;
      // a move agreed to is still the same event's new time
      last = open.move ? { kind: "moved", messageId: m.id, options: [taken], from: open.move.from, answered } : { kind: "agreed", messageId: m.id, option: lasting(taken), answered };
      open = null;
      continue;
    }
    // "any of those works": which one is the user's to say now
    if (answers && !m.mine && open!.options.length > 1 && r.accepts?.either && !r.declines && !r.proposes.length) {
      last = open!.move ? { kind: "moved", messageId: m.id, options: open!.options, from: open!.move.from, answered: false } : { kind: "proposed", messageId: m.id, options: open!.options.map(lasting) };
      open = { ...open!, messageId: m.id, mine: false, from: m.from, others: m.others };
      continue;
    }
    // "Thursday doesn't work any more. How about Friday at 10?" changes it as "can we move it" does
    const other = one(r.proposes);
    const shifted: TimeOption | null = r.shiftMs === null || about === null ? null : shiftedTo(about, r.shiftMs, known);
    const instead: TimeOption | null = r.moves?.to ?? shifted ?? (other && (r.declines || r.cancels) ? other : null);
    const changed: TimeOption[] | null = instead ? [instead] : arranged && (r.declines || r.touches) && r.proposes.length > 1 ? r.proposes : null;
    // one that's saved keeps its own length; one only agreed on takes what they said it would
    const choices: TimeOption[] | null = before.length ? changed : (changed?.map(lasting) ?? null);
    if (choices) {
      const from = r.moves ? r.moves.from : (r.cancels?.at ?? null);
      const was: ConversationScheduling | null = last?.kind === "agreed" || (last?.kind === "moved" && last.answered) ? last : (open?.move?.was ?? null);
      open = { messageId: m.id, mine: m.mine, from: m.from, options: choices, others: m.others, move: { from, was } };
      // the user's own ask waits on the other side, as an offer of theirs does
      last = m.mine || m.copied ? null : { kind: "moved", messageId: m.id, options: choices, from, answered: false };
      continue;
    }
    const settled: TimeOption | null = r.settled ?? (m.list || m.copied || open || arranged || r.proposes.length ? null : r.states);
    if (settled) {
      open = null;
      last = { kind: "agreed", messageId: m.id, option: lasting(settled), answered: m.mine };
      continue;
    }
    if (r.proposes.length) {
      open = { messageId: m.id, mine: m.mine, from: m.from, options: r.proposes, others: m.others, move: null };
      // the user's own offer waits on the other side: nothing for them to do with it yet
      last = m.mine || m.copied ? null : { kind: "proposed", messageId: m.id, options: r.proposes.map(lasting) };
      continue;
    }
    if (saved && !m.mine && last?.kind !== "cancelled" && (r.touches || r.shiftMs !== null) && !(saved.updatedMs > m.sentAt && !known.has(saved.startMs))) {
      open = null;
      last = { kind: "unsure", messageId: m.id };
      continue;
    }
    // anything else the user wrote back answered the question, if only by not taking it
    if (open && (r.declines || (m.mine && !open.mine))) {
      open = null;
      if (last?.kind === "proposed" || (last?.kind === "moved" && r.declines)) last = null;
    }
  }
  return { said: last, named, withdrawn };
}

/** whether a message came before another; one no longer read did */
const earlier = (messages: readonly ScheduledMessage[], a: number, b: number) => messages.findIndex((m) => m.id === a) < messages.findIndex((m) => m.id === b);

/** "half an hour later" than the time they'd named; an event that's there already has been moved */
function shiftedTo(about: number, shiftMs: number, known: ReadonlySet<number>): TimeOption | null {
  const at = known.has(about) ? about + shiftMs : known.has(about - shiftMs) ? about : null;
  return at === null ? null : { startMs: at, endMs: null, window: false, zone: null };
}

/** it says nothing of a time of its own */
const quiet = (r: MailScheduling) => !r.proposes.length && !r.settled && !r.states && !r.accepts && !r.declines && !r.moves && r.shiftMs === null && !r.touches && !r.cancels;

const one = (proposes: readonly TimeOption[]): TimeOption | null => (proposes.length === 1 && !proposes[0]!.window ? proposes[0]! : null);

/** what's arranged stays: "scratch 3pm, keep Thursday" */
const KEEPS =
  /\b(?:keep(?:ing)?|leav(?:e|ing)|stick(?:ing)?|still on|mant(?:en|eng)\w*|dej(?:a|e|amos|emos)\w*|seguimos|quedamos) (?:(?:it|us|to|with|on|for|at|the|our|con|en|el|la|las|lo|del?|nuestr[ao]) ){0,3}(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day|mon|tues?|wed|thurs?|fri|sat|sun|lunes|martes|miercoles|jueves|viernes|sabado|domingo|original|first|meeting|call|time|reunion|cita|llamada|hora|\d{1,2})\b|\bas (?:planned|(?:it )?(?:was|is))\b|\boriginal (?:time|day|plan|date)\b|\bcomo estaba\b/;

/** words that take back what was asked, rather than call a meeting off */
const TAKES_BACK = /\b(?:scratch|scrap|forget|ignore|disregard|never ?mind|olvid\w+|ignor\w+|descart\w+)\b/;

/**
 * Which of the times still open a message names (plan 522): by a weekday alone, each one on that weekday; by a clock alone,
 * each one at that clock; else the one on its date. Clocks and weekdays are the zone's own, whatever its offset did between.
 */
function matching(options: readonly TimeOption[], at: { startMs: number; allDay: boolean; endMs?: number | null; zone?: string | null }, how: Pick<MailScheduling, "loose"> | "week", zone: string): TimeOption[] {
  const loose = how === "week" ? how : how.loose.get(at.startMs);
  // "Friday at 10am ET" is a weekday and a clock in New York
  const where = at.zone && regionClock(at.zone) ? at.zone : zone;
  const wall = wallOf(at.startMs, where);
  const end = at.allDay ? (at.endMs ?? dayEndMs(at.startMs, where)) : 0;
  return options.filter((p) => {
    if (!loose) return at.allDay ? p.startMs >= at.startMs && p.startMs < end : p.startMs === at.startMs;
    const its = wallOf(p.startMs, where);
    return (at.allDay || (!p.window && its.minutes === wall.minutes)) && (loose === "day" || weekdayOf(its.day) === weekdayOf(wall.day));
  });
}
/** it answers with times, none of them dated: "Friday works" */
const undated = (r: MailScheduling): boolean => {
  const said = [...(r.accepts?.times ?? []), ...r.proposes, ...(r.settled ? [r.settled] : []), ...(r.moves ? [r.moves.to] : [])];
  return said.length > 0 && said.every((t) => r.loose.has(t.startMs));
};

/** an instant's day in a zone, as `parseWhen` reads one back */
const dayOf = (ms: number, zone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);

/** "works at 7" to an offer at 7 PM, "Thursday works" to next week's: a time that reads two ways is the one that was offered */
const meant = (option: number, t: { startMs: number; sure: boolean }) => t.startMs === option || (!t.sure && (Math.abs(t.startMs - option) === DAY_MS / 2 || (t.startMs - option) % (7 * DAY_MS) === 0));

/** Which of the offered times a yes means; null: it isn't one, or it fits more than one. */
function pick(options: readonly TimeOption[], r: MailScheduling, zone: string): TimeOption | null {
  const named = [...(r.accepts?.times ?? []), ...r.proposes.map((p) => p.startMs), ...(r.settled ? [r.settled.startMs] : []), ...(r.moves ? [r.moves.to.startMs] : [])].map((t) => (typeof t === "number" ? { startMs: t, allDay: false, sure: true } : t));
  if (named.length) {
    const fits = options.filter((p) => named.some((t) => (t.allDay ? p.startMs >= t.startMs && p.startMs < (t.endMs ?? dayEndMs(t.startMs, zone)) : meant(p.startMs, t) || (p.window && p.endMs !== null && t.startMs > p.startMs && t.startMs < p.endMs))));
    if (fits.length !== 1) return null;
    const [fit] = fits as [TimeOption];
    // "between 2 and 5", answered "3 works": the time they named
    const exact = fit.window ? named.find((t) => !t.allDay) : undefined;
    return exact ? { ...fit, startMs: exact.startMs, endMs: null, window: false } : fit.window ? null : fit;
  }
  if (!r.accepts || r.declines) return null;
  if (r.accepts.nth !== null) return (r.accepts.nth < 0 ? options.at(-1) : options[r.accepts.nth]) ?? null;
  return r.accepts.any && options.length === 1 && !options[0]!.window ? options[0]! : null;
}
