/**
 * Opening a conversation reads it, once per opening: after that, Mark Unread from the reader stays unread until it's
 * opened again (Astra's review of plan 377 step 3, 6). `looked`: this opening has seen the conversation.
 */
export function readOnOpen(looked: boolean, at: { loaded: boolean; unread: boolean; preview: boolean; outside?: boolean }): { looked: boolean; mark: boolean } {
  // plan 382 (Astra's review, 9): one outside the space isn't shown, so it isn't read
  if (looked || !at.loaded || at.preview || at.outside) return { looked, mark: false };
  return { looked: true, mark: at.unread };
}

/**
 * Plan 382 (Astra's review, 9): a conversation outside the space (`ids`, its accounts; null: every account) isn't shown,
 * read or acted on: a switch of space with it open takes the reader back to the space's list.
 */
export const outsideSpace = (ids: readonly number[] | null, accountId: number): boolean => ids !== null && !ids.includes(accountId);
