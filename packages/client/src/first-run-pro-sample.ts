import { dayKeyOf, REMIND_MORNING, type AiSummary, type MessageDetail, type PreparedReply, type ThreadSummary, type TodayCounts, type TodayItem, type TodayWhy } from "@terno/core";
import { getLocale, t } from "@terno/i18n";
import type { FeedRow } from "./feed";

/**
 * Plan 297: the cast Pro's examples are drawn on, as data (plan 386 moved it here from the desktop's setup, so the phone's
 * onboarding shows the same people): the first-run cast (first-run-sample.ts) and a few more, in the user's language
 * (firstRun.pro.sample.*), dated relative to now. Each is the shape the backend sends (a What matters item, a summary,
 * its messages), so the app's own wording makes every sentence and day the example shows. Ids are negative (0 is the
 * digest's): nothing in a store can match one, and the views read none anyway.
 */
export interface ProSampleCast {
  now: number;
  people: Record<"lumio" | "priya" | "tom" | "northwind" | "maya" | "sara" | "daniel" | "ana" | "jonas" | "leo" | "elif", Person>;
  threads: Record<"halden" | "lumioBill" | "trip" | "dinner" | "vat" | "roadmap" | "photos" | "offsite" | "sync" | "proofs", ThreadSummary>;
  items: Record<"lumio" | "priya" | "flight" | "maya" | "sara" | "daniel" | "ana", TodayItem>;
  feed: { counts: TodayCounts; rows: FeedRow[]; threads: Map<number, ThreadSummary> };
  /** the 24-message Halden renewal: its summary cites the decision and Tom's last message */
  summary: { thread: ThreadSummary; summary: AiSummary; messages: MessageDetail[]; last: MessageDetail };
}

