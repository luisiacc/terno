import type { ConversationScheduling } from "./conversation";
import { fold } from "./fold";
import type { TimeOption } from "./intent";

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

/**
 * The reading in the place of what the rules said. What it would do to something in the calendar is only sure when it says
 * which event, in the sender's own words (`written`: without what they forward or quote) and the rules read no other time.
 */
export function settle(
  rules: ConversationScheduling | null,
  r: SchedulingReading | null,
  o: { mine: (messageId: number) => boolean; written: (messageId: number) => string; sentAt: (messageId: number) => number; events: readonly { id: number; startMs: number; allDay: boolean }[] },
): Settled {
  // nothing for the user, as it reads it; that the rules saw a change to what's saved still stands
  if (!r) return { said: rules?.kind === "unsure" ? rules : null, doubt: null };
  const { messageId } = r;
  const event = o.events.find((e) => e.id === r.eventId);
  const changes = r.about === "changed" || r.about === "cancelled";
  const sure =
    r.sure &&
    (!changes || ((event !== undefined || o.events.length === 0) && squeezed(o.written(messageId)).includes(squeezed(r.words)))) &&
    !(r.about === "changed" && rules?.kind === "moved" && r.times.length > 0 && rules.options[0]!.startMs !== r.times[0]!.startMs) &&
    // "push it to fri" of something a week or more ahead: this week's Friday or that one's, the doubt `unclear` asks the
    // model about; a day before the event it moves is checked, never taken (plan 515's eval)
    !(r.about === "changed" && event !== undefined && r.times.length > 0 && event.startMs - o.sentAt(messageId) > 6 * DAY_MS && r.times[0]!.startMs < event.startMs - DAY_MS) &&
    // "cancel Thursday's, move it to Friday at 10": the rules read a time in the same words, so it isn't called off (Astra's review)
    !(r.about === "cancelled" && rules !== null && rules.kind !== "unsure" && rules.kind !== "cancelled" && rules.messageId === messageId);
  const from = event ? { startMs: event.startMs, allDay: event.allDay } : null;
  const doubt = sure ? null : r.words;
  // what might be off is never offered for removal
  if (r.about === "cancelled") return { said: sure ? { kind: "cancelled", messageId, byUser: o.mine(messageId), at: from } : { kind: "unsure", messageId }, doubt: null };
  const [first] = r.times;
  // a change with no time of its own: it says the old one no longer holds
  if (!first) return { said: r.about === "changed" ? { kind: "unsure", messageId } : null, doubt: null };
  if (r.about === "changed") return { said: { kind: "moved", messageId, options: r.times, from, answered: r.answered }, doubt };
  if (r.about === "agreed" && r.times.length === 1 && !first.window) return { said: { kind: "agreed", messageId, option: first, answered: r.answered }, doubt };
  return { said: { kind: "proposed", messageId, options: r.times }, doubt };
}
