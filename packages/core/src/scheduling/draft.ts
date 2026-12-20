import { fold } from "./fold";
import { DEFAULT_MEETING_MS, notAMeeting, readScheduling } from "./intent";
import { findTimes, type FindTimesOptions } from "./find-times";

const SHORT = 8;
/** the writer speaks for themselves, or says it suits */
const MINE = /\b(?:i|i'?m|we|we'?re|me|us|my|our|works?|suits?|yo|nosotros|nos|mi|puedo|podemos|estoy|estamos|va bien|funciona)\b/;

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
  const spans = new Map<number, DraftTime>();
  // a window is the writer's to offer ("I'm free", "works for me"), never one they pass on ("she is free 2 to 5"; Astra's critique)
  const theirs = MINE.test(fold(text));
  for (const t of options) {
    if (spans.has(t.startMs)) continue;
    if (t.window) {
      if (t.endMs !== null && theirs) spans.set(t.startMs, { startMs: t.startMs, endMs: t.endMs, window: true });
    } else spans.set(t.startMs, { startMs: t.startMs, endMs: t.endMs ?? t.startMs + DEFAULT_MEETING_MS });
  }
  // a yes to a window's start is that window, kept above, never a meeting at its start
  for (const t of said.accepts?.times ?? []) if (!t.allDay && t.sure && !spans.has(t.startMs)) spans.set(t.startMs, { startMs: t.startMs, endMs: t.startMs + DEFAULT_MEETING_MS });
  // a few words and its times, "el jueves a las 10", "Tue 10am, Wed 11am": the times are what it says (plans 514, 517). Never
  // a window here: "Friday between 2 and 5 is bad" says no in words the rules don't read as one (Astra's critique)
  if (!spans.size && !said.declines && !said.cancels && text.trim().split(/\s+/).length <= SHORT && !notAMeeting(fold(text))) {
    for (const t of findTimes(text, { ...o, own: true })) if (t.sure && !t.allDay && !t.limit && !t.window) spans.set(t.startMs, { startMs: t.startMs, endMs: t.endMs ?? t.startMs + DEFAULT_MEETING_MS });
  }
  return [...spans.values()].filter((t) => t.startMs > o.sentAt).sort((a, b) => a.startMs - b.startMs);
}
