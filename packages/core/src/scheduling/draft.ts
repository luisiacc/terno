import { fold } from "./fold";
import { DEFAULT_MEETING_MS, notAMeeting, readScheduling } from "./intent";
import { findTimes, sameTimeAs, type FindTimesOptions } from "./find-times";
import { sentencesOf } from "./sentences";

const SHORT = 8;
/** the writer speaks for themselves, or says it suits */
const MINE = /\b(?:i|i'?m|we|we'?re|me|us|my|our|let'?s|can do|could do|works?|suits?|yo|nosotros|nos|mi|puedo|podemos|tengo|tenemos|estoy|estamos|va bien|funciona)\b/;
/** words that turn the times down without the rules reading a no */
const BAD = /\b(?:bad|no good|not good|(?:don'?t|doesn'?t|won'?t) work|can'?t|cannot|no me (?:va|sirve)|no puedo|no podemos|mal)\b/;

/** A time a draft names, as the note above Send checks it; `window`: any time in it ("between 2 and 4"), plan 517. */
export interface DraftTime {
  startMs: number;
  endMs: number;
  window?: true;
}

/**
 * Plan 511: the times a draft offers or says yes to, as the user writes it. Only those that read one way and lie ahead:
 * what it turns down, tells about or calls a deadline is no one's plan. Plan 517: its windows too, and each of a few
 * times in a short one.
 */
export function draftTimes(text: string, o: FindTimesOptions): DraftTime[] {
  const said = readScheduling(text, { ...o, own: true });
  const options = [...said.proposes, ...(said.settled ? [said.settled] : []), ...(said.moves ? [said.moves.to] : [])];
  const own = { ...o, own: true };
  const sentences = sentencesOf(text, sameTimeAs(text, own));
  const found = findTimes(text, own, sentences);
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
    } else spans.set(t.startMs, { startMs: t.startMs, endMs: t.endMs ?? t.startMs + DEFAULT_MEETING_MS });
  }
  // a yes to a window ("Yes, Tuesday between 2 and 4") is that window, never a meeting at its start (Astra's review)
  for (const t of said.accepts?.times ?? []) {
    if (t.allDay || !t.sure || spans.has(t.startMs)) continue;
    const w = windowAt(t.startMs);
    spans.set(t.startMs, w ? { startMs: w.startMs, endMs: w.endMs!, window: true } : { startMs: t.startMs, endMs: t.startMs + DEFAULT_MEETING_MS });
  }
  // a few words and its times, "el jueves a las 10", "Tue 10am, Wed 11am": the times are what it says (plans 514, 517). Never
  // a window here, nor what it calls bad: "Friday between 2 and 5 is bad", "Tue 10am, Wed 11am are no good" (Astra's critique)
  const folded = fold(text);
  if (!spans.size && !said.declines && !said.cancels && text.trim().split(/\s+/).length <= SHORT && !notAMeeting(folded) && !BAD.test(folded)) {
    for (const t of found) if (t.sure && !t.allDay && !t.limit && !t.window) spans.set(t.startMs, { startMs: t.startMs, endMs: t.endMs ?? t.startMs + DEFAULT_MEETING_MS });
  }
  return [...spans.values()].filter((t) => t.startMs > o.sentAt).sort((a, b) => a.startMs - b.startMs);
}
