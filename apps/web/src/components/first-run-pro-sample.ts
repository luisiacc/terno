import { dayKeyOf, REMIND_MORNING, personSince, sortPeopleOpen, sortPersonItems, type AiSummary, type AskSourceRef, type FollowupRow, type MessageDetail, type PeopleList, type PersonItem, type PersonOpen, type PreparedReply, type ThreadSummary, type TodayCounts, type TodayItem, type TodayWhy } from "@terno/core";
import { getLocale, t } from "@terno/i18n";
import type { Shown } from "~/lib/replies";
import { peopleRows, type PeopleRow } from "~/state/people";
import type { FeedRow } from "~/state/today";

/**
 * Plan 297: the sample mailbox Pro's setup step draws its six examples on: the setup's own cast (first-run-sample.ts) and a
 * few more, in the user's language (firstRun.pro.sample.*), dated relative to now. Each is the shape the backend sends
 * (a What matters item, a person's open items, a summary, a prepared reply, a follow-up, Ask's sources), so the app's own
 * wording makes every sentence, day and age the example shows. Ids are negative (0 is the digest's): nothing in a store
 * can match one, and the views read none anyway.
 */
export interface ProSample {
  now: number;
  /** your own address: whose messages are yours */
  mine: string[];
  feed: { counts: TodayCounts; rows: FeedRow[]; threads: Map<number, ThreadSummary> };
  people: { rows: PeopleRow[]; open: number; everyone: number };
  summary: { thread: ThreadSummary; summary: AiSummary; messages: MessageDetail[]; last: MessageDetail };
  reply: { thread: ThreadSummary; message: MessageDetail; shown: Shown };
  followups: { rows: { thread: ThreadSummary; owed: FollowupRow[] }[]; card: { row: FollowupRow; messages: MessageDetail[] } };
  ask: { question: string; answer: string; sources: AskSourceRef[]; model: string; at: number };
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const YOU_EMAIL = "you@example.com";
/** in the language current when the sample is built (the Codex code review #14: not the one at import) */
const you = () => ({ name: t("firstRun.sample.to"), email: YOU_EMAIL });
const MODEL = "claude-sonnet-5-5";

const at = (now: number, daysAgo: number, hour: number): number => {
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
const noon = (now: number, days: number): number => onDay(now, days);
const morning = (now: number, days: number): number => onDay(now, days, REMIND_MORNING);

function thread(id: number, from: { name: string; email: string }, subject: string, lastDate: number, extra: Partial<ThreadSummary> = {}): ThreadSummary {
  return { id, accountId: -1, subject, snippet: "", lastDate, fromName: from.name, fromEmail: from.email, messageCount: 1, unread: false, starred: false, hasAttachments: false, categoryIds: [], inInbox: true, ...extra };
}

function message(id: number, threadId: number, from: { name: string; email: string }, subject: string, date: number, body: string, to: { name: string; email: string }[] = [you()]): MessageDetail {
  return { id, threadId, accountId: -1, from, replyTo: [], to, cc: [], subject, date, snippet: body.slice(0, 120), bodyText: body, bodyHtml: null, bodyState: "full", isRead: true, isStarred: false, isSent: from.email === YOU_EMAIL, hasAttachments: false, rfcMessageId: null, references: [], listId: null, attachments: [] };
}

function followup(row: Pick<FollowupRow, "id" | "threadId" | "messageId" | "kind" | "text" | "sentAt" | "dueAt" | "dated" | "state"> & Partial<FollowupRow>, person: { name: string; email: string }): FollowupRow {
  return { rfcMessageId: null, item: 0, quote: null, personName: person.name, personEmail: person.email, deferredUntil: null, inboxState: "none", closedReason: null, closedAt: null, notifiedAt: null, fromScan: false, revision: 1, model: MODEL, provider: "anthropic", createdAt: row.sentAt, ...row };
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

/** Built once when the step opens (no timer: its dates don't move while it shows). */
export function proSample(now = Date.now()): ProSample {
  // the cast
  const lumio = { name: t("firstRun.pro.sample.lumio"), email: "billing@lumio.example" };
  const priya = { name: t("firstRun.pro.sample.priya"), email: "priya.nair@halden.example" };
  const tom = { name: t("firstRun.pro.sample.tom"), email: "tom.becker@halden.example" };
  const northwind = { name: t("firstRun.sample.2.from"), email: "trips@northwind.example" };
  const maya = { name: t("firstRun.sample.1.from"), email: "maya.chen@example.com" };
  const sara = { name: t("firstRun.pro.sample.sara"), email: "sara@lindqvist.example" };
  const daniel = { name: t("firstRun.sample.3.from"), email: "daniel@ortiz.example" };
  const ana = { name: t("firstRun.sample.5.from"), email: "ana.souza@example.com" };
  const jonas = { name: t("firstRun.pro.sample.jonas"), email: "jonas@lisbonoffsites.example" };
  const leo = { name: t("firstRun.sample.7.from"), email: "leo.martin@example.com" };
  const elif = { name: t("firstRun.pro.sample.elif"), email: "elif.kaya@example.com" };

  // the conversations
  const halden = thread(-1, tom, t("firstRun.pro.sample.halden.subject"), at(now, 1, 16), { messageCount: 24, person: true });
  const lumioBill = thread(-2, lumio, t("firstRun.pro.sample.lumio.subject"), at(now, 6, 7));
  const trip = thread(-3, northwind, t("firstRun.sample.2.subject"), at(now, 0, 7), { hasAttachments: true });
  const dinner = thread(-4, maya, t("firstRun.sample.1.subject"), now - 12 * MIN, { unread: true, person: true });
  const vat = thread(-5, sara, t("firstRun.pro.sample.sara.subject"), at(now, 5, 10), { person: true });
  const roadmap = thread(-6, daniel, t("firstRun.sample.3.subject"), at(now, 2, 15), { messageCount: 3, person: true });
  const photos = thread(-7, ana, t("firstRun.sample.5.subject"), at(now, 3, 19), { person: true, hasAttachments: true });
  const offsite = thread(-8, jonas, t("firstRun.pro.sample.jonas.subject"), at(now, 3, 9) - HOUR, { messageCount: 4, person: true });
  const sync = thread(-9, leo, t("firstRun.sample.7.subject"), at(now, 8, 11), { messageCount: 2, person: true });
  const proofs = thread(-10, elif, t("firstRun.pro.sample.elif.subject"), at(now, 4, 14), { messageCount: 2, person: true });

  // What matters' items, as the backend sends them
  const item = (id: string, th: ThreadSummary, why: TodayWhy, from?: { name: string; email: string }): TodayItem => ({ id, thread: th, why, ...(from ? { from } : {}) });
  const priyaPromise: TodayWhy = { kind: "promise", text: t("firstRun.pro.sample.priya.promise"), dueAt: morning(now, 0), sentAt: at(now, 1, 17), personName: priya.name, personEmail: priya.email, promise: { id: -1, revision: 1, dated: true } };
  const items = {
    lumio: item("dated:-1", lumioBill, dated(-1, "pay", t("firstRun.pro.sample.lumio.pay"), lumioBill.lastDate, noon(now, -1), true), lumio),
    priya: item("promise:-1", halden, priyaPromise),
    flight: item("dated:-2", trip, dated(-2, "expire", t("firstRun.pro.sample.flight"), trip.lastDate, noon(now, 0)), northwind),
    maya: item("dated:-3", dinner, dated(-3, "respond", t("firstRun.pro.sample.maya.ask"), dinner.lastDate, noon(now, 0)), maya),
    sara: item("dated:-4", vat, dated(-4, "ask", t("firstRun.pro.sample.sara.ask"), vat.lastDate, null), sara),
    daniel: item("dated:-5", roadmap, dated(-5, "ask", t("firstRun.pro.sample.daniel.ask"), roadmap.lastDate, null), daniel),
    ana: item("dated:-6", photos, dated(-6, "ask", t("firstRun.pro.sample.ana.ask"), photos.lastDate, null), ana),
  };
  const feedRow = (i: TodayItem, group: FeedRow["group"]): FeedRow => ({ id: i.id, threadId: i.thread.id, group, entry: i });
  const feedRows = [feedRow(items.lumio, "missed"), feedRow(items.priya, "today"), feedRow(items.flight, "today"), feedRow(items.maya, "today"), feedRow(items.sara, "waiting"), feedRow(items.daniel, "waiting")];

  // follow-ups: your promise to Priya (today's, not late), Jonas's to you (late), Leo's (no day), and Elif's silence
  const jonasPromise = followup({ id: -2, threadId: offsite.id, messageId: -81, kind: "theirs", text: t("firstRun.pro.sample.jonas.promise"), quote: t("firstRun.pro.sample.jonas.quote"), sentAt: offsite.lastDate, dueAt: noon(now, -2), dated: true, dueDay: dayKeyOf(noon(now, -2)), state: "due", firm: true, personKey: jonas.email }, jonas);
  const owed = {
    priya: followup({ id: -1, threadId: halden.id, messageId: -124, kind: "promise", text: priyaPromise.text!, quote: t("firstRun.pro.sample.priya.quote"), sentAt: priyaPromise.sentAt!, dueAt: priyaPromise.dueAt!, dated: true, state: "open" }, priya),
    jonas: jonasPromise,
    leo: followup({ id: -3, threadId: sync.id, messageId: -91, kind: "theirs", text: t("firstRun.pro.sample.leo.promise"), sentAt: sync.lastDate, dueAt: noon(now, 2), dated: false, dueDay: null, state: "open", firm: true, personKey: leo.email }, leo),
    elif: followup({ id: -4, threadId: proofs.id, messageId: -101, kind: "awaiting", text: t("firstRun.pro.sample.elif.waiting"), sentAt: at(now, 4, 9), dueAt: morning(now, 1), dated: false, state: "open" }, elif),
  };

  // People: who has something open, longest waiting first, then someone you write to
  const person = (p: { name: string; email: string }, open: PersonItem[]): PersonOpen => {
    const sorted = sortPersonItems(open, now);
    return { key: p.email, email: p.email, name: p.name, items: sorted, since: personSince(sorted, now) };
  };
  const today = (i: TodayItem): PersonItem => ({ kind: "today", item: i });
  const list: PeopleList = {
    open: sortPeopleOpen(
      [
        person(sara, [today(items.sara)]),
        person(jonas, [{ kind: "awaiting", row: jonasPromise, thread: offsite }]),
        person(ana, [today(items.ana)]),
        person(daniel, [today(items.daniel)]),
        person(priya, [today(items.priya)]),
        // (its row has a line of its own: the short ask)
        person(maya, [today({ ...items.maya, why: { ...items.maya.why, text: t("firstRun.pro.sample.maya.short") } })]),
      ],
      now,
    ),
    everyone: [{ key: leo.email, email: leo.email, name: leo.name, last: sync.lastDate, written: true }],
    everyoneVersion: 1,
    index: "ready",
  };

  // the 24-message Halden renewal: its summary cites the decision and Tom's last message
  const decision = message(-110, halden.id, priya, halden.subject, at(now, 6, 11), "");
  const last = message(-124, halden.id, tom, halden.subject, halden.lastDate, t("firstRun.pro.sample.halden.last"));
  const summary: AiSummary = {
    threadId: halden.id,
    summary: t("firstRun.pro.sample.halden.summary"),
    items: [
      { kind: "action", text: t("firstRun.pro.sample.halden.todo"), messageId: last.id, due: dayKeyOf(noon(now, 1)) },
      { kind: "question", text: t("firstRun.pro.sample.halden.question"), messageId: last.id },
      { kind: "decision", text: t("firstRun.pro.sample.halden.decision"), messageId: decision.id },
    ],
    provider: "anthropic",
    model: MODEL,
    generatedAt: halden.lastDate + 2 * MIN,
  };

  // Maya's dinner, and the reply waiting for it
  const ask = message(-41, dinner.id, maya, dinner.subject, dinner.lastDate, t("firstRun.sample.1.body"));
  const prepared: PreparedReply = {
    rowId: "sample",
    threadId: dinner.id,
    sourceStamp: "",
    generationKey: "",
    answeringMessageId: ask.id,
    state: "ready",
    body: t("firstRun.pro.sample.maya.reply"),
    // a written reply, not a choice offered as answers (plan 339)
    answers: [],
    used: { levels: ["you", "person"], personFromOtherAccount: false, examples: 12, pastConversations: 9, mentions: 0, threadMessages: 1, history: "found", learning: false, inboundSnippetOnly: false, language: getLocale(), languageReason: "thread", provider: "anthropic", model: MODEL, reused: false },
    checks: null,
    to: [maya],
    cc: [],
    model: MODEL,
    provider: "anthropic",
    promptVersion: null,
    generatedAt: dinner.lastDate + MIN,
    revision: 1,
  };

  // Ask: what Lumio's three statements of the last winter come to
  const winter = new Date(now).getMonth() >= 2 ? new Date(now).getFullYear() : new Date(now).getFullYear() - 1;
  const month = new Intl.DateTimeFormat(getLocale(), { month: "long" });
  const sources: AskSourceRef[] = [new Date(winter - 1, 11, 1), new Date(winter, 0, 1), new Date(winter, 1, 1)].map((m, i) => ({
    messageId: -201 - i,
    threadId: -201 - i,
    accountId: -1,
    fromName: lumio.name,
    fromEmail: lumio.email,
    subject: t("firstRun.pro.sample.ask.statement", { month: month.format(m) }),
    // each a month's statement, sent early in the next
    date: new Date(m.getFullYear(), m.getMonth() + 1, 4, 7).getTime(),
  }));

  return {
    now,
    mine: [YOU_EMAIL],
    feed: { counts: { missed: 1, today: 3, waiting: 2, overdue: 0 }, rows: feedRows, threads: new Map([lumioBill, halden, trip, dinner, vat, roadmap].map((th) => [th.id, th])) },
    people: { rows: peopleRows(list, "", null, null, "longest"), open: list.open.length, everyone: list.everyone!.length },
    summary: { thread: halden, summary, messages: [decision, last], last },
    reply: { thread: dinner, message: ask, shown: { threadId: dinner.id, phase: "ready", text: prepared.body!, row: prepared } },
    followups: {
      rows: [
        { thread: halden, owed: [owed.priya] },
        { thread: offsite, owed: [owed.jonas] },
        { thread: proofs, owed: [owed.elif] },
        { thread: sync, owed: [owed.leo] },
      ],
      card: { row: owed.jonas, messages: [message(-81, offsite.id, jonas, offsite.subject, offsite.lastDate, t("firstRun.pro.sample.jonas.quote"))] },
    },
    ask: { question: t("firstRun.pro.sample.ask.question"), answer: t("firstRun.pro.sample.ask.answer"), sources, model: MODEL, at: now - 2 * MIN },
  };
}
