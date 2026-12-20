import { readScheduling, type MailScheduling, type TimeOption } from "./intent";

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
  /** its own words: no history, no signature */
  text: string;
}

export type ConversationScheduling =
  /** times someone offered the user, unanswered */
  | { kind: "proposed"; messageId: number; options: TimeOption[] }
  /** one time both sides said yes to, or a booking's confirmation; `answered`: the user said so themselves */
  | { kind: "agreed"; messageId: number; option: TimeOption; answered: boolean }
  /** something arranged asked to a new time; `from`: the old one, when it was named */
  | { kind: "moved"; messageId: number; option: TimeOption; from: { startMs: number; allDay: boolean } | null; answered: boolean }
  | { kind: "cancelled"; messageId: number; byUser: boolean };

interface Open {
  messageId: number;
  mine: boolean;
  from: string;
  options: TimeOption[];
  others: number;
}

/** the newest messages read: a long conversation's beginning arranges nothing any more */
const MESSAGES = 20;
const DAY_MS = 86_400_000;

export function conversationScheduling(messages: readonly ScheduledMessage[], o: { zone: string; weekStartsOn?: 0 | 1 }): ConversationScheduling | null {
  let open: Open | null = null;
  let last: ConversationScheduling | null = null;
  for (const m of messages.slice(-MESSAGES)) {
    const r = readScheduling(m.text, { sentAt: m.sentAt, zone: o.zone, weekStartsOn: o.weekStartsOn });
    if (r.cancels) {
      open = null;
      last = { kind: "cancelled", messageId: m.id, byUser: m.mine };
      continue;
    }
    if (r.moves) {
      open = { messageId: m.id, mine: m.mine, from: m.from, options: [r.moves.to], others: m.others };
      last = { kind: "moved", messageId: m.id, option: r.moves.to, from: r.moves.from, answered: m.mine };
      continue;
    }
    const taken: TimeOption | null = open && open.from !== m.from && (m.mine || open.others === 0) ? pick(open.options, r) : null;
    if (taken) {
      open = null;
      // a move agreed to is still the same event's new time
      last = last?.kind === "moved" ? { ...last, messageId: m.id, option: taken, answered: last.answered || m.mine } : { kind: "agreed", messageId: m.id, option: taken, answered: true };
      continue;
    }
    if (r.settled) {
      open = null;
      last = { kind: "agreed", messageId: m.id, option: r.settled, answered: m.mine };
      continue;
    }
    if (r.proposes.length) {
      open = { messageId: m.id, mine: m.mine, from: m.from, options: r.proposes, others: m.others };
      // the user's own offer waits on the other side: nothing for them to do with it yet
      last = m.mine ? null : { kind: "proposed", messageId: m.id, options: r.proposes };
      continue;
    }
    // anything else the user wrote back answered the question, if only by not taking it
    if (open && (r.declines || (m.mine && !open.mine))) {
      open = null;
      if (last?.kind === "proposed" || (last?.kind === "moved" && r.declines)) last = null;
    }
  }
  return last;
}

/** Which of the offered times a yes means; null: it isn't one, or it fits more than one. */
function pick(options: readonly TimeOption[], r: MailScheduling): TimeOption | null {
  const named = [...(r.accepts?.times ?? []), ...r.proposes.map((p) => ({ startMs: p.startMs, allDay: false })), ...(r.settled ? [{ startMs: r.settled.startMs, allDay: false }] : [])];
  if (named.length) {
    const fits = options.filter((p) => named.some((t) => (t.allDay ? p.startMs >= t.startMs && p.startMs < t.startMs + DAY_MS : p.startMs === t.startMs || (p.window && p.endMs !== null && t.startMs > p.startMs && t.startMs < p.endMs))));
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
