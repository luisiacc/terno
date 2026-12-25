import { fold } from "./fold";

/**
 * Plan 511: an email's text as the sentences its times are read in, the same ones for where the times are (`find-times`) and
 * for what it does with them (`intent`). A clock people say in words is written as one here, and a sentence that turns one
 * time down and offers another ("Monday doesn't work — how about Wednesday at 1:30?") is two.
 */

/** an ask sits near the top, and a pasted document isn't one */
export const MAX_TEXT = 8_000;

/** it turns something down */
export const NO = /\b(?:can'?t|cannot|can not|won'?t|will not|doesn'?t|does not|don'?t|isn'?t|is not|not (?:free|available|able|going to|possible|work)|unable|unavailable|unfortunately|no longer|never|neither|rather not|tied up|conflict|busy|packed|(?:is|are|looks?|seems?) (?:a bit |too |pretty |really )?(?:tight|tough|hard|difficult))\b|\bno (?:puedo|podemos|podre|podremos|podria|me (?:va|viene|queda|sirve|funcionan?|es)|es posible|estoy|estare|hay|tengo|llego|alcanzo)\b|\bme (?:va|viene|queda) (?:fatal|muy mal|mal|imposible|complicado|dificil)\b|\b(?:imposible|ocupad[oa]|tampoco|lamentablemente|desafortunadamente)\b/;

const NUMBER = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const HOUR = `(?:${NUMBER.join("|")})`;
const digits = (word: string) => String(NUMBER.indexOf(word.toLowerCase()) + 1 || word);

/** the clocks said in words, as the digits the rest reads */
const IN_WORDS: readonly (readonly [RegExp, (...m: string[]) => string])[] = [
  [new RegExp(String.raw`\b(?:(half)|(?:a )?quarter) (past|to) (\d{1,2}|${HOUR})(?:(\s?[ap]\.?\s?m\b\.?)|\b)`, "giu"), (_, half, side, hour, meridiem = "") => {
    const h = Number(digits(hour!));
    if (side!.toLowerCase() === "past") return `${h}:${half ? "30" : "15"}${meridiem}`;
    if (half) return _!;
    const m = h === 12 && meridiem ? meridiem.replace(/[ap]/i, (c) => (c.toLowerCase() === "a" ? (c === "A" ? "P" : "p") : c === "P" ? "A" : "a")) : meridiem;
    return `${h === 1 ? 12 : h - 1}:45${m}`;
  }],
  // "mon 9ish" is a clock, never the 9th (plan 522)
  [/\b((?:mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)(?:day)?|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo) (?=\d{1,2}(?::\d{2})?\s?-?ish\b)/giu, (_, day) => `${day} at `],
  // "9ish", "3-ish", "around 9"
  [/\b(\d{1,2}(?::\d{2})?(?:\s?[ap]m)?)\s?-?ish\b/giu, (_, clock) => clock!],
  // "from two to four", "2:30 till four"
  [new RegExp(String.raw`\b(from|between) (${HOUR}) (to|till?|until|and) (${HOUR})\b`, "giu"), (_, lead, a, join, b) => `${lead} ${digits(a!)} ${join} ${digits(b!)}`],
  [new RegExp(String.raw`(\d(?:\s?[ap]m)?\s*(?:to|till?|until|-|–)\s*)(${HOUR})\b(?!\s+(?:minutes|hours|days|people))`, "giu"), (_, from, b) => from! + digits(b!)],
  [/(\d(?:\s?[ap]m)?\s*(?:to|till?|until|and|-|–)\s*)(midnight|noon|midday)\b/giu, (_, from, at) => `${from}${at!.toLowerCase() === "midnight" ? "12am" : "12pm"}`],
  [/\b(?:noon|midday)(?=\s*(?:to|till?|until|and|-|–)\s*\d)/giu, () => "12pm"],
  // "Monday 26th is 6:30am"
  [/\b((?:mon|tues|wednes|thurs|fri|satur|sun)day(?: \d{1,2}(?:st|nd|rd|th)?)?|tomorrow|today) is (?=\d{1,2}(?:[:.]\d{2}|\s?[ap]\.?m))/giu, (_, day) => `${day} at `],
  // "so 10 instead of 9"
  // (and not "we'll be 10 instead of 9", "10 instead of 9 chairs")
  [/(?<![:.\d]|\b(?:be|are|is|need|have|has|got|with|for|of|somos|seremos|son|hay|necesitamos|con|para) )\b(\d{1,2}) (instead of|rather than|en vez de|en lugar de) (\d{1,2})\b(?=\s*(?:[.,;!?)]|$))/gimu, (_, to, over, old) => `at ${to} ${over} at ${old}`],
  // "make it 7, not 8"
  [/\b(make (?:it|that)) (?=\d{1,2}(?::\d{2}|\.\d{2})?(?:\s?[ap]\.?m\b|\s*(?:[,.!?;]|$|not\b|instead\b|if\b|rather\b)))/gimu, (_, make) => `${make} at `],
  // "… at 8:00 p.m. Please let me know": that full stop ends a sentence too
  [/([ap]\.\s?m\.)\s+(?=(?:Please|Let|Would|Could|Can|Do|Does|Is|Are|We|I|If|It|The|This|That|My|Our|Both|Which|See|Looking|Thanks?|Mrs?|Ms|Dr|Sir|Por|Me|Si|Nos|Gracias)\b)/gu, (_, stop) => `${stop}\n`],
  // "7a-3p", and "tomorrow 14-22" as a shift is written
  [/\b(\d{1,2}(?::\d{2})?)([ap])\s?([-–]|to)\s?(\d{1,2}(?::\d{2})?)([ap])\b/giu, (_, a, x, join, b, y) => `${a}${x}m ${join} ${b}${y}m`],
  [/\b((?:today|tonight|tomorrow|tmrw|hoy|ma[ñn]ana|mon|tues?|wed|thurs?|fri|sat|sun|(?:mon|tues|wednes|thurs|fri|satur|sun)day|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo) )(\d{1,2})\s?[-–]\s?(1[3-9]|2[0-4])(?![\d:/.-])/giu, (all, day, a, b) => (Number(a) < Number(b) ? `${day}${a}:00 - ${b === "24" ? "00" : b}:00` : all!)],
  // "Thursday's meeting": its day
  [/\b((?:mon|tues|wednes|thurs|fri|satur|sun)day|tomorrow|today|tonight)['’]s\b/giu, (_, day) => day!],
  // "tomorrow (Friday)"
  [/\((\p{L}+)\)(?=\s+(?:at|from|a las?)\b)/giu, (_, day) => day!],
];

/** A line or a sentence each; "a.m.", "Oct.", "Ms." and "10.30" end none. */
const ENDS = /\n+|(?<=[!?])\s+|(?<=[^\s.]{2}(?<!\b(?:[ap]\.m|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec|ene|abr|ago|dic|mon|tue|wed|thu|fri|sat|sun|lun|mi[eé]|jue|vie|s[aá]b|dom|approx|aprox|mr|mrs|ms|dr|prof|st|av|ave|blvd|sr|sra|dra))\.)\s+(?=\S)|(?<=\p{L}\s\d)\.\s+(?=\p{Lu}[\p{L}'’]+\s)/iu;

/** where one sentence may really be two */
const JOINT = /\s*[—;]\s*|\s+(?:–|--?)\s+|,\s+/gu;
/** what starts an offer of its own */
const ASKS_ALONE = /^(?:how about|what about|can (?:we|you)|could (?:we|you)|would|shall we|que tal|podemos|podriamos)\b/;
/** or calls one off, for another: "scratch Monday, can we do Tuesday at 1?" (plan 522) */
const DROPS = /\bscra(?:p|tch)\b/;
const COUNTERS = /^(?:(?:so|but|and|sorry|maybe|perhaps|pero|y)[, ]+)*(?:how about|what about|can|could|would|shall|does|do|is|are|let'?s|i can|i could|i'?m free|we can|we could|que tal|podemos|podriamos|puedes?|te|le|mejor|nos)\b|^[^,]*\d[^,]*(?:\?|\b(?:ok|okay|instead|better|works?|fine|good|sirve|mejor|va bien)\W*$)/;

/** a sentence no one reads for a time, and the joints one worth reading has at most */
export const MAX_SENTENCE = 600;
const MAX_JOINTS = 24;

function clauses(sentence: string): string[] {
  if (sentence.length > MAX_SENTENCE) return [sentence];
  const joints = [...sentence.matchAll(JOINT)];
  if (!joints.length || joints.length > MAX_JOINTS) return [sentence];
  const folded = fold(sentence);
  const out: string[] = [];
  let from = 0;
  for (const m of joints) {
    const left = folded.slice(from, m.index);
    const right = folded.slice(m.index + m[0].length);
    const counters = (NO.test(left) || DROPS.test(left)) && COUNTERS.test(right);
    if (!left.trim() || !(counters || (!m[0].includes(",") && ASKS_ALONE.test(right)))) continue;
    out.push(sentence.slice(from, m.index));
    from = m.index + m[0].length;
  }
  return [...out, sentence.slice(from)];
}

/** `sameTime`: the clock "same time" means here ("15:00"), by the words after it, when something is arranged */
export function sentencesOf(text: string, sameTime?: (after: string) => string): string[] {
  let plain = text.slice(0, MAX_TEXT).normalize("NFC").replace(/\r/g, "").replace(/[^\S\n]{2,}/g, " ");
  for (const [re, said] of IN_WORDS) plain = plain.replace(re, said);
  if (sameTime) plain = plain.replace(/\b(?:(?:at|the) )*same (?:\w+ )?time\b|\ba la misma hora\b/giu, (said, i: number, all: string) => `at ${sameTime(all.slice(i + said.length, i + said.length + 60))}`);
  return plain
    .split(ENDS)
    .flatMap(clauses)
    .map((s) => s.trim())
    .filter(Boolean);
}
