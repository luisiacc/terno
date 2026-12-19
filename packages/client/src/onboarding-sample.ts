import { t } from "@terno/i18n";
import type { AiSummary, AskSourceRef, PreparedReply, ThreadSummary } from "@terno/core";
import type { FeedRow } from "./feed";
import { morningEmails, REEL_SENDERS } from "./first-run-sample";
import { proSampleCast, SAMPLE_MODEL, sampleReply, type Person } from "./first-run-pro-sample";

/**
 * Plan 386: what the phone's intro pages show, the desktop's casts drawn by the phone's real rows: page 1's three Inbox
 * rows (two unread, one read; the first-run cast), page 2's three What matters rows and Maya's card under them, its
 * summary short and a reply that turns on your choice (two answer pills, no written body: plan 339). Built once when the
 * pages open, dated relative to now.
 */
export interface OnboardingSample {
  now: number;
  inbox: ThreadSummary[];
  feed: FeedRow[];
  card: { summary: AiSummary; reply: PreparedReply };
  /** plan 398: page 2's reel, the Inbox rows that become `feed` (plan 463: forty-three, all unread) */
  reel: ReelRow[];
  ask: AskSample;
}

/** plan 497: page 3's two questions to Ask, one that finds (the flight's email, page 1's) and one that writes (to Jonas) */
export interface AskSample {
  find: { question: string; answer: string; source: AskSourceRef };
  /** `name`: the words in the question that name who it's to */
  write: { question: string; name: string; to: Person; subject: string; body: string };
}

/** one of the reel's Inbox rows: `rowId`, the What matters row (in `feed`) it's part of, or null for the noise */
export interface ReelRow {
  id: number;
  from: string;
  subject: string;
  unread: boolean;
  rowId: FeedRow["id"] | null;
}

// the seven that matter, by the What matters row they're part of (feed's order: Lumio's bill, Maya's dinner, Daniel's
// question); 3, 6 and 9 are its conversations themselves, with their own subjects
const MATTERS: Record<number, 0 | 1 | 2> = { 3: 0, 14: 0, 30: 0, 6: 1, 19: 1, 9: 2, 25: 2 };
const OWN = new Set([3, 6, 9]);
/**
 * The order the reel shows them in: thirty rows of a crowded morning rush past first, and the last thirteen, where the
 * stream settles, hold the seven that matter among six that don't, so all seven light up in view. Plan 463: forty-three,
 * all unread, so the page's "43 unread" is true of the picture.
 */
const REEL_ORDER = [
  41, 42, 43, 1, 2, 4, 5, 7, 8, 10, 11, 12, 13, 15, 16, 17, 18, 20, 21, 22, 23, 24, 26, 27, 28, 29, 31, 32, 33, 34,
  35, 3, 36, 6, 9, 37, 14, 38, 19, 25, 39, 30, 40,
];

function reelRows(feed: readonly FeedRow[]): ReelRow[] {
  return REEL_ORDER.map((n) => {
    const slot = MATTERS[n];
    if (slot === undefined) return { id: n, from: REEL_SENDERS[n]!, subject: t(`firstRun.reel.${n}` as "firstRun.reel.1"), unread: true, rowId: null };
    const row = feed[slot]!;
    const thread = row.entry!.thread;
    const subject = OWN.has(n) ? thread.subject : t(`firstRun.reel.${n}` as "firstRun.reel.1");
    return { id: n, from: thread.fromName, subject, unread: true, rowId: row.id };
  });
}

export function onboardingSample(now = Date.now()): OnboardingSample {
  const { maya, trip: flight, daniel } = morningEmails(now);
  // Daniel's was read on the phone (page 1's third row)
  const inbox = [maya, flight, { ...daniel, unread: false }];
  const cast = proSampleCast(now);
  const byId = new Map(cast.feed.rows.map((r) => [r.id, r]));
  // a missed bill, today's dinner, a question waiting on you: the three tones of the feed
  const feed = [cast.items.lumio, cast.items.maya, cast.items.daniel].map((i) => byId.get(i.id)!);
  const dinner = cast.threads.dinner;
  const summary: AiSummary = { threadId: dinner.id, summary: t("firstRun.pro.sample.maya.summary"), items: [], provider: "anthropic", model: SAMPLE_MODEL, generatedAt: dinner.lastDate + 60_000 };
  // a choice that's yours: the pills, never words written for you (plan 339)
  const reply = sampleReply(dinner, -41, cast.people.maya, {
    body: null,
    answers: [
      { kind: "yes", label: t("firstRun.pro.sample.maya.yes") },
      { kind: "no", label: t("firstRun.pro.sample.maya.no") },
    ],
  });
  const reel = reelRows(feed);
  // page 1's own row: the answer's source is the email already seen there, at the same time
  const trip = inbox[1]!;
  const { jonas } = cast.people;
  const name = jonas.name.split(" ")[0]!;
  const ask: AskSample = {
    find: {
      question: t("mobile.onboarding.ask.find.question"),
      answer: t("mobile.onboarding.ask.find.answer"),
      source: { messageId: -31, threadId: trip.id, accountId: trip.accountId, fromName: trip.fromName, fromEmail: trip.fromEmail, subject: trip.subject, date: trip.lastDate },
    },
    write: { question: t("mobile.onboarding.ask.write.question", { name }), name, to: jonas, subject: t("mobile.onboarding.ask.write.subject"), body: t("mobile.onboarding.ask.write.body", { name }) },
  };
  return { now, inbox, feed, card: { summary, reply }, reel, ask };
}
