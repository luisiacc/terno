/**
 * Opening a conversation reads it, once per opening: after that, Mark Unread from the reader stays unread until it's
 * opened again (Astra's review of plan 377 step 3, 6). `looked`: this opening has seen the conversation.
 */
export function readOnOpen(looked: boolean, at: { loaded: boolean; unread: boolean; preview: boolean }): { looked: boolean; mark: boolean } {
  if (looked || !at.loaded || at.preview) return { looked, mark: false };
  return { looked: true, mark: at.unread };
}
