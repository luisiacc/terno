// Plan 520: "Can you join this one?" above a forward is asked about the forward's one time. What's forwarded is read on its
// own, by its own date, and only a time that can't be another offers anything: silence over a wrong time.

import { regionClock } from "../zone-clock";
import { notAMeeting, readScheduling, type TimeOption } from "./intent";
import { dayEndMs, DAYISH, findTimes, lengthIn, type FindTimesOptions } from "./find-times";
import { fold } from "./fold";
import { sentencesOf } from "./sentences";
import { writtenText } from "../writing/extract";

/** what it passes on is in no other message here (Outlook's forward says "Original Message" too) */
export const FORWARD_LINE = /^[>\s]*(?:-{2,}\s*)?(?:begin forwarded message|forwarded message|inicio del mensaje reenviado|mensaje reenviado|original message|mensaje original)\b/im;
/** the marker alone on its line, never one inside what a reply quotes, nor "Original message attached" (Astra's review) */
const MARKER = /^[^\S\n]*(?:-{2,}[^\S\n]*)?(?:begin forwarded message|forwarded message|inicio del mensaje reenviado|mensaje reenviado|original message|mensaje original)[^\S\n]*(?:-{2,})?[^\S\n]*:?[^\S\n]*$/im;
const HEADER = /^[^\S\n]*\*?(?:from|date|sent|to|cc|subject|reply-to|de|fecha|enviado(?: el)?|para|asunto|cc|enviado por)\*?[^\S\n]*:.*$/i;
const DATED = /^[^\S\n]*\*?(?:date|sent|fecha|enviado(?: el)?)\*?[^\S\n]*:(.*)$/i;
const DAY_MS = 86_400_000;
/** how far back a forward's own date is looked for: an older one is read as if it had none */
const DATE_BACK_MS = 60 * DAY_MS;
/** a forward's header is a few lines; past them it's what it forwards */
const HEADER_LINES = 12;
/** a meeting further ahead than this, forwarded, may be last year's date read as next year's */
const AHEAD_MS = 90 * DAY_MS;
/** the clocks of a forward and of its header's sender may be a little apart */
const SKEW_MS = 10 * 60_000;

export interface ForwardParts {
  /** the words above it, as written */
  above: string;
  /** what it forwards, without its header */
  body: string;
  /** when what it forwards was sent, by its header; null: it doesn't say */
  sentAt: number | null;
}

/** The text split at its forward, and the forward's own date. Null: it forwards nothing. */
export function forwardParts(text: string, o: { sentAt: number; zone: string }): ForwardParts | null {
  const marker = MARKER.exec(text);
  if (!marker) return null;
  const lines = text.slice(marker.index + marker[0].length).split("\n");
  let i = 0;
  let headed = false;
  let sentAt: number | null = null;
  for (; i < lines.length && i < HEADER_LINES; i++) {
    const line = lines[i]!;
    // a blank line before the header ("Begin forwarded message:", then a blank) is the marker's; after it, the body starts
    if (!line.trim()) {
      if (headed) break;
      continue;
    }
    if (!HEADER.test(line)) break;
    headed = true;
    const dated = DATED.exec(line);
    if (dated && sentAt === null) sentAt = headerDate(dated[1]!, o);
  }
  return { above: text.slice(0, marker.index), body: lines.slice(i).join("\n").replace(/^\s*\n/, ""), sentAt };
}

/**
 * When what's forwarded was sent, by its header: never after the forward, and never one in another zone, where "tomorrow"
 * from its sender's evening is another day than from the reader's (Astra's review). Null: it can't be told.
 */
function headerDate(said: string, o: { sentAt: number; zone: string }): number | null {
  // without its weekday: "mar, 20 oct" would be March's (martes)
  const found = findTimes(said.replace(/^\s*\p{L}{2,10}\.?,/u, ""), { sentAt: o.sentAt - DATE_BACK_MS, zone: o.zone });
  const at = found.length === 1 ? found[0]! : null;
  return at && at.sure && at.zone === null && at.startMs <= o.sentAt + SKEW_MS ? Math.min(at.startMs, o.sentAt) : null;
}

/**
 * A message's words as scheduling reads them, the backend's and the evals' alike: its own (`words`), with what it forwards
 * for `unclear` (`whole`: no header, whose dates are no time left unread), and what it forwards by its own date.
 */
export function scheduledWords(text: string, o: { sentAt: number; zone: string }): { words: string; whole: string; forwarded?: { text: string; sentAt: number | null } } {
  const parts = forwardParts(text, o);
  if (!parts) {
    const words = writtenText(text);
    // a forward a reply quotes is still read whole for what may be in it
    return { words, whole: FORWARD_LINE.test(text) ? text : words };
  }
  const words = writtenText(parts.above);
  const forwarded = { text: writtenText(parts.body), sentAt: parts.sentAt };
  return { words, whole: `${words}\n\n${forwarded.text}`, forwarded };
}

