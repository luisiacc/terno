import { fold } from "./fold";

/**
 * Plan 522: which day a weekday alone means in words that change something arranged: "push the recce to fri", said a week
 * before a Thursday's. It's reckoned from the event, never guessed: two days it may be are both offered, for the user to
 * pick. Days are dates as written ("2026-10-30"), so this knows no zone and no clock.
 */
export type MoveWay = "later" | "earlier" | "either";

const DAY_MS = 86_400_000;
const noon = (day: string) => Date.parse(`${day}T12:00:00Z`);
export const dayPlus = (day: string, n: number): string => new Date(noon(day) + n * DAY_MS).toISOString().slice(0, 10);
export const weekdayOf = (day: string): number => new Date(noon(day)).getUTCDay();

/** "Move it forward" and "push it forward" are said of both ways, so they say neither */
const LATER = /\b(?:push(?:ed|ing)?(?!(?: [\w'-]+){0,5}? (?:up|forward|earlier)\b)|postpon\w+|delay(?:ed|ing)?|put(?:ting)?(?: [\w'-]+){0,4} (?:back|off)|(?:move|bump|shift)(?:d|ed|ing)?(?: [\w'-]+){0,4} back|aplaz\w+|pospon\w+|(?:a|re)tras(?:ar|amos|emos|o|a)(?:l[oa])?)\b/;
const EARLIER = /\b(?:(?:bring|bringing|brought|pull|pulled|pulling)(?: [\w'-]+){0,4} (?:forward|in)|(?:push|move|bump)(?:d|ed|ing)?(?: [\w'-]+){0,4} up|adelant\w+)\b/;
const wayOf = (words: string): MoveWay => {
  const [later, earlier] = [LATER.test(words), EARLIER.test(words)];
  return later === earlier ? "either" : later ? "later" : "earlier";
};
/** what was moved already is as likely something else ("they pushed our review") */
const DONE = /\b(?:pushed|moved|bumped|delayed|postponed|brought|pulled)\b/;

/** Which way words move something to a day, by those right before it, or a sentence before it that names no day of its own. */
export function wayTo(before: string, previous: string | undefined, namesADay: RegExp): MoveWay {
  const own = wayOf(fold(before).split(/[,;.!?—]/).at(-1)!);
  if (own !== "either" || previous === undefined) return own;
  const said = fold(previous);
  return namesADay.test(said) || DONE.test(said) ? "either" : wayOf(said);
}

/**
 * The day, or the two, soonest first: the first one after the event's when it moves later, the last one before it when
 * earlier; else the next one after the mail and the one nearest the event, when they aren't the same. Null: it's the event's
 * own weekday, which means its own day, or the mail's, which may be that very day.
 */
export function daysMeant(weekday: number, event: string, sent: string, way: MoveWay): string[] | null {
  const after = (weekday - weekdayOf(event) + 7) % 7;
  if (!after) return null;
  if (way === "later") return [dayPlus(event, after)];
  if (way === "earlier" && dayPlus(event, after - 7) > sent) return [dayPlus(event, after - 7)];
  if (weekday === weekdayOf(sent)) return null;
  const next = dayPlus(sent, (weekday - weekdayOf(sent) + 7) % 7);
  const near = dayPlus(event, after > 3 ? after - 7 : after);
  return near <= sent ? [next] : [...new Set([next, near])].sort();
}
