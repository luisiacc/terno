/**
 * Plan 477 §6: the read or unread acts the person just made on a list's row (a swipe, the row's menu), so its unread dot
 * answers that act and nothing else: a conversation read by opening it, or by another device, or a row recycled while
 * scrolling sets its dot at once (Codex's critique, 11), and so does the reader's own act (its list comes back to it
 * set: Codex's code review, 5). Each is taken once, by the dot it was for, and forgotten after a few seconds.
 */
const KEEP_MS = 4000;
const acts = new Map<number, { unread: boolean; at: number }>();

export function noteReadAct(threadId: number, unread: boolean, now = Date.now()): void {
  // one no dot took (its row scrolled away) goes as the next is noted: the map holds only the last few seconds' (Codex's code review, 11)
  for (const [id, act] of acts) if (now - act.at > KEEP_MS) acts.delete(id);
  acts.set(threadId, { unread, at: now });
}

/** whether the dot of `threadId`, now `unread`, answers an act just made: once */
export function takeReadAct(threadId: number, unread: boolean, now = Date.now()): boolean {
  const act = acts.get(threadId);
  if (!act) return false;
  acts.delete(threadId);
  return act.unread === unread && now - act.at <= KEEP_MS;
}

/** how many acts are held (tests) */
export const heldReadActs = (): number => acts.size;
