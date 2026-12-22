/**
 * Plan 537: a request that only asks the reader to write back ("Answer Bruno about which number to call", "Tell Mom if
 * you're coming", "Responder a mamá qué cuarto quieres"), as the dated reader words one, and whom it names. One reply
 * answers all of a mail's, so they're one row, and a reply that answers one has nothing left to do for it. Pure, en and es.
 */

const plain = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/gu, " ").trim();

const LET_KNOW = /^let (.+?) know\b/u;
const WRITES = /^(?:(?:reply|respond|write)(?: back)?(?: to)?|get back to|answer|tell|(?:responder|contestar|escribir|decir|avisar)(?:les?)?(?: al?)?) /u;
/** where the person's name ends: at what it's about, or any stop */
const ABOUT = /(?:^| )(?:about|on|regarding|with|by|before|whether|if|which|what|when|where|who|how|why|sobre|acerca|con|antes|si|que|cual|cuales|cuando|donde|quien|quienes|como|cuanto|cuantos|cuanta|cuantas|por)(?: |$)|[,.;:()?¿!¡]/u;
/** a thing, never a person: "Answer the survey", "Responder el cuestionario" */
const THING = /^(?:the|an?|this|that|el|la|los|las|una?|este|esta)(?: |$)/u;
const NAME_WORDS_MAX = 4;
/** a title's stop ends no name: "Answer Ms. Greer about the bus" */
const TITLE = /\b(mrs?|ms|mx|dra?|prof|sra?|srta|lic|ing|arq|st)\. /gu;

/** The person a request only asks to write back to, as its words name them (lower case, no accents); null when it isn't one. */
export function repliesTo(text: string): string | null {
  const t = plain(text).replace(TITLE, "$1 ");
  const verb = WRITES.exec(t);
  const who = (LET_KNOW.exec(t)?.[1] ?? (verb ? t.slice(verb[0].length).split(ABOUT)[0]! : "")).trim();
  return who && !THING.test(who) && who.split(" ").length <= NAME_WORDS_MAX ? who : null;
}

/** One person, named whole or by their first name ("Bruno", "Bruno Prado"). */
export const sameWhom = (a: string, b: string): boolean => a === b || a.startsWith(`${b} `) || b.startsWith(`${a} `);
