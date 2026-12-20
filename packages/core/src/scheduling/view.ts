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

const DAY_MS = 86_400_000;

type Said = Pick<SchedulingView, "messageId" | "kind" | "options" | "answered" | "event">;

/**
 * What the conversation says beside the events made from it: a time already saved is `saved`, a change or a cancellation is
 * only one when there's an event it can mean (one, from an earlier message), and an event nothing later speaks of shows as saved.
 */
export function withEvents(said: ConversationScheduling | null, events: readonly ScheduledEvent[], order: (messageId: number) => number): Said | null {
  const saved = (event: ScheduledEvent, messageId = event.messageId, answered = true, options: TimeOption[] = []): Said => ({ messageId, kind: "saved", options, answered, event });
  if (!said) return events.length === 1 ? saved(events[0]!) : null;
  // the same meeting may have been saved from any message of the conversation; a time it's called by has to be its own
  const named = said.kind === "cancelled" ? said.at : said.kind === "moved" ? said.from : null;
  const means = (e: ScheduledEvent) => !named || (named.allDay ? e.startMs < named.startMs + DAY_MS && e.endMs > named.startMs : e.startMs === named.startMs);
  const meant = events.filter((e) => order(e.messageId) <= order(said.messageId) && means(e));
  const only = meant.length === 1 ? meant[0]! : null;
  if (said.kind === "cancelled") return only ? { messageId: said.messageId, kind: "cancelled", options: [], answered: said.byUser, event: only } : null;
  const options = said.kind === "proposed" ? said.options : [said.option];
  const answered = said.kind === "agreed" || (said.kind === "moved" && said.answered);
  const at = (e: ScheduledEvent) => (e.allDay ? undefined : options.find((o) => (o.window && o.endMs !== null ? e.startMs >= o.startMs && e.startMs < o.endMs : e.startMs === o.startMs)));
  const same = events.find(at);
  if (same) return saved(same, said.messageId, answered, [{ ...at(same)!, startMs: same.startMs }]);
  if (said.kind === "moved" && only) return { messageId: said.messageId, kind: "moved", options, answered, event: only };
  // a move of something never saved here is a time like any other: offered, or said by the user themselves
  return { messageId: said.messageId, kind: said.kind === "agreed" || answered ? "agreed" : "proposed", options, answered, event: null };
}
