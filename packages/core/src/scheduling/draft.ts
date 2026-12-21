import { fold } from "./fold";
import { DEFAULT_MEETING_MS, notAMeeting, readScheduling } from "./intent";
import { findTimes, sameTimeAs, wallOf, type FindTimesOptions } from "./find-times";
import { sentencesOf } from "./sentences";

const SHORT = 8;
/** the writer speaks for themselves, or says it suits */
const MINE = /\b(?:i|i'?m|we|we'?re|me|us|my|our|let'?s|can do|could do|works?|suits?|yo|nosotros|nos|mi|puedo|podemos|tengo|tenemos|estoy|estamos|va bien|funciona)\b/;
/** words that turn the times down without the rules reading a no */
const BAD = /\b(?:bad|no good|not good|(?:don'?t|doesn'?t|won'?t) work|can'?t|cannot|no me (?:va|sirve)|no puedo|no podemos|mal)\b/;

/** a clock and nothing else: "4pm", "Yes, at 4:30!", "a las 4" */
const ONLY_A_CLOCK = /^\W*(?:(?:yes|yep|ok|okay|sure|perfect|si|vale|claro|perfecto)\b\W*)?(?:(?:at|a las?)\s+\d{1,2}(?::\d{2})?(?:\s?[ap]\.?\s?m\b)?|\d{1,2}(?::\d{2})?\s?[ap]\.?\s?m\b|\d{1,2}:\d{2})\W*$/;

/** the clause of a clock with no day answers or asks: "4 works", "could we do 5:30pm"; "I leave at 4pm" does neither (Astra's review) */
const ANSWERS = /\b(?:works?|suits?|fits?|fine|good|great|perfect|ok|okay|free|available|better|best|prefer|can do|could do|do|make it|meet|chat|talk|have|how about|what about|let'?s|see you|it is|say|bien|libre|mejor|prefiero|puedo|podemos|podria|podriamos|puedes|funcionan?|sirven?|queda|parece|vemos|quedamos|que tal|sea|vernos|hablamos)\b/;
const GOES = /\b(?:leav\w+|land\w*|arriv\w+|depart\w*|fl(?:y|ight)\w*|finish\w*|gets? (?:out|off|back|home|in)|pick(?:ing)? up|(?:start|end)s?|out (?:at|by)|salgo|sales?|salimos|llego|llegan?|aterriz\w+|vuelo|termin\w+|acab\w+|recoj\w+|recoger)\b/;
const CLAUSE = /[,;.!?\n]|\s(?:but|because|since|and|as|so|though|although|pero|porque|ya que|y|aunque)\s/g;
/** what's left of a clause once its clocks and what joins them are gone */
const CLOCKS = /\b(?:(?:at|a las?|las?|or|o|u|then|entonces|yes|si)\b|\d{1,2}(?:[:.]\d{2})?(?:\s?[ap]\.?\s?m\b\.?)?)|\W/g;
/** the words around a clock, to where its clause ends either way */
function clauseAt(sentence: string, at: number): string {
  let from = 0;
  for (const m of sentence.matchAll(CLAUSE)) {
    if (m.index >= at) return sentence.slice(from, m.index);
    from = m.index + m[0].length;
  }
  return sentence.slice(from);
}

/** A time of the line a reply answers, as `draftTimes` takes it. */
export interface OfferedTime {
  startMs: number;
  endMs: number | null;
  window: boolean;
}
/** A time a draft names, as the note above Send checks it; `window`: any time in it ("between 2 and 4"), plan 517. */
export interface DraftTime {
  startMs: number;
  endMs: number;
  window?: true;
}

/**
 * Plan 511: the times a draft offers or says yes to, as the user writes it. Only those that read one way and lie ahead:
 * what it turns down, tells about or calls a deadline is no one's plan. Plan 517: its windows too, and each of a few
 * times in a short one. Plan 523: `offered` is what the conversation's line offers: on one day, a clock with none is on it,
 * and a yes to one of them is as long as it, unless the draft says how long.
 */
export function draftTimes(text: string, { offered = [], ...given }: FindTimesOptions & { offered?: readonly OfferedTime[] }): DraftTime[] {
  const [first] = offered;
  const oneDay = first && offered.every((t) => wallOf(t.startMs, given.zone).day === wallOf(first.startMs, given.zone).day);
  const o: FindTimesOptions = oneDay ? { ...given, day: first.startMs } : given;
  const said = readScheduling(text, { ...o, own: true });
  /** its own end, the draft's length, the offer's, the usual one */
  const span = (startMs: number, endMs: number | null = null): DraftTime => {
    const theirs = offered.find((t) => t.startMs === startMs && !t.window && t.endMs !== null);
    return { startMs, endMs: endMs ?? startMs + (said.lengthMs ?? (theirs ? theirs.endMs! - startMs : DEFAULT_MEETING_MS)) };
  };
  const options = [...said.proposes, ...(said.settled ? [said.settled] : []), ...(said.moves ? [said.moves.to] : [])];
  const own = { ...o, own: true };
  const sentences = sentencesOf(text, sameTimeAs(text, own));
  const found = findTimes(text, own, sentences);
  /** it takes the conversation's day, and its own words are no answer: what they do then is theirs */
  const elsewhere = (startMs: number) => {
    const f = found.find((x) => x.startMs === startMs);
    if (!f?.borrowed) return false;
    const clause = clauseAt(fold(sentences[f.sentence] ?? ""), f.clock);
    return GOES.test(clause) || (!ANSWERS.test(clause) && clause.replace(CLOCKS, "") !== "");
  };
  /** a window as the mail writes it, from the sentence that says it */
  const windowAt = (startMs: number) => found.find((f) => f.window && f.endMs !== null && f.startMs === startMs);
  // a window is the writer's to offer ("I'm free", "let's", "works for me"), in its own sentence: never one they pass on
  // ("I checked. She is free 2 to 5"; Astra's critique and review)
  const mine = (startMs: number) => {
    const f = windowAt(startMs);
    return f !== undefined && MINE.test(fold(sentences[f.sentence] ?? ""));
  };
  const spans = new Map<number, DraftTime>();
  for (const t of options) {
    if (spans.has(t.startMs)) continue;
    if (t.window) {
      if (t.endMs !== null && mine(t.startMs)) spans.set(t.startMs, { startMs: t.startMs, endMs: t.endMs, window: true });
    } else spans.set(t.startMs, span(t.startMs, t.endMs));
  }
  // a yes to a window ("Yes, Tuesday between 2 and 4") is that window, never a meeting at its start (Astra's review)
  for (const t of said.accepts?.times ?? []) {
    if (t.allDay || !t.sure || spans.has(t.startMs)) continue;
    const w = windowAt(t.startMs);
    spans.set(t.startMs, w ? { startMs: w.startMs, endMs: w.endMs!, window: true } : span(t.startMs));
  }
  // a few words and its times, "el jueves a las 10", "Tue 10am, Wed 11am": the times are what it says (plans 514, 517). Never
  // a window here, nor what it calls bad: "Friday between 2 and 5 is bad", "Tue 10am, Wed 11am are no good" (Astra's critique),
  // nor a clock on the conversation's day, unless it's all it says: "I leave at 4pm" (plan 523)
  const folded = fold(text);
  if (!spans.size && !said.declines && !said.cancels && text.trim().split(/\s+/).length <= SHORT && !notAMeeting(folded) && !BAD.test(folded)) {
    for (const t of found) if (t.sure && !t.allDay && !t.limit && !t.window && (!t.borrowed || ONLY_A_CLOCK.test(folded))) spans.set(t.startMs, span(t.startMs, t.endMs));
  }
  return [...spans.values()].filter((t) => t.startMs > o.sentAt && !elsewhere(t.startMs)).sort((a, b) => a.startMs - b.startMs);
}
