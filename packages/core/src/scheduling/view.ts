import type { LocaleId } from "@terno/i18n";
import type { ConversationScheduling } from "./conversation";
import type { TimeOption } from "./intent";

/** Plan 511: an event already made from this conversation, as its line needs it. */
export interface ScheduledEvent {
  id: number;
  calendarId: number;
  title: string;
  startMs: number;
  endMs: number;
  allDay: boolean;
  /** the message it was made from */
  messageId: number;
  /** when it was last changed */
  updatedMs: number;
  /** one plain event of the user's: a change or a removal reaches nobody and nothing else, so it needs no editor */
  plain: boolean;
}

/** What a conversation's one scheduling line is about. Its wording, and what the user's calendars say of it, are the client's. */
export interface SchedulingView {
  threadId: number;
  accountId: number;
  /** the message it sits on */
  messageId: number;
  kind: "proposed" | "agreed" | "moved" | "cancelled" | "saved";
  /** the times offered, the one agreed, or the new one; when saved, the one it was offered as; empty when cancelled */
  options: TimeOption[];
  /** nothing waits on the user's yes */
  answered: boolean;
  /** of a saved one: this message may change it, and doesn't plainly say how */
  unsure: boolean;
  /** the sender's words, when its time can be read another way: checked before it's added; null: it reads one way */
  doubt: string | null;
  /** where they'd meet, as the mail says it */
  place: string | null;
  /** plan 523: the last name a booking is under, never the user's own */
  name: string | null;
  title: string;
  meetingUrl: string | null;
  /** the message an event made from this belongs to: theirs, never the user's own answer */
  sourceMessageId: number;
  /** the language it's written in, for the words of an answer */
  language: LocaleId;
  /** who'd get an answer; null: mail no one reads replies to */
  person: { name: string; email: string } | null;
  event: ScheduledEvent | null;
}

/** What's read of a conversation. `unclear`: the rules can't settle it, and the account's AI, where it may run, hasn't read it yet. */
export interface SchedulingRead {
  /** null: nothing of it was read */
  accountId: number | null;
  view: SchedulingView | null;
  unclear: boolean;
}

const DAY_MS = 86_400_000;

type Said = Pick<SchedulingView, "messageId" | "kind" | "options" | "answered" | "unsure" | "event">;

/**
 * What the conversation says beside the events made from it: a time already saved is `saved`, a change or a cancellation is
 * only one when there's an event it can mean (one, from an earlier message), and an event nothing later speaks of shows as saved.
 */
export function withEvents(said: ConversationScheduling | null, events: readonly ScheduledEvent[], order: (messageId: number) => number, sentAt?: (messageId: number) => number): Said | null {
  const saved = (event: ScheduledEvent, messageId = event.messageId, answered = true, options: TimeOption[] = []): Said => ({ messageId, kind: "saved", options, answered, unsure: false, event });
  if (!said) return events.length === 1 ? saved(events[0]!) : null;
  const known = events.filter((e) => order(e.messageId) <= order(said.messageId));
  const alone = known.length === 1 ? known[0]! : null;
  // it's there, and this mail may say otherwise: never only "In your calendar"
  const doubted = (): Said | null => alone && { ...saved(alone, said.messageId), unsure: true };
  if (said.kind === "unsure") return doubted();
  // the same meeting may have been saved from any message of the conversation; a time it's called by has to be its own
  const named = said.kind === "cancelled" ? said.at : said.kind === "moved" ? said.from : null;
  const means = (e: ScheduledEvent) => !named || (named.allDay ? e.startMs < (named.endMs ?? named.startMs + DAY_MS) && e.endMs > named.startMs : e.startMs === named.startMs);
  const meant = known.filter(means);
  const only = meant.length === 1 ? meant[0]! : null;
  if (said.kind === "cancelled") return only ? { messageId: said.messageId, kind: "cancelled", options: [], answered: said.byUser, unsure: false, event: only } : doubted();
  const options = said.kind === "agreed" ? [said.option] : said.options;
  const answered = said.kind === "agreed" || (said.kind === "moved" && said.answered);
  const at = (e: ScheduledEvent) => (e.allDay ? undefined : options.find((o) => (o.window && o.endMs !== null ? e.startMs >= o.startMs && e.startMs < o.endMs : e.startMs === o.startMs)));
  // the same start with another length ("can we make it an hour?") is a change too
  const longer = (e: ScheduledEvent) => said.kind === "moved" && !e.allDay && options.some((o) => o.startMs === e.startMs && !o.window && o.endMs !== null && o.endMs !== e.endMs);
  const same = events.find((e) => at(e) && !longer(e));
  if (same) return saved(same, said.messageId, answered, [{ ...at(same)!, startMs: same.startMs }]);
  // put somewhere else by hand: what it was made from, or last set from (an Update, the time as the user put it right), doesn't ask again
  const own = events.find((e) => e.messageId === said.messageId);
  if (own) return saved(own);
  if (said.kind === "moved" && only) return { messageId: said.messageId, kind: "moved", options, answered, unsure: false, event: only };
  // changed since it was said, as a later message asked ("Thursday now needs to be 4"): what it said is old news (plan 514)
  const since = sentAt && alone && alone.updatedMs > sentAt(said.messageId) ? alone : undefined;
  if (since) return saved(since);
  // a move of something never saved here is a time like any other: offered, or said by the user themselves
  return { messageId: said.messageId, kind: said.kind === "agreed" || answered ? "agreed" : "proposed", options, answered, unsure: false, event: null };
}
