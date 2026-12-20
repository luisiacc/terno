import { findTimes, lengthIn, sentencesOf, type FindTimesOptions, type MailTime } from "./find-times";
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
  /** it says yes to what was offered: to everything (`any`), to the day or time it names, or to the nth */
  accepts: { any: boolean; times: { startMs: number; allDay: boolean; sure: boolean }[]; nth: number | null } | null;
  /** it turns down what was offered */
  declines: boolean;
  /** the new time of something already arranged, and the old one when it names it */
  moves: { to: TimeOption; from: { startMs: number; allDay: boolean } | null } | null;
  /** it calls it off; `at`: the day or time it names for it */
  cancels: { at: { startMs: number; allDay: boolean } | null } | null;
}

/** A meeting no mail gave a length. */
export const DEFAULT_MEETING_MS = 30 * 60_000;

// What's folded: accents, curly quotes, case. `\b` then works on Spanish words.
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/[’‘]/g, "'").toLowerCase();

const SPANISH_MEETING = "(?:reunir|hablar|ver|quedar|llamar|juntar|conectar|platicar|charlar|comer|cenar|almorzar|desayunar|venir|unir|asistir|coincidir|conversar)(?:nos|te|me|se|le)?";

const ASKS = new RegExp(
  [
    String.raw`\b(?:can|could|shall|should|may|might) (?:we|you|i) (?:please |maybe |possibly |all )?(?:do|meet|talk|chat|speak|call|hop|jump|connect|catch|sync|get|have|grab|schedule|book|make|come|join|stop|swing|drop|set|plan|start|aim|try|host|see|visit|discuss|review|go|say)\b`,
    String.raw`\b(?:are|r|is|will|would) (?:you|u|y'all|everyone|anyone|both of you|the team) (?:\w+ )?(?:free|available|around|up for|able|open|ok|okay)\b`,
    String.raw`\b(?:do|would|does|did|will) (?:any|either|one|some|these|those|this|that|it|the following|\S+(?: \S+){0,8}?) (?:of (?:these|those) )?(?:(?:times?|slots?|options?) )?(?:work|suit|fit|be (?:good|ok|okay|possible|better|convenient))\b`,
    String.raw`\b(?:any|either|one|which) of (?:these|those|them|the (?:following|times|slots))(?: \w+){0,3}? (?:works?|suits?|fits?|is (?:good|best|better|ok|okay|convenient))\b`,
    String.raw`\b(?:which|what) (?:one |time |day |slot )?(?:works|suits|is (?:good|best|better)) (?:best |better )?(?:for )?(?:you|u)\b`,
    String.raw`\b(?:how|what) about\b`,
    String.raw`\b(?:let'?s|lets) (?:do|meet|talk|chat|speak|call|plan|aim|say|go|try|catch|sync|get|have|grab|schedule|book|make|connect|hop|jump|shoot|regroup)\b`,
    String.raw`\b(?:do you have|have you got|got|have) (?:(?:a |any |some )?(?:time|minute|moment|slot|availability)|\d{1,3} ?(?:min|minutes))\b`,
    String.raw`\b(?:want|like|love|prefer|happy|hoping|glad|propose|suggest|wondering if|fancy|up for)\b.{0,60}\b(?:meet|talk|chat|speak|call|coffee|lunch|dinner|breakfast|drinks|catch up|connect|sync|interview|visit|demo|session|walk you)\b`,
    String.raw`^(?:\W|hi|hey|hola|so|ok|okay|quick)*(?:coffee|lunch|dinner|breakfast|drinks|call|quick call|chat|sync|zoom|beers?|cafe|comida|cena|almuerzo|llamada|reunion)\b.*\?`,
    // of a meeting, or of nothing but a time: "¿puedes enviar el informe…?" asks for something else
    String.raw`\b(?:podemos|podriamos|podrias|puedes|puede|podria|pueden|podeis)(?=\s*(?:[?,]|$)|\s+(?:${SPANISH_MEETING}|(?:tener|hacer|agendar|programar|poner|tomar(?:nos)?|fijar) (?:una?|la|el|el|tu|nuestra) ?(?:llamada|reunion|videollamada|cita|cafe|junta|charla|entrevista)?|hacerl[oa]|agendarl[oa]|a las?|el|la|al|este|esta|hoy|manana|pasado|lunes|martes|miercoles|jueves|viernes|sabado|domingo|\d))`,
    String.raw`\b(?:nos vemos|quedamos|hablamos|nos reunimos|nos juntamos|nos conectamos|agendamos|lo hacemos|lo vemos|cenamos|comemos|almorzamos)\b.*\?`,
    String.raw`\b(?:te|le|les|os) (?:va|viene|queda|sirve|vale|parece|funciona|acomoda|conviene|late)\b`,
    String.raw`\b(?:que tal|que te parece|como (?:te|le|les) (?:va|viene|queda)|(?:estas|esta|estan|estais) (?:libre|disponible)|tienes? (?:un (?:rato|hueco|momento)|tiempo|disponibilidad|\d+ minutos))\b`,
    String.raw`\b(?:propongo|proponemos|sugiero|me gustaria (?:reunir|hablar|ver|agendar)|quisiera (?:agendar|reunir))`,
  ].join("|"),
);
/** a question that only names a time ("Friday at 3?"), or a meeting beside it ("Thursday at 3 or 4 for our call?") */
const MEETING_NOUN = /\b(?:call|meeting|meet|chat|interview|appointment|sync|lunch|dinner|coffee|breakfast|drinks|demo|consultation|catch-?up|standup|stand-up|1:1|one-on-one|video ?call|zoom|llamada|videollamada|reunion|cita|entrevista|comida|cena|almuerzo|cafe|junta|charla|vernos|hablar)\b/;
function timeAsked(s: Sentence): boolean {
  if (!s.words.trimEnd().endsWith("?")) return false;
  if (MEETING_NOUN.test(s.words)) return true;
  const left = s.times.reduce((words, t) => words.replace(fold(t.quote), " "), s.words);
  return (left.match(/[a-z]{2,}/g) ?? []).filter((w) => !FILLER.test(w)).length <= 2;
}
const FILLER = /^(?:at|on|or|the|and|so|maybe|then|say|pm|am|el|la|las|los|de|en|por|o|y|tarde|manana|noche|hi|hey|hello|hola)$/;

