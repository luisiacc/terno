import { fold } from "./fold";
import { DEFAULT_MEETING_MS, notAMeeting, readScheduling } from "./intent";
import { findTimes, type FindTimesOptions } from "./find-times";

const SHORT = 8;

/**
 * Plan 511: the times a draft offers or says yes to, as the user writes it. Only those that read one way and lie ahead:
 * what it turns down, tells about or calls a deadline is no one's plan.
 */
export function draftTimes(text: string, o: FindTimesOptions): { startMs: number; endMs: number }[] {
  const said = readScheduling(text, { ...o, own: true });
  const options = [...said.proposes, ...(said.settled ? [said.settled] : []), ...(said.moves ? [said.moves.to] : [])].filter((t) => !t.window);
  const spans = new Map(options.map((t) => [t.startMs, t.endMs ?? t.startMs + DEFAULT_MEETING_MS]));
  for (const t of said.accepts?.times ?? []) if (!t.allDay && t.sure && !spans.has(t.startMs)) spans.set(t.startMs, t.startMs + DEFAULT_MEETING_MS);
  // a few words and one time, "el jueves a las 10": the time is what it says (plan 514)
  if (!spans.size && !said.declines && !said.cancels && text.trim().split(/\s+/).length <= SHORT && !notAMeeting(fold(text))) {
    const [one, ...more] = findTimes(text, { ...o, own: true }).filter((t) => t.sure && !t.window && !t.allDay && !t.limit);
    if (one && !more.length) spans.set(one.startMs, one.endMs ?? one.startMs + DEFAULT_MEETING_MS);
  }
  return [...spans].filter(([startMs]) => startMs > o.sentAt).sort(([a], [b]) => a - b).map(([startMs, endMs]) => ({ startMs, endMs }));
}
