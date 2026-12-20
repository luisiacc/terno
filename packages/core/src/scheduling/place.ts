import { fold } from "./fold";
import { MAX_TEXT, sentencesOf } from "./sentences";

/** "Location: Cafe Nube, Roma Norte" */
const LABELLED = /^\W*(?:location|where|place|venue|address|lugar|ubicaci[oó]n|direcci[oó]n|d[oó]nde)\s*:\s*(?<place>\S.{1,78}\S)\s*$/iu;
const NAME = String.raw`\p{Lu}[\p{L}\d'’&.-]*(?:\s+(?:(?:de|del|la|las|los|of|and|the|y|&)\s+){0,2}\p{Lu}[\p{L}\d'’&-]*){0,4}`;
/** "at Okafor Partners, 14 Finsbury Square", "en Café Nube": a name, after the words that say where */
const NAMED = new RegExp(String.raw`(?:(?<=^|\s)(?:at|en|@)\s+)(?<place>(?:(?:[Tt]he|[Ee]l|[Ll]a)\s+)?${NAME}(?:,\s+\d{1,5}\s+${NAME})?)`, "gu");
/** "at the warehouse on Av. Ceylan 959, Azcapotzalco": a plain word, and the name or address that says which */
const PLAIN = new RegExp(String.raw`(?<=^|\s)(?:at|en)\s+(?<place>(?:the|el|la)\s+\p{Ll}+(?:\s\p{Ll}+)?(?:,|\s(?:on|in|en|de))\s+${NAME}(?:\s+\d{1,5})?(?:,\s+${NAME})?)`, "gu");
/** "Nos vemos en el Embarcadero Nativitas": where they meet, with no clock beside it */
const MEET_AT = /\b(?:meet(?:ing)?|see you|nos vemos|quedamos|vernos)\b.{0,24}?\b(?:at|en)\s/i;
const CLOCK = /\b(?:\d{1,2}(?:[:.]\d{2})?\s?(?:[ap]\.?\s?m|h)\b|\d{1,2}:\d{2}|at \d{1,2}|a las? \d{1,2}|noon|midday)/i;
/** capitalised, and no place: a day, a zone, a service they'd call on */
const NOT_PLACE = /^(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day|mon|tue|wed|thu|fri|sat|sun|january|february|march|april|may|june|july|august|september|october|november|december|zoom|google|teams|meet|skype|facetime|slack|noon|midnight|[ecmp]s?t|utc|gmt|pm|am|i|your|our)\b/;

/** Plan 511: where a mail says they'd meet, in its own words: a labelled line, or a name beside the time. Null: it doesn't say. */
export function placeIn(text: string): string | null {
  for (const line of text.slice(0, MAX_TEXT).split("\n")) {
    const place = LABELLED.exec(line)?.groups!.place;
    if (place && !/https?:\/\//.test(place)) return place;
  }
  const sentences = sentencesOf(text);
  for (const s of [...sentences.filter((l) => MEET_AT.test(l)), ...sentences.filter((l) => CLOCK.test(l))]) {
    for (const m of [...s.matchAll(PLAIN), ...s.matchAll(NAMED)]) {
      const place = m.groups!.place!.replace(/[.,;:!?]+$/, "");
      if (!NOT_PLACE.test(fold(place))) return place;
    }
  }
  return null;
}
