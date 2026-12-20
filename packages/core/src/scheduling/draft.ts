import { DEFAULT_MEETING_MS, readScheduling } from "./intent";
import type { FindTimesOptions } from "./find-times";

/**
 * Plan 511: the times a draft offers or says yes to, as the user writes it. Only those that read one way and lie ahead:
 * what it turns down, tells about or calls a deadline is no one's plan.
 */
export function draftTimes(text: string, o: FindTimesOptions): { startMs: number; endMs: number }[] {
  const said = readScheduling(text, { ...o, own: true });
  const options = [...said.proposes, ...(said.settled ? [said.settled] : []), ...(said.moves ? [said.moves.to] : [])].filter((t) => !t.window);
  const spans = new Map(options.map((t) => [t.startMs, t.endMs ?? t.startMs + DEFAULT_MEETING_MS]));
  for (const t of said.accepts?.times ?? []) if (!t.allDay && t.sure && !spans.has(t.startMs)) spans.set(t.startMs, t.startMs + DEFAULT_MEETING_MS);
  return [...spans].filter(([startMs]) => startMs > o.sentAt).sort(([a], [b]) => a - b).map(([startMs, endMs]) => ({ startMs, endMs }));
}