/** it asks the user to take part: join, attend, come, be there */
const JOINS = new RegExp(
  [
    String.raw`\b(?:can|could|would|will) (?:you|u)(?: \w+){0,2}? (?:join|attend|come to|come|make it|be there|sit in|go to)\b(?! over\b)`,
    String.raw`\b(?:pls|please|plz) (?:join|attend|come)\b`,
    String.raw`\bare (?:you|u) (?:free|available|around) (?:for|to)\b`,
    String.raw`\b(?:puedes|podrias|podes|pueden|podrian|quieres|quieren|te animas a)(?: \w+){0,2}? (?:sumarte|sumarse|unirte|unirse|asistir|venir|ir|estar)\b`,
    String.raw`\bte (?:sumas|unes|apuntas)\b`,
  ].join("|"),
);
/** a time they aren't sure of yet isn't one to offer anyone */
const TENTATIVE = /\b(?:maybe|perhaps|tentative(?:ly)?|tbc|tbd|pencil(?:led|ed)? in|to be confirmed|quizas?|tal vez|provisional|por confirmar)\b/;

/** it says not to: "please do not join", "no need to come", "you don't have to attend" */
const NOT_ASKED = /\b(?:do not|don'?t|no need to|not|never|no hace falta|no es necesario|no tienes que|no)\b(?: \w+){0,3}? (?:join|attend|come|be there|sumarte|unirte|asistir|venir)\b/;

/** Words above a forward that ask the user to join what it forwards, naming no time of their own. */
export const asksToJoin = (above: string, o: FindTimesOptions): boolean => {
  const words = fold(above);
  return JOINS.test(words) && !NOT_ASKED.test(words) && !DAYISH.test(words) && !findTimes(above, o).length;
};

/**
 * The one time what's forwarded is about, as an offer to join it; null when there's none, more than one, or it could be
 * another. `words`: what's forwarded, without its header, history or signature; `sentAt`: its own date (null: unknown),
 * then a time only counts with its date said; `forwardedAt`: when it was forwarded.
 */
export function forwardedTime(words: string, o: { sentAt: number | null; forwardedAt: number; zone: string; weekStartsOn?: 0 | 1 }): TimeOption | null {
  if (!words.trim()) return null;
  const at = (sentAt: number) => {
    const read = { sentAt, zone: o.zone, weekStartsOn: o.weekStartsOn };
    const sentences = sentencesOf(words);
    // read as of a time being talked about, for "is cancelled" needn't name what it calls off
    const r = readScheduling(words, { ...read, offered: true });
    if (r.cancels || r.declines || r.moves) return null;
    // every time it names is the one time, said plainly: an unsure other, a window or "after 3" is a choice of theirs, never
    // one to leave out (Astra's review); a day said alone is that time's own day
    const found = findTimes(words, read, sentences);
    const clocks = found.filter((t) => !t.allDay);
    const starts = new Set(clocks.map((t) => t.startMs));
    if (starts.size !== 1 || clocks.some((t) => !t.sure || t.window || t.limit || t.or !== null)) return null;
    const [t] = clocks as [(typeof clocks)[number]];
    if (found.some((d) => d.allDay && (t.startMs < d.startMs || t.startMs >= dayEndMs(d.startMs, d.zone && regionClock(d.zone) ? d.zone : o.zone)))) return null;
    const ends = new Set(clocks.map((c) => c.endMs).filter((e) => e !== null));
    // the sentence that says it isn't of something over or due; and nothing in it is tentative, for the same time said again
    // further on is one sentence `findTimes` doesn't name ("Friday at 1pm. Friday at 1pm is tentative.", Astra's review)
    if (ends.size > 1 || clocks.some((c) => notAMeeting(fold(sentences[c.sentence] ?? ""))) || TENTATIVE.test(fold(words))) return null;
    // its own length or none: never an earlier meeting's of the conversation (Astra's critique)
    const lengthMs = lengthIn(words) ?? r.lengthMs;
    return { startMs: t.startMs, endMs: [...ends][0] ?? (lengthMs ? t.startMs + lengthMs : null), window: false, zone: t.zone };
  };
  // with no date of its own, only one whose date is said: read from eight days before, a weekday or "tomorrow" is another
  const time = at(o.sentAt ?? o.forwardedAt);
  // past, or so far ahead it may be an old date taken for next year's (Astra's review)
  if (!time || time.startMs <= o.forwardedAt || time.startMs > o.forwardedAt + AHEAD_MS) return null;
  if (o.sentAt === null && at(o.forwardedAt - 8 * DAY_MS)?.startMs !== time.startMs) return null;
  return time;
}
