import { regionClock } from "../zone-clock";
import { dayEndMs, DAYISH, findTimes, lengthIn, sameTimeAs, type FindTimesOptions, type MailTime } from "./find-times";
import { fold } from "./fold";
import { NO, sentencesOf } from "./sentences";
import { zoneLine } from "./zone-words";

/**
 * Plan 511: what an email does with the times it names, English and Spanish, with no model. Silent unless its own words ask
 * for a meeting, agree to one, or say one is booked: a deadline, opening hours, news of the past and an "if" name times too.
 */
export interface TimeOption {
  startMs: number;
  /** what the mail says it lasts until; null: it doesn't say (`DEFAULT_MEETING_MS` is the app's word, never the mail's) */
  endMs: number | null;
  window: boolean;
  zone: string | null;
}

export interface MailScheduling {
  /** times it offers or asks about, in its order */
  proposes: TimeOption[];
  /** one it says is settled: an appointment's confirmation, "see you Thursday at 3" */
  settled: TimeOption | null;
  /** one it only states, with nothing that asks or confirms: "Client call Wed 28 Oct, 14:00" */
  states: TimeOption | null;
  /** it says yes to what was offered: to everything (`any`), to the day or time it names, or to the nth; `either`: to each of several */
  accepts: { any: boolean; either: boolean; times: { startMs: number; allDay: boolean; sure: boolean; endMs?: number }[]; nth: number | null } | null;
  /** it turns down what was offered */
  declines: boolean;
  /** the new time of something already arranged, and the old one when it names it */
  moves: { to: TimeOption; from: { startMs: number; allDay: boolean; endMs?: number } | null } | null;
  /** how much later it moves something arranged (earlier: below zero), when it says only that */
  shiftMs: number | null;
  /** of something arranged: it seems to change it, and that's all that reads */
  touches: boolean;
  /** it calls it off; `at`: the day or time it names for it */
  /** `more`: it calls off something else besides ("Scratch Friday. Cancel Thursday too.") */
  cancels: { at: { startMs: number; allDay: boolean; endMs?: number } | null; more: boolean } | null;
  /** how long it says they'd take */
  lengthMs: number | null;
  /** of the times it names, by their start, those it doesn't date: by a weekday alone ("week"), or a clock alone ("day") */
  loose: ReadonlyMap<number, "week" | "day">;
}

export interface ReadOptions extends FindTimesOptions {
  /** something is already arranged, for `near`: a change or a cancellation needn't name it */
  arranged?: boolean;
  /** a time is being talked about, settled or not: calling it off needn't name it either */
  offered?: boolean;
  /** what the conversation said before it, folded: what they're meeting for is named there */
  before?: string;
}

/** A meeting no mail gave a length. */
export const DEFAULT_MEETING_MS = 30 * 60_000;
const DAY_MS = 86_400_000;

const SPANISH_MEETING = "(?:reunir|hablar|ver|quedar|llamar|juntar|conectar|platicar|charlar|comer|cenar|almorzar|desayunar|venir|unir|asistir|coincidir|conversar)(?:nos|te|me|se|le)?";

