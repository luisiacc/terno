/**
 * Plan 37: whether a message's remote pictures load. The setting says always, or this message was allowed (its "Load
 * images", for the session). Local mode doesn't decide this: loading is the user's explicit choice in either mode.
 * "Always" never reaches spam (plan 154); a click still does.
 */
export function remoteAllowed(messageId: number, settings: { remoteImages: "ask" | "always"; spam?: boolean }, allowed: ReadonlySet<number>): boolean {
  return (settings.remoteImages === "always" && !settings.spam) || allowed.has(messageId);
}

/**
 * Whether a conversation's mail counts as spam for its pictures: in Spam, or holding any message that is (the rest of
 * it is read alongside, so none of it loads on its own: Astra's review of plan 397 step 3, 2)
 */
export function spamConversation(thread: { inSpam: boolean; hasSpam?: boolean }): boolean {
  return thread.inSpam || thread.hasSpam === true;
}