export interface Person {
  name: string;
  email: string;
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
export const SAMPLE_YOU_EMAIL = "you@example.com";
/** in the language current when the sample is built (the Codex code review #14: not the one at import) */
export const sampleYou = (): Person => ({ name: t("firstRun.sample.to"), email: SAMPLE_YOU_EMAIL });
export const SAMPLE_MODEL = "claude-sonnet-5-5";

/** a past day's hour, never later than five minutes ago */
export const sampleAt = (now: number, daysAgo: number, hour: number): number => {
  const d = new Date(now - daysAgo * DAY);
  d.setHours(hour, 0, 0, 0);
  return Math.min(d.getTime(), now - 5 * MIN);
};
/** a day's moment, as the backend places an untimed one: noon for a dated item, the morning for a follow-up */
const onDay = (now: number, days: number, hour = 12): number => {
  const d = new Date(now + days * DAY);
  d.setHours(hour, 0, 0, 0);
  return d.getTime();
};
export const sampleNoon = (now: number, days: number): number => onDay(now, days);
export const sampleMorning = (now: number, days: number): number => onDay(now, days, REMIND_MORNING);

export function sampleThread(id: number, from: Person, subject: string, lastDate: number, extra: Partial<ThreadSummary> = {}): ThreadSummary {
  return { id, accountId: -1, subject, snippet: "", lastDate, fromName: from.name, fromEmail: from.email, messageCount: 1, unread: false, starred: false, hasAttachments: false, categoryIds: [], inInbox: true, ...extra };
}

export function sampleMessage(id: number, threadId: number, from: Person, subject: string, date: number, body: string, to: Person[] = [sampleYou()]): MessageDetail {
  return { id, threadId, accountId: -1, from, replyTo: [], to, cc: [], subject, date, snippet: body.slice(0, 120), bodyText: body, bodyHtml: null, bodyState: "full", isRead: true, isStarred: false, isSent: from.email === SAMPLE_YOU_EMAIL, hasAttachments: false, rfcMessageId: null, references: [], listId: null, attachments: [] };
}

/** A reply waiting for a sample email, as the backend sends one: written (`body`), or a choice that's yours (`answers`, plan 339). */
export function sampleReply(thread: ThreadSummary, answering: number, to: Person, said: Pick<PreparedReply, "body" | "answers">): PreparedReply {
  return {
    rowId: "sample",
    threadId: thread.id,
    sourceStamp: "",
    generationKey: "",
    answeringMessageId: answering,
    state: "ready",
    ...said,
    used: { levels: ["you", "person"], personFromOtherAccount: false, examples: 12, pastConversations: 9, mentions: 0, threadMessages: 1, history: "found", learning: false, inboundSnippetOnly: false, language: getLocale(), languageReason: "thread", provider: "anthropic", model: SAMPLE_MODEL, reused: false },
    checks: null,
    to: [to],
    cc: [],
    model: SAMPLE_MODEL,
    provider: "anthropic",
    promptVersion: null,
    generatedAt: thread.lastDate + MIN,
    revision: 1,
  };
}

/** A dated item of What matters (its id, what it is, its day), as the backend says it. */
const dated = (id: number, kind: NonNullable<TodayWhy["item"]>["kind"], text: string, came: number, due: number | null, missed = false): TodayWhy => ({
  kind: "dated",
  text,
  came,
  ...(due !== null ? { dueAt: due } : {}),
  ...(missed ? { missed } : {}),
  item: { id, revision: 1, kind, dueDay: dayKeyOf(due ?? came), timed: false, dated: due !== null },
});

/** Built once when a preview opens (no timer: its dates don't move while it shows). */
export function proSampleCast(now = Date.now()): ProSampleCast {
  const people = {
    lumio: { name: t("firstRun.pro.sample.lumio"), email: "billing@lumio.example" },
    priya: { name: t("firstRun.pro.sample.priya"), email: "priya.nair@halden.example" },
    tom: { name: t("firstRun.pro.sample.tom"), email: "tom.becker@halden.example" },
    northwind: { name: t("firstRun.sample.2.from"), email: "trips@northwind.example" },
    maya: { name: t("firstRun.sample.1.from"), email: "maya.chen@example.com" },
    sara: { name: t("firstRun.pro.sample.sara"), email: "sara@lindqvist.example" },
    daniel: { name: t("firstRun.sample.3.from"), email: "daniel@ortiz.example" },
    ana: { name: t("firstRun.sample.5.from"), email: "ana.souza@example.com" },
    jonas: { name: t("firstRun.pro.sample.jonas"), email: "jonas@lisbonoffsites.example" },
    leo: { name: t("firstRun.sample.7.from"), email: "leo.martin@example.com" },
    elif: { name: t("firstRun.pro.sample.elif"), email: "elif.kaya@example.com" },
  };
  const { lumio, priya, tom, northwind, maya, sara, daniel, ana, jonas, leo, elif } = people;

  // the conversations
  const threads = {
    halden: sampleThread(-1, tom, t("firstRun.pro.sample.halden.subject"), sampleAt(now, 1, 16), { messageCount: 24, person: true }),
    lumioBill: sampleThread(-2, lumio, t("firstRun.pro.sample.lumio.subject"), sampleAt(now, 6, 7)),
    trip: sampleThread(-3, northwind, t("firstRun.sample.2.subject"), sampleAt(now, 0, 7), { hasAttachments: true }),
    dinner: sampleThread(-4, maya, t("firstRun.sample.1.subject"), now - 12 * MIN, { unread: true, person: true }),
    vat: sampleThread(-5, sara, t("firstRun.pro.sample.sara.subject"), sampleAt(now, 5, 10), { person: true }),
    roadmap: sampleThread(-6, daniel, t("firstRun.sample.3.subject"), sampleAt(now, 2, 15), { messageCount: 3, person: true }),
    photos: sampleThread(-7, ana, t("firstRun.sample.5.subject"), sampleAt(now, 3, 19), { person: true, hasAttachments: true }),
    offsite: sampleThread(-8, jonas, t("firstRun.pro.sample.jonas.subject"), sampleAt(now, 3, 9) - HOUR, { messageCount: 4, person: true }),
    sync: sampleThread(-9, leo, t("firstRun.sample.7.subject"), sampleAt(now, 8, 11), { messageCount: 2, person: true }),
    proofs: sampleThread(-10, elif, t("firstRun.pro.sample.elif.subject"), sampleAt(now, 4, 14), { messageCount: 2, person: true }),
  };
  const { halden, lumioBill, trip, dinner, vat, roadmap, photos } = threads;

  // What matters' items, as the backend sends them
  const item = (id: string, th: ThreadSummary, why: TodayWhy, from?: Person): TodayItem => ({ id, thread: th, why, ...(from ? { from } : {}) });
  const priyaPromise: TodayWhy = { kind: "promise", text: t("firstRun.pro.sample.priya.promise"), dueAt: sampleMorning(now, 0), sentAt: sampleAt(now, 1, 17), personName: priya.name, personEmail: priya.email, promise: { id: -1, revision: 1, dated: true } };
  const items = {
    lumio: item("dated:-1", lumioBill, dated(-1, "pay", t("firstRun.pro.sample.lumio.pay"), lumioBill.lastDate, sampleNoon(now, -1), true), lumio),
    priya: item("promise:-1", halden, priyaPromise),
    flight: item("dated:-2", trip, dated(-2, "expire", t("firstRun.pro.sample.flight"), trip.lastDate, sampleNoon(now, 0)), northwind),
    maya: item("dated:-3", dinner, dated(-3, "respond", t("firstRun.pro.sample.maya.ask"), dinner.lastDate, sampleNoon(now, 0)), maya),
    sara: item("dated:-4", vat, dated(-4, "ask", t("firstRun.pro.sample.sara.ask"), vat.lastDate, null), sara),
    daniel: item("dated:-5", roadmap, dated(-5, "ask", t("firstRun.pro.sample.daniel.ask"), roadmap.lastDate, null), daniel),
    ana: item("dated:-6", photos, dated(-6, "ask", t("firstRun.pro.sample.ana.ask"), photos.lastDate, null), ana),
  };
  const feedRow = (i: TodayItem, group: FeedRow["group"]): FeedRow => ({ id: i.id, threadId: i.thread.id, group, entry: i });
  const rows = [feedRow(items.lumio, "missed"), feedRow(items.priya, "today"), feedRow(items.flight, "today"), feedRow(items.maya, "today"), feedRow(items.sara, "waiting"), feedRow(items.daniel, "waiting")];

  const decision = sampleMessage(-110, halden.id, priya, halden.subject, sampleAt(now, 6, 11), "");
  const last = sampleMessage(-124, halden.id, tom, halden.subject, halden.lastDate, t("firstRun.pro.sample.halden.last"));
  const summary: AiSummary = {
    threadId: halden.id,
    summary: t("firstRun.pro.sample.halden.summary"),
    items: [
      { kind: "action", text: t("firstRun.pro.sample.halden.todo"), messageId: last.id, due: dayKeyOf(sampleNoon(now, 1)) },
      { kind: "question", text: t("firstRun.pro.sample.halden.question"), messageId: last.id },
      { kind: "decision", text: t("firstRun.pro.sample.halden.decision"), messageId: decision.id },
    ],
    provider: "anthropic",
    model: SAMPLE_MODEL,
    generatedAt: halden.lastDate + 2 * MIN,
  };

  return {
    now,
    people,
    threads,
    items,
    feed: { counts: { missed: 1, today: 3, waiting: 2, overdue: 0 }, rows, threads: new Map([lumioBill, halden, trip, dinner, vat, roadmap].map((th) => [th.id, th])) },
    summary: { thread: halden, summary, messages: [decision, last], last },
  };
}