const ASKS = new RegExp(
  [
    String.raw`\b(?:can|could|shall|should|may|might) (?:we|you|u|i) (?:please |maybe |possibly |all |instead |also |just )?(?:do|meet|talk|chat|speak|call|hop|jump|connect|catch|sync|get|have|grab|schedule|book|make|come|join|stop|swing|drop|set|plan|start|aim|try|host|see|visit|discuss|review|go|say|pair|cover|fill in|pencil in|sit in|be (?:at|in|on|there|here|ready)|swap|attend|run through|walk through)\b`,
    String.raw`\bplease (?:join|meet|call) (?:us|me|him|her)\b|\bproposing\b|\bproponiendo\b|(?:^|[,.!] ?)(?:come (?:by|over)|swing by|stop by|drop by|meet me)\b|\b(?:like|want|wanted) to invite you\b|\b(?:te|lo|la|los|les) (?:invito|invitamos|esperamos)\b`,
    // "can you take Friday 2-10?": a shift, not "take a look"
    String.raw`\b(?:can|could|would) (?:you|u) (?:please |maybe |also )?(?:take|pick up|work|do)\b(?= (?:(?:the|my|his|her|their|an?|\w+'?s) )?(?:extra )?(?:shift|today|tonight|tomorrow|tmrw|mon|tue|wed|thu|fri|sat|sun|\d{1,2}(?::\d{2})?(?: ?[ap]m)? ?(?:-|–|to) ?\d))`,
    String.raw`\b(?:are|r|is|will|would) (?:you|u|y'all|everyone|anyone|both of you|the team) (?:\w+ )?(?:free|available|around|up for|able|open|ok|okay)\b`,
    // for someone else: "Would Mr. Hale be available …?"
    String.raw`\b(?:would|will|might|could) (?:[\w.'-]+ ){1,4}(?:(?:be )?(?:free|available|able to (?:join|meet|attend|make|come|do))|manage|suit)\b`,
    String.raw`\b(?:is|are) (?:(?:mr|mrs|ms|dr|sir|lady|prof)\b\.? ?[\w'-]+|he|she|they)(?: \w+)? (?:free|available|around)\b`,
    String.raw`(?:^|[,!.] ?)(?:you|u|still) (?:still )?(?:free|around|available|up)\b.*\?`,
    String.raw`\b(?:do|would|does|did|will|might|could) (?:any|either|one|some|these|those|this|that|it|the following|\S+(?: \S+){0,8}?) (?:of (?:these|those) )?(?:(?:times?|slots?|options?) )?(?:work|suit|fit|be (?:good|ok|okay|possible|better|convenient))\b`,
    String.raw`\b(?:any|either|one|which) of (?:these|those|them|the (?:following|times|slots))(?: \w+){0,3}? (?:works?|suits?|fits?|is (?:good|best|better|ok|okay|convenient))\b`,
    String.raw`\b(?:which|what) (?:one |time |day |slot )?(?:works|suits|is (?:good|best|better)) (?:best |better )?(?:for )?(?:you|u)\b`,
    String.raw`\b(?:how|what) about\b|\b(?:let (?:me|us) know|see|tell me) (?:if|whether)\b.{0,60}\b(?:works?|suits?|fits?|ok|okay)\b|\bany chance (?:you|we|u)\b`,
    String.raw`\b(?:let'?s|lets) (?:do|meet|talk|chat|speak|call|plan|aim|say|go|try|catch|sync|get|have|grab|schedule|book|make|connect|hop|jump|shoot|regroup)\b`,
    String.raw`\b(?:do you have|have you got|got|have) (?:(?:a |any |some )?(?:time|minute|moment|slot|availability)|\d{1,3} ?(?:mins?|minutes|m))\b`,
    String.raw`\b(?:want|like|love|prefer|happy|hoping|glad|propose|suggest|wondering if|fancy|up for)\b.{0,60}\b(?:meet|talk|chat|speak|call|coffee|lunch|dinner|breakfast|drinks|catch up|connect|sync|interview|visit|demo|session|walk you)\b`,
    String.raw`^(?:\W|hi|hey|hola|so|ok|okay|quick)*(?:coffee|lunch|dinner|breakfast|drinks|call|quick call|chat|sync|zoom|beers?|cafe|comida|cena|almuerzo|llamada|reunion)\b.*\?`,
    // of a meeting, or of nothing but a time: "¿puedes enviar el informe…?" asks for something else
    String.raw`\b(?:podemos|podriamos|podrias|puedes|puede|podria|pueden|podeis)(?=\s*(?:[?,]|$)|\s+(?:${SPANISH_MEETING}|(?:tener|hacer|agendar|programar|poner|tomar(?:nos)?|fijar) (?:una?|la|el|tu|nuestra) ?(?:llamada|reunion|videollamada|cita|cafe|junta|charla|entrevista)?|hacerl[oa]|agendarl[oa]|cubrir(?:me|nos)?|a las?|el|la|al|este|esta|hoy|manana|pasado|lunes|martes|miercoles|jueves|viernes|sabado|domingo|\d))`,
    String.raw`\b(?:nos vemos|quedamos|hablamos|nos reunimos|nos juntamos|nos conectamos|agendamos|lo hacemos|lo vemos|cenamos|comemos|almorzamos)\b.*\?`,
    String.raw`\b(?:te|le|les|os) (?:va|viene|queda|sirve|vale|parece|funciona|acomoda|conviene|late|vendria|iria|quedaria|convendria|serviria|pareceria)\b`,
    String.raw`\b(?:que tal|que te parece|como (?:te|le|les) (?:va|viene|queda)|(?:estas|esta|estan|estais) (?:libre|disponible)|tienes? (?:un (?:rato|hueco|momento)|tiempo|disponibilidad|\d+ minutos))\b`,
    String.raw`\b(?:propongo|proponemos|sugiero|me gustaria (?:reunir|hablar|ver|agendar)|quisiera (?:agendar|reunir))`,
  ].join("|"),
);
/** a question that only names a time ("Friday at 3?"), or a meeting beside it ("Thursday at 3 or 4 for our call?") */
const MEETING_NOUN = /\b(?:call|meeting|shift|turno|call time|(?:tech )?(?:scout|recce)|shoot|fitting|rehearsal|callbacks?|pick-?up|workshop|kick-?off|training|viewing|inspection|committee|board|ensayo|rodaje|clase|meet|chat|interview|appointment|sync|lunch|dinner|coffee|breakfast|drinks|demo|consultation|catch-?up|standup|stand-up|1:1|one-on-one|video ?call|zoom|llamada|videollamada|reunion|cita|entrevista|comida|cena|almuerzo|cafe|junta|charla|vernos|hablar)\b/;
function timeAsked(s: Sentence): boolean {
  if (!s.words.trimEnd().endsWith("?")) return false;
  if (MEETING_NOUN.test(s.words)) return true;
  const left = s.times.reduceRight((words, t) => `${words.slice(0, t.start)} ${words.slice(t.end)}`, s.words);
  return (left.match(/[a-z]{2,}/g) ?? []).filter((w) => !FILLER.test(w)).length <= 2;
}
const FILLER = /^(?:at|on|or|the|and|so|maybe|then|say|pm|am|el|la|las|los|de|en|por|o|y|tarde|manana|noche|hi|hey|hello|hola)$/;

