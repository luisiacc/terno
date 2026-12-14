import { sendLaterTomorrow } from "@terno/core";

/**
 * What Send later asked for (plan 94): a time, and for a reply (plan 435) whether a reply that comes first stops it.
 * Taken as it was picked, through every question Send may ask before it goes (plan 449, Codex 1: one value, never
 * rebuilt on the way).
 */
export interface Later {
  readonly at: number;
  readonly unlessReply?: boolean;
}

/**
 * Plan 435: a draft that can wait for an answer: a reply, still in its conversation (sent from another account it has
 * none: Terno would never see the answer there)
 */
export const canWaitForReply = (d: { mode: string; inReplyToMessageId?: number | null; threadId: number | null }): boolean =>
  (d.mode === "reply" || d.mode === "replyAll") && d.inReplyToMessageId != null && d.threadId !== null;

/** A time a sentence asked for (plan 446): `exact`, the words named it, so Send itself schedules it; else only offered. */
export interface AskedAt {
  at: number;
  exact: boolean;
}

/** Plan 448: what Send itself does with a time a sentence asked: schedules an exact one while it's ahead; a guess, or one gone by, isn't Send's */
export const sendsAt = (asked: AskedAt | null | undefined, now: number): number | null => (asked?.exact && asked.at > now ? asked.at : null);

/**
 * Plan 448 (Codex's code review, 1 and 7): what Send does with the time it shows: that time, never one looked at again (a
 * time gone by while it showed is refused by `sendDraft`, never sent at once under a label that promised later), with
 * "Don't send if they reply" when the switch is on and the draft can wait for a reply (the desktop's plan 446, 4).
 */
export const askedSend = (shown: number | null, o: { reply: boolean; unlessReply: boolean }): Later | undefined =>
  shown === null ? undefined : { at: shown, ...(o.reply && o.unlessReply && { unlessReply: true }) };

/**
 * Plan 449 §2: what Send later offers, the composer's and a scheduled send's alike. `asked`: the sentence's time while
 * it's ahead; `nowToo`: Send now is offered too, since with an exact asked time Send itself schedules it (Codex 12);
 * `pickStart`: where Pick a date… opens, the current time while it's ahead, else tomorrow's preset (the desktop's rule,
 * Codex 2).
 */
export function sendLaterChoices(now: number, o: { asked?: AskedAt | null; current?: number | null } = {}): { asked: number | null; nowToo: boolean; tomorrow: number; pickStart: number } {
  const tomorrow = sendLaterTomorrow(new Date(now));
  const asked = o.asked && o.asked.at > now ? o.asked.at : null;
  return { asked, nowToo: asked !== null && o.asked!.exact, tomorrow, pickStart: o.current != null && o.current > now ? o.current : tomorrow };
}
