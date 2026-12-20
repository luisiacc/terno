// Plan 520: "Can you join this one?" above a forward is asked about the forward's one time. What's forwarded is read on its
// own, by its own date, and only a time that can't be another offers anything: silence over a wrong time.

import { notAMeeting, readScheduling, type TimeOption } from "./intent";
import { DAYISH, findTimes, lengthIn, type FindTimesOptions } from "./find-times";
import { fold } from "./fold";
import { sentencesOf } from "./sentences";

/** what it passes on is in no other message here (Outlook's forward says "Original Message" too) */
export const FORWARD_LINE = /^[>\s]*(?:-{2,}\s*)?(?:begin forwarded message|forwarded message|inicio del mensaje reenviado|mensaje reenviado|original message|mensaje original)\b/im;
/** the marker itself, never one inside what a reply quotes */
const MARKER = /^[^\S\n]*(?:-{2,}[^\S\n]*)?(?:begin forwarded message|forwarded message|inicio del mensaje reenviado|mensaje reenviado|original message|mensaje original)\b.*$/im;
const HEADER = /^[^\S\n]*\*?(?:from|date|sent|to|cc|subject|reply-to|de|fecha|enviado(?: el)?|para|asunto|cc|enviado por)\*?[^\S\n]*:.*$/i;
const DATED = /^[^\S\n]*\*?(?:date|sent|fecha|enviado(?: el)?)\*?[^\S\n]*:(.*)$/i;
const DAY_MS = 86_400_000;
/** how far back a forward's own date is looked for: an older one is read as if it had none */
const DATE_BACK_MS = 60 * DAY_MS;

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
  let sentAt: number | null = null;
  for (; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.trim()) {
      // the header's own blank lines come before anything it heads
      if (i === 0 || lines.slice(i + 1).find((l) => l.trim())?.match(HEADER)) continue;
      break;
    }
    if (!HEADER.test(line)) break;
    const dated = DATED.exec(line);
    if (dated && sentAt === null) {
      // without its weekday: "mar, 20 oct" would be March's (martes)
      const [at] = findTimes(dated[1]!.replace(/^\s*\p{L}{2,10}\.?,/u, ""), { sentAt: o.sentAt - DATE_BACK_MS, zone: o.zone }).filter((t) => t.sure && t.startMs <= o.sentAt + DAY_MS);
      sentAt = at ? Math.min(at.startMs, o.sentAt) : null;
    }
  }
  return { above: text.slice(0, marker.index), body: lines.slice(i).join("\n").replace(/^\s*\n/, ""), sentAt };
}

/** it asks the user to take part: join, attend, come, be there */
const JOINS = new RegExp(
  [
    String.raw`\b(?:can|could|would|will) (?:you|u)(?: \w+){0,2}? (?:join|attend|come|make it|be there|sit in|go to|go)\b`,
    String.raw`\b(?:pls|please|plz) (?:join|attend|come)\b`,
    String.raw`\bjoin (?:us|me|them|this|in|the (?:call|meeting|session))\b`,
    String.raw`\bare (?:you|u) (?:free|available|around) (?:for|to)\b`,
    String.raw`\b(?:puedes|podrias|podes|pueden|podrian|quieres|quieren|te animas a)(?: \w+){0,2}? (?:sumarte|sumarse|unirte|unirse|asistir|venir|ir|estar)\b`,
    String.raw`\bte (?:sumas|unes|apuntas)\b`,
  ].join("|"),
);
/** a time they aren't sure of yet isn't one to offer anyone */
const TENTATIVE = /\b(?:maybe|perhaps|tentative(?:ly)?|tbc|tbd|pencil(?:led|ed)? in|to be confirmed|quizas?|tal vez|provisional|por confirmar)\b/;

/** Words above a forward that ask the user to join what it forwards, naming no time of their own. */
export const asksToJoin = (above: string, o: FindTimesOptions): boolean => {
  const words = fold(above);
  return JOINS.test(words) && !DAYISH.test(words) && !findTimes(above, o).length;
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
    const found = findTimes(words, read, sentences).filter((t) => t.sure && !t.allDay && !t.window && !t.limit && t.or === null);
    const starts = new Set(found.map((t) => t.startMs));
    if (starts.size !== 1) return null;
    const ends = new Set(found.map((t) => t.endMs).filter((e) => e !== null));
    const [t] = found as [(typeof found)[number]];
    const sentence = fold(sentences[t.sentence] ?? "");
    if (ends.size > 1 || notAMeeting(sentence) || TENTATIVE.test(sentence)) return null;
    // its own length or none: never an earlier meeting's of the conversation (Astra's critique)
    const lengthMs = lengthIn(words) ?? r.lengthMs;
    return { startMs: t.startMs, endMs: [...ends][0] ?? (lengthMs ? t.startMs + lengthMs : null), window: false, zone: t.zone };
  };
  // with no date of its own, only one whose date is said: read from eight days before, a weekday or "tomorrow" is another
  const time = at(o.sentAt ?? o.forwardedAt);
  if (!time || time.startMs <= o.forwardedAt) return null;
  if (o.sentAt === null && at(o.forwardedAt - 8 * DAY_MS)?.startMs !== time.startMs) return null;
  return time;
}
