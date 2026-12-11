/**
 * Plan 37: whether a message's remote pictures load. The setting says always, or this message was allowed (its "Load
 * images", for the session). Local mode doesn't decide this: loading is the user's explicit choice in either mode.
 * "Always" never reaches spam (plan 154); a click still does.
 */
export function remoteAllowed(messageId: number, settings: { remoteImages: "ask" | "always"; spam?: boolean }, allowed: ReadonlySet<number>): boolean {
  return (settings.remoteImages === "always" && !settings.spam) || allowed.has(messageId);
}