/** "I'm free Thursday at 3", "puedo el martes a las 11": their own openings, offered, or those of who they write for */
const OFFERS = /^(?:\W|hi|hey|hello|yes|sure|ok|okay)*can do\b|\b(?:hold(?:s|ing)?(?! (?:on|off|up)\b(?! (?:mon|tue|wed|thu|fri|sat|sun|the \d|\d)))|another (?:option|possibility|slot|time)|better (?:for|on)|would (?:also )?(?:suit|prefer|work|be (?:good|fine|ideal|convenient)))\b|\b(?:he|she|they|(?:mr|mrs|ms|dr|sir|lady|prof)\b\.? ?[\w'-]+) (?:is|are|can|could) (?:also )?(?:free|available|do|make|meet|manage)\b|\b(?:i'?m|i am|we'?re|we are) (?:\w+ )?(?:free|available|open|around)\b|\b(?:i|we) (?:can|could) (?:\w+ )?(?:do|meet|make|talk|chat|call|offer)\b|\b(?:i|we) have (?:\w+ ){0,3}(?:openings?|slots?|availability|time)\b|\b(?:works?|suits?|is (?:good|best|better|perfect|great|fine|ideal)|are good)\b.{0,12}\b(?:for|on) (?:me|us|my (?:side|end))\b|\bworks? (?:best|better|well|great)\b|\b(?:mejor|puedo|podemos|tengo (?:libre|hueco|disponible)|estoy (?:libre|disponible)|me (?:va|viene|queda|sirve|funciona|acomoda))\b/;
const SETTLED = /\bto confirm\b.{0,80}\bwill\b|\b(?:we|they)(?:'ll| will) (?:meet|see|speak|talk)\b|\b(?:is|are|been|'s|now|all) (?:\w+ )?(?:confirmed|booked|scheduled|set|reserved|on the calendar|locked in)\b|\b(?:confirming|this confirms|reminder (?:of|for|that)|reminder:)|\bconfirmed(?: for| on|:)|\byour (?:\w+ ){0,3}(?:appointment|reservation|booking|interview|consultation|table|session|visit|flight|check-?in|class|lesson|viewing|tour)\b(?: \w+){0,6} (?:is|on|at|for)\b|\b(?:see|talk to|speak to) (?:you|u|ya)\b|\b(?:tu|su) (?:\w+ ){0,2}(?:cita|reserva|reservacion|entrevista|consulta|vuelo|mesa|clase|sesion|visita)\b|\b(?:confirmad[oa]s?|agendad[oa]s?|reservad[oa]s?|programad[oa]s?)\b|\b(?:nos vemos|quedamos|hablamos|te (?:veo|espero)|los? esper[oa]mos?)\b/;
const YES = /\b(?:works? (?:for (?:me|us|(?:\d{1,3} ?(?:min(?:ute|uto)?s?|h(?:ou)?rs?)|(?:half )?an hour))|on (?:my|our) (?:end|side)|great|well|perfectly)|that works|sounds (?:good|great|perfect|lovely|like a plan)|perfect|see (?:you|u) (?:then|there)|you'?re on|it'?s a (?:date|plan|deal)|deal|i'?ll be there|count me in|i'?m in|that'?s (?:fine|good|great|perfect|ok(?:ay)?)|(?:that|this|it|time|day) (?:is|suits|fits)(?: \w+)? (?:me|fine|good|great|perfect)|let'?s do (?:it|that|this)|looking forward to it|i can (?:do|make) (?:that|it)|i(?:'ll| will) take|i(?:'d| would) prefer|let'?s (?:do|go with))\b|^(?:\W*(?:hi|hey|hola|hello)\b[^.!,\n]{0,20}[,.!]?\s*)?(?:yes|yep|yeah|yup|sure|done|confirmed|confirmado|si|claro|vale|dale|perfecto|genial|listo|de acuerdo|hecho|okay|ok|great)\b|\b(?:me (?:va|viene|queda|sirve|funciona|parece) (?:bien|perfecto|genial|estupendo|muy bien)|me (?:sirve|funciona)|perfecto|de acuerdo|ahi (?:nos vemos|estare)|alli estare|nos vemos (?:entonces|ahi|alli)|cuenta conmigo|quedamos asi|trato hecho)\b|\bworks(?= *(?:[!.,]|$))/;
/** yes to each of several */
const EITHER = /\b(?:either|any(?: of)?|both|whichever|all of|any ?time|cualquiera|ambos|ambas|los dos|las dos)\b/;
/** "please don't cancel", "¿podemos no moverla?": the no is the change's own */
const KEPT = /\b(?:don'?t|do not|didn'?t|did not|won'?t|will not|can'?t|cannot|not|never|without|no need to|rather than|no|nunca|sin|en vez de)\s+(?:(?:to|have|need|want|going|even|lo|la|los|las|se|nos|te|vamos|quiero|hace|falta|a)\s+){0,3}$/;
const changes = (re: RegExp, words: string): boolean => {
  const m = re.exec(words);
  return !!m && !KEPT.test(words.slice(0, m.index));
};
/** times that aren't a meeting's: due, open, over, supposed */
const NOT_ONE = new RegExp(
  [
    String.raw`\b(?:deadline|due|overdue|expires?|expiring|ends|end (?:at|by|on)|ending|closes?|closing|cut-?off|rsvp by|no later than|at the latest|eod|submit|deliver(?:y|ed|s)?|deliverables?|shipp?(?:ed|ing|s)|arriv(?:e|es|ing|ed)|deploy(?:ment|ing|ed)?|release[ds]?|launch(?:es|ed)?|maintenance|outage|downtime|webinar|sale|(?:special|limited|exclusive|this|our) offer|offer (?:ends|expires|valid)|discount|register|tickets?|doors open|live stream|episode|airs)\b`,
    String.raw`\b(?:office|store|shop|opening|business|support|working) hours\b|\b(?:we'?re|is|are) (?:open|closed)\b|\b(?:opens|open (?:at|from|until|till|on|every|daily)|closed|abrimos|abre|abren|cierra|cierran|cerramos|cerrado|abierto|horario)\b`,
    String.raw`\b(?:vence|vencimiento|entrega|entregar|fecha limite|plazo|a mas tardar|caduca|termina|finaliza|oferta|descuento|inscribete|registrate|boletos|entradas)\b`,
  ].join("|"),
);
const PAST = /\b(?:if (?:we|i|you|they) (?:had|met|were|did)|would have|had (?:we|i|to)|were|was|went|met|sent|happened|said|told|spoke|talked|discussed|hablamos ayer|fue|envie|envio|enviamos|salio|llego|estuvo|hubo|dijo)\b/;
/** Folded words that tell of a time that isn't a meeting's: due, open, over, past. */
export const notAMeeting = (words: string): boolean => PAST.test(words) || NOT_ONE.test(words);
/** plainly a meeting asked for, whatever it's about ("… to go over the launch") */
const DIRECT = /\b(?:can|could|shall) (?:we|you|u|i) (?:\w+ )?(?:meet(?! (?:the|our|this) (?:deadline|target|goal|date))|talk|chat|speak|hop|jump|catch up|sync|connect|pair|grab|join|have (?:a|our) (?:\w+ )?(?:call|chat|meeting))\b|\bare (?:you|u) (?:free|available|around)\b|\b(?:podemos|podriamos|puedes) (?:vernos|reunirnos|hablar|reunirte|tener una (?:llamada|reunion))\b/;
/** "scratch 1:30pm", "scratch Thursday", "scratch our call": a time or a meeting, never "scratch that" of a typo */
const SCRATCHED = String.raw`\d{1,2}(?::\d{2})?\s?(?:[ap]m\b|o'?clock\b|[,.;!?]|$)|\d{1,2}:\d{2}|today\b|tonight\b|tomorrow\b|(?:mon|tues|wednes|thurs|fri|satur|sun)day\b|(?:call|meeting|lunch|dinner|coffee|interview|session|review|shoot|appointment|shift|invite)\b`;
const CANCELS = new RegExp(String.raw`\b(?:cancel(?:l?ed|l?ing|s)?|call(?:ing|ed)? (?:\w+ )?off|scrap|(?<!\bfrom )scratch(?= (?:(?:the|our|this|my|that|your) )?(?:${SCRATCHED}))|(?:is|has been|was) cancell?ed|not happening|cancel(?:o|a|an|amos|emos|ar|ada|ado|aron|ando|e|en)|suspend(?:ida|ido|emos|er))\b`);
/** said of something arranged, where they can mean nothing else */
const CALLS_OFF = /\b(?:stand(?:ing)? down|(?:releas(?:e|ed|ing)|free(?:d|ing)? up|let(?:ting)? go of) (?:the|that|this|his|her|your|their|my) (?:time|slot|hold|date|booking|diary|table)|bow out|(?:meeting|call|dinner|lunch|shoot|session|interview|thing|it|that|tomorrow|tonight|today|\w+day) is off|no (?:longer any )?need to meet|won'?t be (?:happening|going ahead)|not going ahead|ya no (?:hace falta|es necesari[oa]) (?:reunirnos|vernos|la reunion))\b/;
/** about a rule or an offer, or something else that's cancelled, never this meeting */
const CANCEL_TALK = /\b(?:free cancell?ation|cancell?ation (?:policy|fee|is)|cancel (?:any ?time|your (?:subscription|plan|membership|order)|at any)|(?:subscription|membership|order|trial|payment|invoice|card|suscripcion|pedido) |^to cancel|\bto cancel,|\bor cancel\b|cancel or\b|if you (?:need|want|have) to|unless|can cancel|may cancel|politica de cancelacion|para cancelar|si (?:necesitas|necesita|deseas|desea|quieres) cancelar)\b/;
const MOVES = /\b(?:move|moved|moving|push|pushed|pushing|reschedul(?:e|ed|ing)|shift|shifted|bump|bumped|postpone[d]?|change[d]?|swap|(?:bring|bringing|brought)(?: \w+){0,4} forward|make (?:it|that)|mover|movemos|movamos|muevo|moverla|moverlo|movido|movida|pasar|pasamos|pasemos|pasarla|pasarlo|pasa|cambiar|cambiamos|cambiemos|cambiarla|cambiarlo|cambio|cambia|reprogram\w+|reagend\w+|aplaz\w+|pospon\w+|posponer|adelant\w+|delay(?=(?: [\w'-]+){1,5} (?:to|until|till)\b)|(?:a|re)tras(?:ar|amos|emos|o|a)(?:l[oa])?(?=(?: [\w'-]+){0,5} (?:al?|para|hasta)\b)|recorr\w+|corr(?:emos|er|amos|erla|erlo)|dejar(?:lo|la)|dejamos(?:lo|la)?)\b/;
/** that can only be said of something arranged */
const RESCHEDULES = /\b(?:reschedul\w+|postpon\w+|rearrang\w+|re-arrang\w+|(?:bring|bringing|brought)(?: \w+){0,4} forward|rain ?check|another (?:time|day)|(?:different|new) (?:time|day|date)|call(?:ing|ed)? (?:\w+ )?off|reprogram\w+|reagend\w+|aplaz\w+|pospon\w+|otro (?:dia|momento)|otra (?:hora|fecha))\b/;
/** what a meeting is called, by the people in it */
const OF_MEETING = /\b(?:calls?|meetings?|shifts?|turno|meet|chat|interview|appointment|appt|sync|session|lunch|dinner|coffee|breakfast|drinks|visit|review|demo|consultation|catch-?up|stand-?up|1:1|one-on-one|zoom|reservation|booking|table|shoot|invite|invitation|start|slot|hold|time|thing|everything|event|retro|kickoff|check-?in|llamada|videollamada|reunion|cita|entrevista|comida|cena|almuerzo|cafe|sesion|visita|consulta|junta|clase|charla|reserva|mesa|evento|hora|today|tonight|tomorrow|hoy|manana|(?:mon|tues|wednes|thurs|fri|satur|sun)day|lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b|^\W*\d/;
const ITS = "(?:the|my|your|our|his|her|their|this|that|an?|el|la|los|las|mi|tu|su|nuestr[oa]|una?|al|del)";
const ENDS_IT = /\b(?:for|on|at|to|with|from|in|by|because|as|since|and|so|but|that|which|de|del|para|con|por|porque|y|pero|que|is|are|was|were|has|had|have|will|would|got|get|gets|leaves?|starts?|esta|fue|queda|quedo|se|back|forward|later|earlier)\b/;
/** The first thing a phrase names ("my flight", "the design review"), in its own words; null: none. */
function thing(phrase: string): string | null {
  const m = new RegExp(String.raw`\b${ITS} +(?=[\w])`).exec(phrase);
  if (!m) return null;
  const rest = phrase.slice(m.index + m[0].length);
  // "our dinner with Ana", "la reunion de las 4": what follows says which, not what
  return rest.split(ENDS_IT)[0]!.split(/[,;.!?]/)[0]!.trim() || null;
}
/** Whether the conversation had named it: "the walk", after "can we do the walk Friday?" */
function namedIn(about: string, what: string): boolean {
  const noun = what.match(/[a-z]{3,}/g)?.at(-1);
  return !!noun && new Set<string>(about.match(/[a-z]{3,}/g) ?? []).has(noun);
}
/** one of somebody's others, never the one arranged here */
const ANOTHER_ONE = /\b(?:(?:my|the|your|our|his|her|their|an|mi|tu|su|la|el) ?(?:other|another|otr[oa])|another|my next|mi proxim[oa]|otr[oa]) (?:[\w-]+ ){0,2}?(?:calls?|meetings?|lunch|dinner|review|session|interview|appointment|one|event|reunion|llamada|cita|comida|cena|junta|entrevista)\b/;
/** "if we have to cancel", "we may need to": it hasn't been */
const ONLY_MAY = /\b(?:might|may (?:need|have|be|well)|(?:we|i|they|he|she|it) may|maybe|perhaps|possibly|in case|whether|if (?:we|i|you|they|he|she|it|the|anyone)|quiza\w*|tal vez|puede que|a lo mejor|en caso|por si|si (?:tenemos|tengo|hay|toca|hubiera|llegamos|no))\b/;
/** a question that asks for it, beside those that only wonder ("do we have to cancel?") */
const ASKS_IT = /\b(?:can|could|shall|would|will) (?:we|you|u|i)\b|\b(?:podemos|podriamos|puedes|podrias|puede|podria)\b/;
/** Whether "starts at 10", "now 10:15" is said of what's arranged: of it by name, or of nothing named. */
function ofArranged(before: string, about: string): boolean {
  const told = before.split(/[,;.!?—]/).at(-1)!;
  const what = thing(told);
  if (what) return !ELSE.test(what) && (OF_MEETING.test(what) || namedIn(about, what));
  const who = /([a-z][\w'-]*) (?:is |are |will )?(?:now |ahora )?(?:starts?|begins?|empieza)\b/.exec(told)?.[1];
  return !who || /^(?:we|it|this|that|lets|let's|can|and|so|to|please|now|then|could|shall|start)$/.test(who) || OF_MEETING.test(who) || namedIn(about, who);
}
/** What a cancellation is of: the meeting (or it names nothing), something else, or a thing that may be either. */
function cancelled(words: string, about: string): "meeting" | "unsure" | null {
  const verb = CANCELS.exec(words)!;
  const after = words.slice(verb.index + verb[0].length);
  // "cancel my flight", and "my flight is cancelled"
  const object = /^ +(?:out of +|on +)?/.test(after) && new RegExp(String.raw`^ +${ITS} `).test(after) ? thing(after) : null;
  const bare = /^ +([a-z'-]+)/.exec(after)?.[1];
  const before = words.slice(0, verb.index).split(/[,;.!?—]/).at(-1)!;
  const what = object ?? (bare && ELSE.test(bare) ? bare : /^(?:cancel+ed|cancelad|suspendid|is |has |was )/.test(verb[0]) ? thing(before) : null);
  // "Dave cancelled": he did, whoever else still comes
  const who = !object && /^cancel(?:l?ed|o)$/.test(verb[0]) ? /([\w'-]+) +$/.exec(before)?.[1] : undefined;
  if (!what && who && !BY_US.test(who) && !OF_MEETING.test(who)) return "unsure";
  if (!what) return "meeting";
  if (ANOTHER_ONE.test(`my ${what}`)) return null;
  // "the hotel booking" is a hotel's, "the account review" a review
  if (ELSE.test(what) && !GATHERING.test(what)) return null;
  // "the walk", in a conversation about a walk
  if (OF_MEETING.test(what) || namedIn(about, what)) return "meeting";
  return /\b(?:my|your|mi|tu|su) +$/.test(words.slice(0, words.indexOf(what))) ? null : "unsure";
}
const BY_US = /^(?:i|we|it|that|this|all|both|now|just|have|has|had|is|are|was|were|be|been|being|get|gets|got|i've|we've|it's|that's|\w+ly|se|yo|lo|la|ha|ya|no|not)$/;
const GATHERING = /\b(?:calls?|meeting|chat|interview|sync|session|lunch|dinner|coffee|breakfast|review|demo|llamada|videollamada|reunion|entrevista|comida|cena|almuerzo|sesion|junta)$/;
/** "our review is still on": whatever else is called off, this isn't */
const STILL_ON = /\b(?:(?:is|are|'s|we'?re|stays?|remains?) (?:still |all )?(?:on|going ahead|happening|unchanged|as planned|confirmed)\b(?! (?:the|my|our|a|hold)\b)|(?:sigue|siguen|queda|continua) (?:en pie|igual|confirmad[oa]))/;
/** what people cancel that no one meets at */
const ELSE = /\b(?:flights?|hotel|rooms?|trains?|bus|tickets?|trip|deliver(?:y|ies)|order|subscription|membership|policy|card|payment|account|plan|contract|insurance|vuelos?|habitacion|tren|boletos?|viaje|entrega|pedido|suscripcion|tarjeta|pago|cuenta|contrato|seguro)\b/;
/** "push it back by half an hour", "an hour earlier" */
const BY = String.raw`(?:by )?(?<by>(?:half|quarter of) an hour|an hour and a half|an hour|one hour|two hours|\d{1,3} ?(?:min(?:ute)?s?|hours?|h|hrs?)|media hora|una hora|dos horas|(?:un )?cuarto de hora|\d{1,3} minutos)`;
const SHIFTS: readonly RegExp[] = [
  new RegExp(String.raw`\b(?<verb>push|move|shift|start|bring|delay|put|bump|pull)(?:ed|ing)?\b(?: [\w']+){0,5}? ?(?<way>back|forward|later|earlier|up)? ${BY}(?: (?<after>back|forward|later|earlier|late))?\b`),
  new RegExp(String.raw`${BY} (?<after>later|earlier|mas tarde|antes|despues)\b`),
  new RegExp(String.raw`\b(?<verb>retras\w+|atras\w+|aplaz\w+|adelant\w+|recorr\w+)\b(?: \w+){0,4}? ${BY}`),
];
/** "an hour later" is the meeting's when nothing else is said to move: "I'll send the notes an hour later" isn't */
const SHIFTED = /\b(?:we|us|let'?s|nos) |\b(?:do|make|start|move|push|hold|have|meet|shift) (?:it|that|this)\b|\b(?:it|that|this) (?:is|'s|will|would|could|can|to|starts?|begins?)\b|\b(?:can|could|would|are|will) (?:we|you|u) (?:do|meet|make|start|talk|speak|call|free|available|be (?:free|available))\b/;
const ELSEWHERE = /\b(?:we|us) (?:\w+ )?(?:land|arrive|leave|get|finish|eat|ate|sent?|deliver|ship|open|close|board|fly|drive)\w*\b/;
function shiftOf(words: string): number | null {
  for (const re of SHIFTS) {
    const m = re.exec(words);
    const g = m?.groups;
    if (!g) continue;
    // what's moved is named after the verb, or before it in the same breath ("my train is delayed 30 minutes")
    const told = words.slice(0, m!.index + m![0].length).replace(g.by!, " ").split(/[,;.!?—]|\b(?:and|but|so|because|y|pero|porque)\b/).at(-1)!;
    const what = thing(told);
    if (what && !OF_MEETING.test(what)) continue;
    const bare = told.replace(/\b(?:later|earlier|mas tarde|antes|despues)\b/, " ").replace(/\b(?:maybe|perhaps|actually|sorry|just|even|about|say|like|quiza\w*|tal vez|mejor)\b|[^a-z ]/g, " ").trim();
    if (!g.verb && !what && bare && (!SHIFTED.test(told) || ELSEWHERE.test(told))) continue;
    if (/^delay|^retras|^atras/.test(g.verb ?? "") && /\b(?:i'?m|i am|i was|i'?ve been)\b/.test(told)) continue;
    const way = g.after ?? g.way ?? g.verb!;
    const sign = /^(?:forward|earlier|up|antes|adelant)/.test(way) ? -1 : /^(?:back|later?|delay|push|mas tarde|despues|retras|atras|aplaz)/.test(way) ? 1 : 0;
    const by = /quarter|cuarto/.test(g.by!) ? 15 : /and a half/.test(g.by!) ? 90 : /half|media/.test(g.by!) ? 30 : /two|dos/.test(g.by!) ? 120 : /^(?:an|one|una)\b/.test(g.by!) ? 60 : parseInt(g.by!) * (/\d ?h/.test(g.by!) ? 60 : 1);
    if (sign && by >= 5 && by <= 12 * 60) return sign * by * 60_000;
  }
  return null;
}
/** a no that is about coming to it, not about something else */
const COMING = /\b(?:make (?:it|that|the|this|our|tomorrow|today|\w+day)|attend|join|come|be there|meet|(?:that|this|the) (?:day|time)|do (?:it|that|\w+day|tomorrow|today)|work(?:s|ing)?|llegar|asistir|ir|puedo|podre|podremos|podemos|acompanar\w*)\b/;
const INSTEAD = /\binstead\b|\bmejor\b|\ben (?:vez|lugar)\b/;
/** "How about 5pm?", of something arranged for 3: a change or a second one, it doesn't say */
const ANOTHER = /\b(?:how|what) about\b|\b(?:can|could|shall) we (?:do|meet|make|talk|speak)\b|\bque tal\b|\b(?:podemos|podriamos|nos vemos)\b/;
/** "can we move it?" needs to be about a meeting, not a desk */
const MEETING = /\b(?:call|meeting|shift|turno|chat|interview|appointment|sync|session|lunch|dinner|coffee|breakfast|visit|review|demo|consultation|catch-?up|standup|stand-up|1:1|one-on-one|it|this|that|ours?|us|things?|llamada|reunion|cita|entrevista|comida|cena|almuerzo|cafe|sesion|visita|consulta|junta|clase|charla|la|lo|nuestr[oa])\b/;
const NTH: readonly (readonly [RegExp, number])[] = [
  [/\b(?:the )?(?:first|1st|former|earlier) (?:one|option|slot|time|works?|is|suits|would)|\b(?:el|la) primer[oa]?\b|\bopcion (?:1|uno)\b/, 0],
  [/\b(?:the )?(?:second|2nd) (?:one|option|slot|time|works?|is|suits|would)|\b(?:el|la) segund[oa]\b|\bopcion (?:2|dos)\b/, 1],
  [/\b(?:the )?(?:third|3rd) (?:one|option|slot|time|works?|is|suits|would)|\b(?:el|la) tercer[oa]?\b|\bopcion (?:3|tres)\b/, 2],
];
const LAST = /\b(?:the )?(?:latter|last|later) (?:one |option |slot |time )?(?:works?|is|suits|would)\b|\b(?:el|la) ultim[oa]\b/;

const EVERY_CANCEL = new RegExp(CANCELS.source, "g");
/** what a time is offered in place of */
const INSTEAD_OF = /\b(?:instead of|rather than|en (?:vez|lugar) del?) (?:(?:on|at|a|the|our|this|el|la|las|los|este) )*$/;
/** its words may begin at the "of" or the "del" */
const turnedDown = (words: string, t: MailTime): boolean => INSTEAD_OF.test(words.slice(0, t.start) + (/^(?:of|del?) /.exec(words.slice(t.start))?.[0] ?? ""));
const NONE: MailScheduling = { proposes: [], settled: null, states: null, accepts: null, declines: false, moves: null, shiftMs: null, touches: false, cancels: null, lengthMs: null, loose: new Map() };

interface Sentence {
  /** folded */
  words: string;
  times: MailTime[];
  no: boolean;
  blocked: boolean;
  /** a line that only says the zone of the times around it */
  zone: boolean;
}

/** "here are some times that work on our side" introduces a list, it agrees to nothing */
/** a table's own heading, between its introduction and its times */
const HEADING = /^\W*(?:date|day|when|time|fecha|dia|hora|cuando)\b.{0,24}$/;
const LIST_HEAD = /\b(?:availability|disponibilidad|any of the following|times|slots|options|openings|holds|dates|horarios|opciones|huecos|fechas)\b/;
/** a statement of nothing but a meeting and its time has no one doing anything in it */
const SOMEONE = /\b(?:i|we|he|she|they|you|who|have|has|had|yo|nosotros|tengo|tenemos|tiene|if|when|before|after|by|thanks?|thank|gracias)\b/;

const AGREED = /^\W*(?:(?:is that |that |all |sound |does that )?(?:ok|okay|good|works?|fine)|are you in|you in|can you make (?:it|that)|sirve|te (?:va|sirve|late)|va)\b.{0,24}\?/;
/** it isn't so, or may not be */
const UNSETTLED = /\bnot\b|\bno (?:esta|es|fue|queda|quedo|sera|se|ha|lo|la)\b|\b(?:might|may (?:be|not|have)|maybe|perhaps|possibly|probably|tentativ\w*|tbc|tbd|quiza\w*|tal vez|a lo mejor|puede (?:ser|que)|podria|probablemente|posiblemente|sin confirmar|por confirmar)\b/;
const HEDGED = new RegExp(String.raw`${UNSETTLED.source}|\b(?:no|could|should|would|can|either|unless|whether|seria|deberia|puede|ni|salvo)\b`);

/** Cheap: whether an email could say anything of this at all (most can't, and nothing more is read). */
const WORTH = /\d|noon|mediod|\b(?:works|sounds|perfect|sure|yes|see you|cancel|call|s[ií]|vale|dale|claro|nos vemos|me va|me sirve|de acuerdo|primer|segund|first|second|can'?t|no puedo|half past|quarter|either|any of|both|whichever|cualquiera|ambos|\w{3,6}day|let'?s|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)/i;

export function readScheduling(text: string, o: ReadOptions): MailScheduling {
  const about = o.arranged === true;
  const talked = about || o.offered === true;
  // with something arranged every word may change it
  if (!talked && !WORTH.test(text)) return NONE;
  const said = sentencesOf(text, sameTimeAs(text, o));
  const folded = said.map(fold);
  // a weekday alone in words that change what's arranged is reckoned from it (plan 522); in others it's the next one
  const changed = about && folded.some((w) => !ANOTHER_ONE.test(w) && (MOVES.test(w) || RESCHEDULES.test(w) || INSTEAD.test(w) || (NO.test(w) && (DAYISH.test(w) || COMING.test(w)))));
  const found = findTimes(text, changed ? { ...o, change: true } : o, said);
  const sentences = said.map((s, n): Sentence => {
    const words = folded[n]!;
    return { words, times: found.filter((t) => t.sentence === n), no: NO.test(words), blocked: PAST.test(words) || (NOT_ONE.test(words) && !DIRECT.test(words)), zone: zoneLine(s) !== null };
  });
  const length = lengthIn(text);
  const option = (t: MailTime): TimeOption => ({ startMs: t.startMs, endMs: t.endMs ?? (length ? t.startMs + length : null), window: t.window, zone: t.zone });
  const options = (t: MailTime): TimeOption[] => (t.or === null ? [option(t)] : [{ ...option(t), startMs: t.or, endMs: t.endMs !== null ? t.or + t.endMs - t.startMs : length && t.or + length }, option(t)]);
  const out: MailScheduling = { ...NONE, proposes: [], lengthMs: length, loose: new Map(found.flatMap((t) => (t.borrowed || t.bare ? [[t.startMs, t.borrowed ? "day" : "week"] as const] : []))) };
  const exact = (t: MailTime) => !t.allDay && t.sure && !t.limit;
  // "Thursday at 5" on a Thursday may be either one: both are offered, neither is ever the new time of something
  const open = (t: MailTime) => exact(t) || (!t.allDay && !t.limit && t.or !== null);
  const near = about && o.near !== undefined ? o.near : null;
  const dayEnd = (t: Pick<MailTime, "startMs" | "zone">) => dayEndMs(t.startMs, t.zone && regionClock(t.zone) ? t.zone : o.zone);
  const ofTheirs = (s: Sentence) => near !== null && s.times.some((t) => (t.allDay ? near >= t.startMs && near < dayEnd(t) : t.startMs === near));

  for (const [n, whole] of sentences.entries()) {
    // "Friday instead of Thursday at 4": Thursday is what it's not
    const s: Sentence = { ...whole, times: whole.times.filter((t) => !turnedDown(whole.words, t)) };
    const off = CANCELS.test(s.words) ? CANCELS : talked && CALLS_OFF.test(s.words) ? CALLS_OFF : null;
    if (off && !CANCEL_TALK.test(s.words) && (talked || MEETING.test(s.words))) {
      const what = off === CANCELS ? cancelled(s.words, o.before ?? "") : "meeting";
      const before = s.words.slice(0, off.exec(s.words)!.index).split(/[,;]/).at(-1)!;
      const maybe = ONLY_MAY.test(before) || (s.words.trimEnd().endsWith("?") && !ASKS_IT.test(s.words));
      if (what !== null && maybe) out.touches = about;
      else if (what === "meeting" && changes(off, s.words)) {
        // "cancel our 4pm", with the one at 3 arranged, isn't about that one: its clock counts, the day it borrows or not
        const at = s.times.find((t) => t.sure && !t.borrowed) ?? s.times.find((t) => !t.allDay);
        out.cancels ??= { at: at ? { startMs: !at.sure && near !== null && Math.abs(at.startMs - near) === DAY_MS / 2 ? near : at.startMs, allDay: at.allDay, ...(at.allDay && { endMs: dayEnd(at) }) } : null, more: false };
      } else if (what === "unsure" && changes(off, s.words)) out.touches = about;
      // "my flight got cancelled, can we do Monday instead?" is read on
      if (what !== null) continue;
    }
    const timed = s.times.filter((t) => !t.allDay);
    // "move", "push" and "change" are said of anything; of what's arranged when it's named, or a time is
    const ours = !ANOTHER_ONE.test(s.words);
    const moves = ours && MOVES.test(s.words) && (about ? MEETING.test(s.words) || s.times.length > 0 : MEETING.test(s.words) || RESCHEDULES.test(s.words));
    if (moves && timed.length && !changes(MOVES, s.words)) continue;
    const now = about && ours && !s.no && timed.some((t) => ofArranged(s.words.slice(0, t.clock), o.before ?? "") && ( /\b(?:now|new time(?: \w+){0,4}:?|start(?:s|ing)?|ahora|empez(?:amos|ando|ar)|empieza) (?:is |on |at |the |a las? )*$/.test(s.words.slice(0, t.start)) || /\b(?:now|new time(?: \w+){0,4}:?|start(?:s|ing)?|ahora|empezamos) (?:is |at |from |a las? )*$/.test(s.words.slice(0, t.clock))));
    // "10 instead of 9", "7:30 rather than 8:00": the one that's arranged, and its new time
    const swapped = about && ours && !s.no ? swap(whole, whole.times.filter((t) => !t.allDay), near) : null;
    if (swapped && !s.blocked) {
      out.moves ??= { to: option(swapped), from: { startMs: near!, allDay: false } };
      continue;
    }
    if ((moves || now) && timed.length && !s.blocked) {
      // the new time first, then which day it is: "moved to Sunday 7–10am" is this week's or that one's, for the user to pick
      // (plan 522). Of nothing arranged, only one it says for sure
      const said = timed.filter(about ? open : exact);
      const moved = movedIn(whole, said.map((t) => ({ ...t, sure: true })), option, o.zone) ?? (now && timed.length === 1 && said.length === 1 ? { to: option(said[0]!), from: null } : null);
      const to = moved && said.find((t) => t.startMs === moved.to.startMs);
      if (moved && to?.sure) {
        out.moves ??= moved;
        continue;
      }
      if (to) {
        out.touches = true;
        out.proposes.push(...options(to));
        continue;
      }
    }
    if (about && ours && !s.blocked && !s.no) {
      const shift = timed.length ? null : shiftOf(s.words);
      if (shift !== null) {
        out.shiftMs ??= shift;
        continue;
      }
    }
    if (about && !s.no && !timed.length && whole.times.length > s.times.length) out.touches = true;
    if (about && RESCHEDULES.test(s.words) && changes(RESCHEDULES, s.words)) out.touches = true;
    else if (about && moves && changes(MOVES, s.words) && !s.blocked) out.touches = true;
    if (s.no) {
      // "Thursday won't work, but Friday at 10 does" reads both ways: what's after the "but" is its own
      if (!s.blocked && (s.times.length || /\b(?:that|it|those|these|any|none|time|day|then|either|make|ninguno|ese|esa|esos|eso)\b/.test(s.words))) out.declines = true;
      if (about && (ofTheirs(s) || COMING.test(s.words))) out.touches = true;
      const but = /\b(?:but|however|though|pero|aunque|instead|mejor|how about|what about|que tal|y si)\b/.exec(s.words);
      if (!but) continue;
      const after = s.times.filter((t) => t.start > but.index && exact(t));
      if (after.length && !s.blocked) out.proposes.push(...after.map(option));
      continue;
    }
    if (s.blocked) continue;
    const question = s.words.trimEnd().endsWith("?");
    const yes = YES.test(s.words) && !question && !LIST_HEAD.test(s.words);
    const either = EITHER.test(s.words) && !question && !s.times.length && /\b(?:works?|fine|good|great|ok|okay|perfect|suits?|free|available|would|bien|sirven?|perfecto|whichever|cualquiera)\b/.test(s.words);
    if (yes || either) {
      const nth = either ? null : LAST.test(s.words) ? -1 : (NTH.find(([re]) => re.test(s.words))?.[1] ?? null);
      // one that reads two ways still says the yes isn't to just anything
      const times = s.times.filter((t) => !t.limit).map((t) => ({ startMs: t.startMs, allDay: t.allDay, sure: t.sure, ...(t.allDay && { endMs: dayEnd(t) }) }));
      out.accepts = { any: (out.accepts?.any ?? true) && !times.length && nth === null, either: either || out.accepts?.either === true, times: [...(out.accepts?.times ?? []), ...times], nth: nth ?? out.accepts?.nth ?? null };
    } else {
      const nth = NTH.find(([re]) => re.test(s.words))?.[1];
      if (nth !== undefined && !s.times.length) out.accepts ??= { any: false, either: false, times: [], nth };
    }
    const asks = ASKS.test(s.words) || timeAsked(s);
    const changing = INSTEAD.test(s.words) || (about && /\b(?:better|rather|prefer\w*)\b/.test(s.words));
    // a clock with no day beside it is one of the arranged day's only when it changes it ("call me at 5")
    const clear = s.times.filter((t) => open(t) && (!t.borrowed || !about || changing || yes));
    if (!clear.length) {
      const another = asks && s.times.some((t) => t.borrowed && !t.allDay && t.startMs !== near) && ANOTHER.test(s.words);
      if (about && ((changing && (asks || INSTEAD.test(s.words))) || another) && !yes) out.touches = true;
      continue;
    }
    const sure = clear.filter(exact);
    const listing = listed(sentences, n);
    // "Your table is booked!", and its one time on a line below
    const booked = sure.length === 1 && found.filter(exact).length === 1 && !question && s.words.split(/\s+/).length <= 9 && sentences.slice(0, n).some((b) => !b.times.length && !b.no && !b.blocked && SETTLED.test(b.words));
    if (!asks && sure.length && !UNSETTLED.test(s.words) && (booked || SETTLED.test(s.words))) out.settled ??= option(sure[0]!);
    // "how about Friday at 10 instead?": another time for what's already arranged (a first offer, when nothing is)
    else if (asks || OFFERS.test(s.words) || eitherOr(s, clear)) {
      // this week's or that one's: both are offered, as its new time
      if (about && changing && !sure.length) out.touches = true;
      if (clear.length === 1 && sure.length === 1 && !clear[0]!.window && changing) out.moves ??= { to: option(clear[0]!), from: null };
      else out.proposes.push(...clear.flatMap(options));
    } else if (yes || listing) out.proposes.push(...(yes ? sure.map(option) : clear.flatMap(options)));
    else if (sure.length === 1 && !question && MEETING_NOUN.test(s.words) && !SOMEONE.test(s.words) && !HEDGED.test(s.words) && s.words.split(/\s+/).length <= (AGREED.test(sentences[n + 1]?.words ?? "") ? 18 : 12)) {
      // "Tech scout Friday at 9. OK?"
      if (AGREED.test(sentences[n + 1]?.words ?? "")) out.proposes.push(option(sure[0]!));
      else out.states ??= option(sure[0]!);
    }
  }
  if (out.cancels && sentences.some((s) => !s.no && STILL_ON.test(s.words) && MEETING.test(s.words) && !CANCELS.test(s.words))) out.cancels = null;
  if (out.cancels) out.cancels.more = sentences.reduce((n, s) => n + [...s.words.matchAll(EVERY_CANCEL)].length, 0) > 1;
  // one time read both ways in a mail ("confirmed for Thursday at 3 … does that still work?") is settled
  if (out.settled) out.proposes = out.proposes.filter((p) => p.startMs !== out.settled!.startMs);
  return out;
}

/** The other time of "10 instead of 9", when one of the two is what's arranged. */
function swap(s: Sentence, timed: readonly MailTime[], near: number | null): MailTime | null {
  const at = /\b(?:instead(?: of)?|rather(?: than)?|not|en (?:vez|lugar)(?: de)?|no) (?:at |a las? |the )*$/;
  const old = timed.find((t) => near !== null && (t.startMs === near || (!t.sure && Math.abs(t.startMs - near) === DAY_MS / 2)) && at.test(s.words.slice(0, t.clock)));
  const to = old && timed.filter((t) => t !== old);
  return to?.length === 1 && to[0]!.sure && !to[0]!.window && to[0]!.startMs !== near ? to[0]! : null;
}

/** "Either Monday at 11 or Tuesday at 9:30": a choice is an offer, whatever else it says */
const eitherOr = (s: Sentence, clear: readonly MailTime[]): boolean => clear.length > 1 && /\b(?:or|o|u)\b/.test(s.words.slice(clear[0]!.end, clear.at(-1)!.clock));

/**
 * A time on a line of its own belongs to the question that introduces or follows its list ("Would any of these work?", then
 * Mon 9:00, Tue 14:00): the nearest line with no time of its own, either side.
 */
function listed(sentences: readonly Sentence[], n: number): boolean {
  const bare = sentences[n]!.words.split(/\s+/).length <= 14;
  if (!bare) return false;
  const asks = (s: Sentence | undefined) => !!s && !s.no && !s.blocked && (ASKS.test(s.words) || OFFERS.test(s.words) || LIST_HEAD.test(s.words));
  const up = sentences.slice(0, n).findLast((s) => !s.times.length && !HEADING.test(s.words) && (!s.zone || asks(s)));
  const down = sentences.slice(n + 1).find((s) => !s.times.length);
  return asks(up) || (!!down && ASKS.test(down.words) && !down.no && !down.blocked);
}

/** "from Thursday at 3 to Friday at 10", "move our call to Friday at 10": the new time is the one after its "to". */
function movedIn(s: Sentence, timed: readonly MailTime[], option: (t: MailTime) => TimeOption, zone: string): MailScheduling["moves"] {
  const verb = MOVES.exec(s.words);
  const makes = verb?.[0].startsWith("make") === true;
  const said = verb?.index ?? 0;
  const led = (at: number) => at > said && /\b(?:to|for|until|till|now|a|al|para|hasta)\s+(?:el |la |las |the |at |a )?(?:las )?$/.test(s.words.slice(0, at));
  const to = timed.findLast((t) => t.sure && (led(t.start) || led(t.clock))) ?? (timed.length === 1 && timed[0]!.clock > said && (makes || /\binstead\b|\bmejor\b/.test(s.words)) ? timed[0] : undefined);
  if (!to) return null;
  // "our 4pm meeting": its clock is the old time too, on the day they're talking about
  const before = s.times.filter((t) => t !== to && t.sure && t.start < to.start);
  const from = before.find((t) => /\b(?:from|de|del|desde) (?:el )?$/.test(s.words.slice(0, t.start))) ?? before.at(-1);
  return { to: option(to), from: from ? { startMs: from.startMs, allDay: from.allDay, ...(from.allDay && { endMs: dayEndMs(from.startMs, from.zone && regionClock(from.zone) ? from.zone : zone) }) } : null };
}
