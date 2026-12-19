import { proSampleCast, sampleAt as at, sampleMessage as message, sampleMorning as morning, sampleNoon as noon, SAMPLE_MODEL as MODEL, SAMPLE_YOU_EMAIL } from "@terno/client/first-run-pro-sample";
import { dayKeyOf, personSince, sortPeopleOpen, sortPersonItems, type AiSummary, type AskSourceRef, type FollowupRow, type MessageDetail, type PeopleList, type PersonItem, type PersonOpen, type PreparedReply, type ThreadSummary, type TodayCounts, type TodayItem } from "@terno/core";
import { getLocale, t } from "@terno/i18n";
import type { Shown } from "~/lib/replies";
import { peopleRows, type PeopleRow } from "~/state/people";
import type { FeedRow } from "~/state/today";

/**
 * Plan 297: the sample mailbox Pro's setup step draws its six examples on: the cast in `@terno/client/first-run-pro-sample`
 * (plan 386: the phone's onboarding shows it too) and what only the desktop's examples draw, in the user's language
 * (firstRun.pro.sample.*), dated relative to now. Each is the shape the backend sends (a What matters item, a person's
 * open items, a summary, a prepared reply, a follow-up, Ask's sources), so the app's own wording makes every sentence, day
 * and age the example shows. Ids are negative (0 is the digest's): nothing in a store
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
  ask: { question: string; answer: string; sources: AskSourceRef[] };
}

const MIN = 60_000;

function followup(row: Pick<FollowupRow, "id" | "threadId" | "messageId" | "kind" | "text" | "sentAt" | "dueAt" | "dated" | "state"> & Partial<FollowupRow>, person: { name: string; email: string }): FollowupRow {
  return { rfcMessageId: null, item: 0, quote: null, personName: person.name, personEmail: person.email, deferredUntil: null, inboxState: "none", closedReason: null, closedAt: null, notifiedAt: null, fromScan: false, revision: 1, model: MODEL, provider: "anthropic", createdAt: row.sentAt, ...row };
}

/** Built once when the step opens (no timer: its dates don't move while it shows). */
export function proSample(now = Date.now()): ProSample {
  const cast = proSampleCast(now);
  const { lumio, priya, maya, sara, daniel, ana, jonas, leo, elif } = cast.people;
  const { halden, dinner, offsite, sync, proofs } = cast.threads;
  const items = cast.items;
  const priyaPromise = items.priya.why;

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
    mine: [SAMPLE_YOU_EMAIL],
    feed: cast.feed,
    // (made-up people: no site is ever asked for an icon, plan 297)
    people: { rows: peopleRows(list, "", null, null, "longest").map((r) => (r.kind === "person" ? { ...r, site: false } : r)), open: list.open.length, everyone: list.everyone!.length },
    summary: cast.summary,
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
    ask: { question: t("firstRun.pro.sample.ask.question"), answer: t("firstRun.pro.sample.ask.answer"), sources },
  };
}
