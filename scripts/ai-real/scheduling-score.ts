import { readFileSync } from "node:fs";
import { addressOnly, automatedLevel, DEFAULT_MEETING_MS, instantsAt, readConversation, regionClock, scheduledWords, settle, unclear, withEvents, type ConversationScheduling, type ScheduledEvent, type ScheduledMessage, type SchedulingReading, type Settled } from "@terno/core";

/** Plan 511: the test team's emails with what each should have shown, and how a reading of them is marked. No model here. */
export const ZONE = "America/Mexico_City";
const NINE = Date.parse("2026-10-22T15:00:00Z");

export interface LabelledCase {
  id: string;
  subject: string;
  messages: { from: string; email: string; text: string; at: number }[];
  /** `add 10-23 15:00-15:30, … | quiet`, `@10-23 15:00-15:30`: the event already there (see the README beside it) */
  want: string;
  list?: boolean;
  copied?: boolean;
}
export const casesOf = (file: string): LabelledCase[] => JSON.parse(readFileSync(file, "utf8")) as LabelledCase[];

const there = regionClock(ZONE)!;
const ms = (day: string, clock: string) => instantsAt(Date.parse(`2026-${day}T${clock}:00Z`), there)[0]!;
const SPAN = /(\d\d-\d\d) (\d\d:\d\d)(?:([-~])(\d\d:\d\d))?/g;
interface Span { startMs: number; endMs: number | null; window: boolean }
const spans = (s: string): Span[] =>
  [...s.matchAll(SPAN)].map((m) => {
    const startMs = ms(m[1]!, m[2]!);
    const end = m[4] ? ms(m[1]!, m[4]) : null;
    return { startMs, endMs: end === null ? null : end > startMs ? end : end + 86_400_000, window: m[3] === "~" };
  });

export function eventOf(c: LabelledCase): (ScheduledEvent & { own: boolean }) | null {
  const at = /@(.+?)(?:\||$)/.exec(c.want)?.[1];
  const span = at && spans(at)[0];
  if (!span) return null;
  const title = /\d\d:\d\d ([A-Z].*?)\s*$/.exec(at)?.[1];
  const from = c.messages.length > 1 ? c.messages[0]!.at : -1;
  return { id: 1, calendarId: 1, title: title ?? c.subject, startMs: span.startMs, endMs: span.endMs!, allDay: false, messageId: from, updatedMs: NINE + (c.messages.at(-1)!.at - 0.5) * 60_000, plain: true, own: from === -1 };
}
export const messagesOf = (c: LabelledCase): ScheduledMessage[] =>
  c.messages.map((m) => ({ id: m.at, from: m.email, mine: m.email === "me", others: 0, sentAt: NINE + m.at * 60_000, list: c.list, copied: c.copied, automated: m.email !== "me" && automatedLevel(addressOnly(m.email)) >= 1, text: m.text }));

/** What the rules say, and whether the app would ask the AI after them. The rules read each message's own words. */
export const rulesOf = (c: LabelledCase): { said: ConversationScheduling | null; unclear: boolean } => {
  const e = eventOf(c);
  // as the backend reads them (plan 520): their own words, what they forward, and both for `unclear`
  const words = messagesOf(c).map((m) => ({ m, read: scheduledWords(m.text, { sentAt: m.sentAt, zone: ZONE }) }));
  const read = readConversation(words.map(({ m, read: r }) => ({ ...m, text: r.words, ...(r.forwarded && { forwarded: r.forwarded }) })), { zone: ZONE, weekStartsOn: 0, events: e ? [e] : [] });
  return { said: read.said, unclear: unclear(words.map(({ m, read: r }) => ({ ...m, text: r.whole })), read, { zone: ZONE, events: e && !e.own ? [e] : [] }) };
};

/** A model's reading of it, as the app would take it. */
export function settled(c: LabelledCase, reading: SchedulingReading | null): Settled {
  const e = eventOf(c);
  const messages = messagesOf(c);
  const message = (id: number) => messages.find((m) => m.id === id)!;
  return settle(rulesOf(c).said, reading, { zone: ZONE, mine: (id) => message(id).mine, written: (id) => scheduledWords(message(id).text, { sentAt: message(id).sentAt, zone: ZONE }).words, sentAt: (id) => message(id).sentAt, events: e ? [e] : [] });
}

export type Mark = "right" | "asked" | "missed" | "wrong";
/** What the line would show, as the labels say it. */
export function shown(c: LabelledCase, said: ConversationScheduling | null, sure = true): string {
  const e = eventOf(c);
  const order = (id: number) => c.messages.findIndex((m) => m.at === id);
  const v = withEvents(said, e ? [e] : [], order);
  if (!v || (v.kind === "saved" && !v.unsure)) return "quiet";
  if (!sure || v.unsure) return `ask ${text(v.options)}`.trim();
  if (v.kind === "cancelled") return "cancel";
  const kept = v.kind === "moved" && v.event ? v.event.endMs - v.event.startMs : null;
  return `${v.kind === "moved" && v.event ? "move" : "add"} ${text(v.options.map((o) => (o.endMs === null && kept ? { ...o, endMs: o.startMs + kept } : o)))}`;
}
const text = (options: readonly Span[]) =>
  options.map((o) => {
    const at = (t: number) => new Date(there(t)).toISOString();
    return `${at(o.startMs).slice(5, 10)} ${at(o.startMs).slice(11, 16)}${o.endMs === null ? "" : `${o.window ? "~" : "-"}${at(o.endMs).slice(11, 16)}`}`;
  }).join(", ");

const same = (want: Span[], got: Span[]) =>
  want.length === got.length &&
  [...want].sort((a, b) => a.startMs - b.startMs).every((w, i) => {
    const g = [...got].sort((a, b) => a.startMs - b.startMs)[i]!;
    return w.startMs === g.startMs && (w.endMs === null || (g.endMs ?? g.startMs + DEFAULT_MEETING_MS) === w.endMs);
  });
export function mark(c: LabelledCase, got: string): Mark {
  const wants = c.want.split(" | ").map((w) => w.replace(/ ?@.*$/, ""));
  const [kind, ...rest] = got.split(" ");
  if (wants.some((w) => w.split(" ")[0] === kind && same(spans(w), spans(kind === "ask" ? "" : rest.join(" "))))) return "right";
  if (kind === "ask") return wants.includes("quiet") && wants.length === 1 ? "wrong" : "asked";
  if (kind === "quiet") return "missed";
  return "wrong";
}
