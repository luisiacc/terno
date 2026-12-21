import type { ReadConversation, ScheduledMessage } from "./conversation";
import { fold } from "./fold";
import { MAX_TEXT } from "./sentences";
import { regionClock } from "../zone-clock";

/**
 * Plan 511 (the test team's third round): whether the rules can be taken at their word. They read a time when its words are
 * ones they know, and miss or misplace the rest ("call time 6:30am sat, wrap by 5"), so a conversation holding a clock they
 * made nothing of is unclear, whatever they said about the others; and so is one that may change what's in the calendar in
 * words they didn't take for a change. Then the user's AI reads it, where it may. Cheap, and no judgement of its own.
 */
export function unclear(messages: readonly ScheduledMessage[], read: ReadConversation, o: { zone: string; events: readonly { messageId: number; startMs: number; endMs: number }[] }): boolean {
  // a list's mail, and a conversation that lies behind it, waits on no one
  const people = messages.filter((m) => !m.list);
  const last = people.at(-1);
  if (!last || dealtWith(messages, o.events)) return false;
  // it changes something, and can't say how
  const { said } = read;
  if (said?.kind === "unsure") return true;
  // a machine's mail states times that are nobody's to attend (an auto-debit): its words alone don't tell
  if (said && messages.find((m) => m.id === said.messageId)?.automated) return true;
  const known = new Set<number>();
  for (const t of [...read.named, ...o.events.map((e) => ({ ...e, zone: null }))]) {
    for (const zone of [o.zone, t.zone]) {
      const there = zone && regionClock(zone);
      if (!there) continue;
      for (const ms of [t.startMs, t.endMs]) if (ms !== null) known.add(Math.round(there(ms) / 60_000) % (12 * 60));
    }
  }
  if (people.some((m) => clocksIn(m.text).some((minutes) => !known.has(minutes)))) return true;
  // it took back what was asked, and that's read
  if (read.withdrawn === last.id) return false;
  // the newest word is another message's, and nothing was made of it
  if (last.mine || said?.messageId === last.id || !(said || o.events.some((e) => e.messageId !== last.id))) return false;
  if (unreadAnswer(messages, read, o)) return true;
  return (said !== null && clocksIn(last.text).length > 0) || CHANGE.test(fold(last.text.slice(0, MAX_TEXT)));
}

/**
 * Plan 522: the event made or last set from the newest message someone else sent. Its Add or Update was pressed, and the
 * line says the event is there however that message is read (`withEvents`): nothing is left to read it for.
 */
export function dealtWith<E extends { messageId: number }>(messages: readonly ScheduledMessage[], events: readonly E[]): E | null {
  const newest = messages.findLast((m) => !m.mine && !m.list);
  return (newest && events.find((e) => e.messageId === newest.id)) ?? null;
}
/** words that may move, shorten or end what's in the calendar, or name a day it isn't on */
const CHANGE = /\b(?:off|drop(?:ping)?|cancel\w*|anul\w*|mov\w+|push\w*|shift\w*|swap\w*|instead|rather|later|earlier|late|longer|shorter|extend\w*|alarg\w*|acort\w*|can'?t|cannot|won'?t|unable|no longer|postpon\w*|pospon\w*|aplaz\w*|resched\w*|reprogram\w*|reagend\w*|rebook\w*|skip\w*|scrap\w*|another (?:day|time)|rain ?check|unfortunately|lamentablemente|no (?:puedo|podemos|podre|podremos)|cambi\w+|pas(?:ar|emos|amos)\w*|dej(?:ar|emos|amos)\w*|mejor|suspend\w*|(?:mon|tues|wednes|thurs|fri|satur|sun)day|lunes|martes|miercoles|jueves|viernes|sabado|domingo|tomorrow|tmrw|tonight|manana)\b/;

/** a clock as anyone writes one: "6:30am", "14-22", "at 5", "8–11am", "17h", "1230 today", noon; minutes past twelve */
const CLOCKS = /(?<![\d/.:$€£#-])(?:(\d{1,2})[:.](\d{2})(?![\d/.])|(\d{1,2})(?=\s?[ap]\.?\s?m\b|\s?h(?:rs?)?\b|ish\b)|(?<=\b(?:at|by|to|after|before|until|till|from|around|about|a las?|las|de|hasta|tipo|call|now) )(\d{1,2})(?=\s*(?:$|[,.;!?)\n–—-]|\b(?:or|and|on|today|tomorrow|tmrw|tonight|ok|works?|o|y|if|for|instead|not|de la|en)\b))|(\d{1,2})(?=\s?(?:-|–|—|to)\s?\d{1,2}(?::\d{2})?\s?(?:[ap]\.?m\b|$|[^\d/%-]))|(?<=\d\s?(?:-|–|—)\s?)(\d{1,2})(?=\s*(?:[ap]\.?m\b|$|[\s,.;!?)]))|([01]\d|2[0-3])([0-5]\d)(?=\s*(?:today|tomorrow|tmrw|tonight|hrs?|h\b|on\b|for\b)))|\b(noon|midday|midnight|mediodia|medianoche)\b|^\W*(\d{1,2}) (?:is|works|ok|good|fine)\b/gim;
function clocksIn(text: string): number[] {
  return [...fold(text.slice(0, MAX_TEXT)).matchAll(CLOCKS)].flatMap((m) => {
    if (m[9]) return [0];
    const h = Number(m[1] ?? m[3] ?? m[4] ?? m[5] ?? m[6] ?? m[7] ?? m[10]);
    const min = Number(m[2] ?? m[8] ?? 0);
    return h > 24 || min > 59 ? [] : [(h % 12) * 60 + min];
  });
}

/**
 * Plan 515: the newest message, when it answers times still open and saved nowhere yet in words the rules took nothing from
 * ("go with the second one", "Tuesday's better"). What's offered may be settled by it: the line would offer it still. Never
 * the user's own, a copy's, a machine's or a list's.
 */
export function unreadAnswer(messages: readonly ScheduledMessage[], { said }: ReadConversation, o: { events: readonly { messageId: number }[] }): ScheduledMessage | null {
  const last = messages.filter((m) => !m.list).at(-1);
  if (!last || !said || last.mine || last.automated || last.copied || said.messageId === last.id) return null;
  if (!(said.kind === "proposed" || (said.kind === "moved" && !said.answered))) return null;
  // what's offered was saved since (from it or a later message): the line says so, and offers nothing. An event from before
  // it, a move of it still to answer, still asks (Astra's review)
  const at = (id: number) => messages.findIndex((m) => m.id === id);
  return o.events.some((e) => at(e.messageId) >= at(said.messageId)) ? null : last;
}

