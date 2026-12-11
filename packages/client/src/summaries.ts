import type { MessageDetail, ThreadSummary } from "@terno/core";

/**
 * Plan 132 and plan 279's rules for a conversation's summary, for every host (moved from the web for the phone, plan 380):
 * where one is offered, and where the unread mail a reader showed began (`since`).
 */

/** Never offered in spam or trash, nor with one spam message in the thread (plan 132 revision 1). */
export const summarizable = (t: Pick<ThreadSummary, "inSpam" | "inTrash" | "hasSpam"> | undefined): boolean => !!t && !t.inSpam && !t.inTrash && !t.hasSpam;

/** where the run began, and how many messages the conversation had then: what came after is mail that arrived since */
export interface ShownUnread {
  id: number;
  count: number;
}

export type Shown = Pick<MessageDetail, "id" | "isRead" | "isSent" | "isTrash" | "isSpam" | "isDraft">;

/**
 * Plan 279: where the last run of unread mail began in a conversation's showing, given what was kept (`was`) and the
 * messages drawn now; `fresh`: the first drawing of a new showing. Undefined: nothing is kept. The backend's rule: the run
 * after the last message that's yours or read, over what isn't trash or spam, so a reminder left unread further up doesn't
 * take in what was read after it (Codex code review 2, 6). Within a showing the earliest start wins.
 */
export function nextShownUnread(was: ShownUnread | undefined, all: readonly Shown[], fresh: boolean): ShownUnread | undefined {
  // drafts aren't the conversation either: a draft synced from elsewhere would end the run (Astra review 9)
  const messages = all.filter((m) => !m.isTrash && !m.isSpam && !m.isDraft);
  let anchor = messages.length - 1;
  while (anchor >= 0 && !messages[anchor]!.isRead && !messages[anchor]!.isSent) anchor--;
  const start = anchor + 1;
  const run = start < messages.length ? { id: messages[start]!.id, count: messages.length } : null;
  const at = was ? messages.findIndex((m) => m.id === was.id) : -1;
  if (fresh) {
    // shown again with nothing unread (read in the last showing, back a moment later): the last one holds while nothing
    // has arrived since (Fable review, round 2: 10)
    if (run) return run;
    return at < 0 || messages.length !== was!.count ? undefined : was;
  }
  if (!run) return was;
  // within a showing an earlier start wins (a cached copy drawn read came back unread), but a run of only mail that
  // arrived during the showing, after what was read in it, starts afresh (Fable review, round 2: 9)
  return at < 0 || start < at || (start > at && start >= was!.count) ? run : was;
}

/** any change of the messages or their bodies (or whether each is in the trash) may change what the backend can show */
export const summarySources = (messages: readonly Pick<MessageDetail, "id" | "bodyState" | "isTrash">[]): string => messages.map((m) => `${m.id}:${m.bodyState}:${m.isTrash ? 1 : 0}`).join(",");