/** "I'm free Thursday at 3", "puedo el martes a las 11": their own openings, offered */
const OFFERS = /\b(?:i'?m|i am|we'?re|we are) (?:\w+ )?(?:free|available|open|around)\b|\b(?:i|we) (?:can|could) (?:\w+ )?(?:do|meet|make|talk|chat|call|offer)\b|\b(?:i|we) have (?:\w+ ){0,3}(?:openings?|slots?|availability|time)\b|\b(?:works?|suits?|is (?:good|best|better|perfect|great|fine|ideal)|are good)\b.{0,12}\b(?:for|on) (?:me|us|my (?:side|end))\b|\bworks? (?:best|better|well|great)\b|\b(?:mejor|puedo|podemos|tengo (?:libre|hueco|disponible)|estoy (?:libre|disponible)|me (?:va|viene|queda|sirve|funciona|acomoda))\b/;
const SETTLED = /\b(?:is|are|been|'s|now|all) (?:\w+ )?(?:confirmed|booked|scheduled|set|reserved|on the calendar|locked in)\b|\b(?:confirming|this confirms|reminder (?:of|for|that)|reminder:)|\bconfirmed (?:for|:|on)|\byour (?:\w+ ){0,3}(?:appointment|reservation|booking|interview|consultation|table|session|visit|flight|check-?in|class|lesson|viewing|tour)\b(?: \w+){0,6} (?:is|on|at|for)\b|\b(?:see|talk to|speak to) (?:you|u|ya)\b|\b(?:tu|su) (?:\w+ ){0,2}(?:cita|reserva|reservacion|entrevista|consulta|vuelo|mesa|clase|sesion|visita)\b|\b(?:confirmad[oa]s?|agendad[oa]s?|reservad[oa]s?|programad[oa]s?)\b|\b(?:nos vemos|quedamos|hablamos|te (?:veo|espero)|los? esper[oa]mos?)\b/;
const YES = /\b(?:works? (?:for (?:me|us)|on (?:my|our) (?:end|side)|great|well|perfectly)|that works|sounds (?:good|great|perfect|lovely|like a plan)|perfect|see (?:you|u) (?:then|there)|you'?re on|it'?s a (?:date|plan|deal)|deal|i'?ll be there|count me in|i'?m in|that'?s (?:fine|good|great|perfect|ok(?:ay)?)|(?:that|this|it|time|day) (?:is|suits|fits)(?: \w+)? (?:me|fine|good|great|perfect)|let'?s do (?:it|that|this)|looking forward to it|i can (?:do|make) (?:that|it)|i(?:'ll| will) take|i(?:'d| would) prefer|let'?s (?:do|go with))\b|^(?:\W*(?:hi|hey|hola|hello)\b[^.!,\n]{0,20}[,.!]?\s*)?(?:yes|yep|yeah|yup|sure|done|confirmed|confirmado|si|claro|vale|dale|perfecto|genial|listo|de acuerdo|hecho|okay|ok|great)\b|\b(?:me (?:va|viene|queda|sirve|funciona|parece) (?:bien|perfecto|genial|estupendo|muy bien)|me (?:sirve|funciona)|perfecto|de acuerdo|ahi (?:nos vemos|estare)|alli estare|nos vemos (?:entonces|ahi|alli)|cuenta conmigo|quedamos asi|trato hecho)\b|\bworks(?= *(?:[!.,]|$))/;
const NO = /\b(?:can'?t|cannot|can not|won'?t|will not|doesn'?t|does not|don'?t|isn'?t|is not|not (?:free|available|able|going to|possible)|unable|unavailable|unfortunately|no longer|never|neither|rather not|tied up|conflict|busy)\b|\bno (?:puedo|podemos|podre|podremos|podria|me (?:va|viene|queda|sirve|es)|es posible|estoy|estare|hay|tengo|llego|alcanzo)\b|\b(?:imposible|ocupad[oa]|tampoco|lamentablemente|desafortunadamente)\b/;
/** "please don't cancel", "¿podemos no moverla?": the no is the change's own */
const KEPT = /\b(?:don'?t|do not|didn'?t|did not|won'?t|will not|not|never|without|no need to|rather than|no|nunca|sin|en vez de)\s+(?:(?:to|have|need|want|going|even|lo|la|los|las|se|nos|te|vamos|quiero|hace|falta|a)\s+){0,3}$/;
const changes = (re: RegExp, words: string): boolean => {
  const m = re.exec(words);
  return !!m && !KEPT.test(words.slice(0, m.index));
};
/** times that aren't a meeting's: due, open, over, supposed */
const NOT_ONE = new RegExp(
  [
    String.raw`\b(?:deadline|due|overdue|expires?|expiring|ends?|ending|closes?|closing|cut-?off|rsvp by|no later than|at the latest|eod|submit|deliver(?:y|ed|s)?|deliverables?|shipp?(?:ed|ing|s)|arriv(?:e|es|ing|ed)|deploy(?:ment|ing|ed)?|release[ds]?|launch(?:es|ed)?|maintenance|outage|downtime|webinar|sale|offer|discount|register|tickets?|doors open|live stream|episode|airs)\b`,
    String.raw`\b(?:office|store|shop|opening|business|support|working) hours\b|\b(?:we'?re|is|are) (?:open|closed)\b|\b(?:opens?|closed|abrimos|abre|abren|cierra|cierran|cerramos|cerrado|abierto|horario)\b`,
    String.raw`\b(?:if (?:we|i|you|they) (?:had|met|were|did)|would have|had (?:we|i|to)|were|was|went|met|sent|happened|said|told|spoke|talked|discussed|hablamos ayer|fue|envie|envio|enviamos|salio|llego|estuvo|hubo|dijo)\b`,
    String.raw`\b(?:vence|vencimiento|entrega|entregar|fecha limite|plazo|a mas tardar|caduca|termina|finaliza|oferta|descuento|inscribete|registrate|boletos|entradas)\b`,
  ].join("|"),
);
const CANCELS = /\b(?:cancel(?:l?ed|l?ing|s)?|call(?:ing|ed)? (?:\w+ )?off|scrap|(?:is|has been|was) cancell?ed|not happening|cancel(?:o|amos|ar|ada|ado|aron|ando|e|en)|suspend(?:ida|ido|emos|er))\b/;
/** about a rule or an offer, never this meeting */
const CANCEL_TALK = /\b(?:free cancell?ation|cancell?ation (?:policy|fee)|cancel (?:any ?time|your (?:subscription|plan|membership|order)|at any)|^to cancel|\bto cancel,|\bor cancel\b|if you (?:need|want|have) to|unless|can cancel|may cancel|politica de cancelacion|para cancelar|si (?:necesitas|necesita|deseas|desea|quieres) cancelar)\b/;
const MOVES = /\b(?:move|moved|moving|push|pushed|pushing|reschedul(?:e|ed|ing)|shift|shifted|bump|bumped|postpone[d]?|change[d]?|swap|mover|movemos|movamos|muevo|moverla|moverlo|movido|movida|pasar|pasamos|pasemos|pasarla|pasarlo|pasa|cambiar|cambiamos|cambiemos|cambiarla|cambiarlo|cambio|cambia|reprogram\w+|reagend\w+|aplaz\w+|pospon\w+|posponer|adelant\w+)\b/;
const INSTEAD = /\binstead\b|\bmejor\b|\ben (?:vez|lugar)\b/;
/** "can we move it?" needs to be about a meeting, not a desk */
const MEETING = /\b(?:call|meeting|chat|interview|appointment|sync|session|lunch|dinner|coffee|breakfast|visit|review|demo|consultation|catch-?up|standup|stand-up|1:1|one-on-one|it|this|that|ours?|us|things?|llamada|reunion|cita|entrevista|comida|cena|almuerzo|cafe|sesion|visita|consulta|junta|clase|charla|la|lo|nuestr[oa])\b/;
const NTH: readonly (readonly [RegExp, number])[] = [
  [/\b(?:the )?(?:first|1st|former|earlier) (?:one|option|slot|time|works?|is|suits|would)|\b(?:el|la) primer[oa]?\b|\bopcion (?:1|uno)\b/, 0],
  [/\b(?:the )?(?:second|2nd) (?:one|option|slot|time|works?|is|suits|would)|\b(?:el|la) segund[oa]\b|\bopcion (?:2|dos)\b/, 1],
  [/\b(?:the )?(?:third|3rd) (?:one|option|slot|time|works?|is|suits|would)|\b(?:el|la) tercer[oa]?\b|\bopcion (?:3|tres)\b/, 2],
];
const LAST = /\b(?:the )?(?:latter|last|later) (?:one |option |slot |time )?(?:works?|is|suits|would)\b|\b(?:el|la) ultim[oa]\b/;

const NONE: MailScheduling = { proposes: [], settled: null, accepts: null, declines: false, moves: null, cancels: null };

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
const LIST_HEAD = /\b(?:times|slots|options|openings|horarios|opciones|huecos)\b/;

/** Cheap: whether an email could say anything of this at all (most can't, and nothing more is read). */
const WORTH = /\d|noon|mediod|\b(?:works|sounds|perfect|sure|yes|see you|cancel|call|s[ií]|vale|dale|claro|nos vemos|me va|me sirve|de acuerdo|primer|segund|first|second|can'?t|no puedo)/i;

export function readScheduling(text: string, o: FindTimesOptions): MailScheduling {
  if (!WORTH.test(text)) return NONE;
  const found = findTimes(text, o);
  const sentences = sentencesOf(text).map((s, n): Sentence => {
    const words = fold(s);
    return { words, times: found.filter((t) => t.sentence === n), no: NO.test(words), blocked: NOT_ONE.test(words), zone: zoneLine(s) !== null };
  });
  const length = lengthIn(text);
  const option = (t: MailTime): TimeOption => ({ startMs: t.startMs, endMs: t.endMs ?? (length ? t.startMs + length : null), window: t.window, zone: t.zone });
  const out: MailScheduling = { ...NONE, proposes: [] };
  const usable = (t: MailTime) => !t.allDay && t.sure && !t.limit;

  for (const [n, s] of sentences.entries()) {
    const off = CANCELS.test(s.words);
    if (off && !CANCEL_TALK.test(s.words) && MEETING.test(s.words)) {
      if (changes(CANCELS, s.words)) {
        const at = s.times.find((t) => t.sure);
        out.cancels ??= { at: at ? { startMs: at.startMs, allDay: at.allDay } : null };
      }
      continue;
    }
    const timed = s.times.filter((t) => !t.allDay);
    if (MOVES.test(s.words) && MEETING.test(s.words) && timed.length && !changes(MOVES, s.words)) continue;
    if (MOVES.test(s.words) && MEETING.test(s.words) && timed.length && !s.blocked) {
      const moved = movedIn(s, timed, option);
      if (moved) {
        out.moves ??= moved;
        continue;
      }
    }
    if (s.no) {
      // "Thursday won't work, but Friday at 10 does" reads both ways: what's after the "but" is its own
      if (!s.blocked && (s.times.length || /\b(?:that|it|those|these|any|none|time|day|then|either|make|ninguno|ese|esa|esos|eso)\b/.test(s.words))) out.declines = true;
      const but = /\b(?:but|however|though|pero|aunque|instead|mejor)\b/.exec(s.words);
      if (!but) continue;
      const after = s.times.filter((t) => s.words.indexOf(fold(t.quote)) > but.index && usable(t));
      if (after.length && !s.blocked) out.proposes.push(...after.map(option));
      continue;
    }
    if (s.blocked) continue;
    const yes = YES.test(s.words) && !s.words.trimEnd().endsWith("?") && !LIST_HEAD.test(s.words);
    if (yes) {
      const nth = LAST.test(s.words) ? -1 : (NTH.find(([re]) => re.test(s.words))?.[1] ?? null);
      // one that reads two ways still says the yes isn't to just anything
      const times = s.times.filter((t) => !t.limit).map((t) => ({ startMs: t.startMs, allDay: t.allDay, sure: t.sure }));
      out.accepts = { any: (out.accepts?.any ?? true) && !times.length && nth === null, times: [...(out.accepts?.times ?? []), ...times], nth: nth ?? out.accepts?.nth ?? null };
    } else {
      const nth = NTH.find(([re]) => re.test(s.words))?.[1];
      if (nth !== undefined && !s.times.length) out.accepts ??= { any: false, times: [], nth };
    }
    const clear = s.times.filter(usable);
    if (!clear.length) continue;
    const asks = ASKS.test(s.words) || timeAsked(s);
    if (!asks && SETTLED.test(s.words)) out.settled ??= option(clear[0]!);
    // "how about Friday at 10 instead?": another time for what's already arranged (a first offer, when nothing is)
    else if (asks || OFFERS.test(s.words)) {
      if (clear.length === 1 && !clear[0]!.window && INSTEAD.test(s.words)) out.moves ??= { to: option(clear[0]!), from: null };
      else out.proposes.push(...clear.map(option));
    } else if (yes || listed(sentences, n)) out.proposes.push(...clear.map(option));
  }
  // one time read both ways in a mail ("confirmed for Thursday at 3 … does that still work?") is settled
  if (out.settled) out.proposes = out.proposes.filter((p) => p.startMs !== out.settled!.startMs);
  return out;
}

/**
 * A time on a line of its own belongs to the question that introduces or follows its list ("Would any of these work?", then
 * Mon 9:00, Tue 14:00): the nearest line with no time of its own, either side.
 */
function listed(sentences: readonly Sentence[], n: number): boolean {
  const bare = sentences[n]!.words.split(/\s+/).length <= 9;
  if (!bare) return false;
  const asks = (s: Sentence | undefined) => !!s && !s.no && !s.blocked && (ASKS.test(s.words) || OFFERS.test(s.words) || LIST_HEAD.test(s.words));
  const up = sentences.slice(0, n).findLast((s) => !s.times.length && (!s.zone || asks(s)));
  const down = sentences.slice(n + 1).find((s) => !s.times.length);
  return asks(up) || (!!down && ASKS.test(down.words) && !down.no && !down.blocked);
}

/** "from Thursday at 3 to Friday at 10", "move our call to Friday at 10": the new time is the one after its "to". */
function movedIn(s: Sentence, timed: readonly MailTime[], option: (t: MailTime) => TimeOption): MailScheduling["moves"] {
  const at = (t: MailTime) => s.words.indexOf(fold(t.quote));
  const verb = MOVES.exec(s.words)!.index;
  const to = timed.findLast((t) => t.sure && at(t) > verb && /\b(?:to|for|until|till|a|al|para|hasta)\s+(?:el |la |las |the )?$/.test(s.words.slice(0, at(t)))) ?? (timed.length === 1 && timed[0]!.sure && at(timed[0]!) > verb && /\binstead\b|\bmejor\b/.test(s.words) ? timed[0] : undefined);
  if (!to) return null;
  const from = s.times.find((t) => t !== to && t.sure && at(t) < at(to));
  return { to: option(to), from: from ? { startMs: from.startMs, allDay: from.allDay } : null };
}
