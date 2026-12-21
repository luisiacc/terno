import type { ConversationScheduling } from "./conversation";
import { instantsAt, regionClock } from "../zone-clock";
import { DAYISH } from "./find-times";
import { fold } from "./fold";
import type { TimeOption } from "./intent";
import { daysMeant, wayTo, weekdayOf } from "./weekday";

/**
 * Plan 514: a conversation the rules couldn't settle, as a small model read it and `@terno/ai`'s task checked it: instants
 * worked out here from the day and clock the email gives, never by the model. `settle` says it in the rules' own shape, so
 * nothing after it knows which read a line.
 */
export interface SchedulingReading {
  about: "offer" | "agreed" | "changed" | "cancelled";
  messageId: number;
  times: TimeOption[];
  /** the event it changes, calls off or confirms, of those the model was shown; null: none, or it can't tell which */
  eventId: number | null;
  /** nothing waits on the user's yes */
  answered: boolean;
  /** the email's words say it one way, and its clocks are the ones read */
  sure: boolean;
  /** the words it was read from, as written */
  words: string;
  place: string | null;
  title: string | null;
}

/** What a conversation says, and the sender's words when they can be read another way (`doubt`): the user checks the time. */
export interface Settled {
  said: ConversationScheduling | null;
  doubt: string | null;
}

const DAY_MS = 86_400_000;
export const squeezed = (s: string): string => fold(s).replace(/[’‘]/g, "'").replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();

const NAMES = ["sun(?:day)?|domingo", "mon(?:day)?|lunes", "tue(?:s(?:day)?)?|martes", "wed(?:s|nesday)?|miercoles", "thu(?:rs?(?:day)?)?|jueves", "fri(?:day)?|viernes", "sat(?:urday)?|sabado"];
const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|ene|abr|ago|dic)[a-z]*";
/**
 * Plan 522: a change's time on the day, or the two, its weekday means, worked out from the event as the rules do: a model
 * says one week or the other for the same words. Null: the message names no such weekday alone (a date, "next Friday").
 */
function onItsDays(t: TimeOption, said: { text: string; quote: string }, event: number, sentAt: number, zone: string): TimeOption[] | null {
  const there = regionClock(t.zone ?? zone);
  if (!there || event <= sentAt) return null;
  const day = (ms: number) => new Date(there(ms)).toISOString().slice(0, 10);
  const at = day(t.startMs);
  // the sentence it was read from, and the one before it: a weekday further off is something else's (Astra's review)
  const [text, quote] = [squeezed(said.text), squeezed(said.quote)];
  const from = text.indexOf(quote);
  if (from < 0 || !quote) return null;
  const start = Math.max(...[...".?!"].map((c) => text.lastIndexOf(c, from - 1))) + 1;
  const end = text.slice(from + quote.length).search(/[.?!]/);
  const own = text.slice(start, end < 0 ? undefined : from + quote.length + end);
  const before = text.slice(0, start).split(/[.?!]/).findLast((x) => x.trim());
  // "tomorrow" says which
  if (/\b(?:today|tonight|tomorrow|tmrw|hoy|(?<!\bla )manana)\b/.test(own)) return null;
  const date = Number(at.slice(8));
  // the day it gives is said some other way too: that's the model's to read
  if (new RegExp(String.raw`(?<![\d:.])0?${date}(?:st|nd|rd|th)\b|\b${MONTH}\.? 0?${date}\b|(?<![\d:.])0?${date} (?:of |de )?${MONTH}|(?<![\d:.])0?${date}[/-]\d|[/-]0?${date}\b|\b(?:${NAMES[weekdayOf(at)]}),? (?:the )?0?${date}\b(?!\s?(?:[:.]\d|[ap]\.?m))`).test(text)) return null;
  const name = new RegExp(String.raw`(?<!\b(?:next|this|last|coming|following|proxim[oa]|este|siguiente) )\b(?:${NAMES[weekdayOf(at)]})\b(?! (?:next|week|que viene|proximo))`);
  const named = name.exec(own);
  if (!named) return null;
  const days = daysMeant(weekdayOf(at), day(event), day(sentAt), wayTo(own.slice(0, named.index), before, DAYISH));
  if (!days) return null;
  const starts = days.map((d) => instantsAt(there(t.startMs) + Date.parse(d) - Date.parse(at), there));
  return starts.every((s) => s.length === 1) ? starts.map(([startMs]) => ({ ...t, startMs: startMs!, endMs: t.endMs === null ? null : startMs! + t.endMs - t.startMs })) : null;
}

/**
 * The reading in the place of what the rules said. What it would do to something in the calendar is only sure when it says
 * which event, in the sender's own words (`written`: without what they forward or quote) and the rules read no other time.
 */
export function settle(
  rules: ConversationScheduling | null,
  r: SchedulingReading | null,
  o: { mine: (messageId: number) => boolean; written: (messageId: number) => string; sentAt: (messageId: number) => number; zone: string; events: readonly { id: number; startMs: number; allDay: boolean }[] },
): Settled {
  // nothing for the user, as it reads it; that the rules saw a change to what's saved still stands
  if (!r) return { said: rules?.kind === "unsure" ? rules : null, doubt: null };
  const { messageId } = r;
  const event = o.events.find((e) => e.id === r.eventId);
  const changes = r.about === "changed" || r.about === "cancelled";
  // the week is the event's to say, not the model's
  const placed = r.about === "changed" && event && !event.allDay ? r.times.map((t) => onItsDays(t, { text: o.written(messageId), quote: r.words }, event.startMs, o.sentAt(messageId), o.zone)) : [];
  const times = r.times.flatMap((t, i) => placed[i] ?? [t]).filter((t, i, all) => all.findIndex((x) => x.startMs === t.startMs) === i).sort((a, b) => a.startMs - b.startMs);
  const sure =
    r.sure &&
    (!changes || ((event !== undefined || o.events.length === 0) && squeezed(o.written(messageId)).includes(squeezed(r.words)))) &&
    !(r.about === "changed" && rules?.kind === "moved" && times.length > 0 && rules.options[0]!.startMs !== times[0]!.startMs) &&
    // a day before the event it moves, of something a week or more ahead, in words that don't say which week: checked, never
    // taken (plan 515's eval)
    !(r.about === "changed" && event !== undefined && r.times.length > 0 && !placed[0] && event.startMs - o.sentAt(messageId) > 6 * DAY_MS && r.times[0]!.startMs < event.startMs - DAY_MS) &&
    // "cancel Thursday's, move it to Friday at 10": the rules read a time in the same words, so it isn't called off (Astra's review)
    !(r.about === "cancelled" && rules !== null && rules.kind !== "unsure" && rules.kind !== "cancelled" && rules.messageId === messageId);
  const from = event ? { startMs: event.startMs, allDay: event.allDay } : null;
  const doubt = sure ? null : r.words;
  // what might be off is never offered for removal
  if (r.about === "cancelled") return { said: sure ? { kind: "cancelled", messageId, byUser: o.mine(messageId), at: from } : { kind: "unsure", messageId }, doubt: null };
  const [first] = times;
  // a change with no time of its own: it says the old one no longer holds
  if (!first) return { said: r.about === "changed" ? { kind: "unsure", messageId } : null, doubt: null };
  if (r.about === "changed") return { said: { kind: "moved", messageId, options: times, from, answered: r.answered }, doubt };
  if (r.about === "agreed" && r.times.length === 1 && !first.window) return { said: { kind: "agreed", messageId, option: first, answered: r.answered }, doubt };
  return { said: { kind: "proposed", messageId, options: times }, doubt };
}
