import { getLocale, t } from "@terno/i18n";
import type { AiSummary, PreparedReply, ThreadSummary } from "@terno/core";
import type { FeedRow } from "./feed";
import { sampleMailbox } from "./first-run-sample";
import { proSampleCast, SAMPLE_MODEL } from "./first-run-pro-sample";

/**
 * Plan 386: what the phone's two intro pages show, the desktop's casts drawn by the phone's real rows: page 1's three Inbox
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
}

/** one of the reel's Inbox rows: `rowId`, the What matters row (in `feed`) it's part of, or null for the noise */
export interface ReelRow {
  id: number;
  from: string;
  subject: string;
  unread: boolean;
  rowId: FeedRow["id"] | null;
}

// the reel's senders, by subject (mobile.onboarding.reel.N): names, the same in every language
const NOISE: Record<number, string> = {
  1: "Northwind Air", 2: "The Weekly Edit", 4: "Parcelly", 5: "Linkwise", 7: "Fieldnote", 8: "Orbit Bank", 10: "Cartwheel",
  11: "Planbook", 12: "Pixelpost", 13: "Brightside Gym", 15: "Morning Brief", 16: "Tidy", 17: "Harbor & Co.", 18: "Streamly",
  20: "Grove Market", 21: "Kiteboard", 22: "Townhall", 23: "Dev Digest", 24: "Seatfinder", 26: "Coinjar", 27: "Notewise",
  28: "Rideshare", 29: "Bookshelf", 31: "Quill", 32: "Pantry", 33: "Pulse", 34: "Tablemate", 35: "Securo", 36: "Nomad Stays",
  37: "Audiobox", 38: "Ledgerly", 39: "Postcard", 40: "Wanderly", 41: "Screenwise", 42: "Keyring", 43: "Shopfront",
};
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
    if (slot === undefined) return { id: n, from: NOISE[n]!, subject: t(`mobile.onboarding.reel.${n}` as "mobile.onboarding.reel.1"), unread: true, rowId: null };
    const row = feed[slot]!;
    const thread = row.entry!.thread;
    const subject = OWN.has(n) ? thread.subject : t(`mobile.onboarding.reel.${n}` as "mobile.onboarding.reel.1");
    return { id: n, from: thread.fromName, subject, unread: true, rowId: row.id };
  });
}

export function onboardingSample(now = Date.now()): OnboardingSample {
  const inbox = sampleMailbox(now).threads.slice(0, 3);
  const cast = proSampleCast(now);
  const byId = new Map(cast.feed.rows.map((r) => [r.id, r]));
  // a missed bill, today's dinner, a question waiting on you: the three tones of the feed
  const feed = [cast.items.lumio, cast.items.maya, cast.items.daniel].map((i) => byId.get(i.id)!);
  const dinner = cast.threads.dinner;
  const summary: AiSummary = { threadId: dinner.id, summary: t("firstRun.pro.sample.maya.summary"), items: [], provider: "anthropic", model: SAMPLE_MODEL, generatedAt: dinner.lastDate + 60_000 };
  const reply: PreparedReply = {
    rowId: "sample",
    threadId: dinner.id,
    sourceStamp: "",
    generationKey: "",
    answeringMessageId: -41,
    state: "ready",
    // a choice that's yours: the pills, never words written for you (plan 339)
    body: null,
    answers: [
      { kind: "yes", label: t("firstRun.pro.sample.maya.yes") },
      { kind: "no", label: t("firstRun.pro.sample.maya.no") },
    ],
    used: { levels: ["you", "person"], personFromOtherAccount: false, examples: 12, pastConversations: 9, mentions: 0, threadMessages: 1, history: "found", learning: false, inboundSnippetOnly: false, language: getLocale(), languageReason: "thread", provider: "anthropic", model: SAMPLE_MODEL, reused: false },
    checks: null,
    to: [cast.people.maya],
    cc: [],
    model: SAMPLE_MODEL,
    provider: "anthropic",
    promptVersion: null,
    generatedAt: dinner.lastDate + 60_000,
    revision: 1,
  };
  const reel = reelRows(feed);
  return { now, inbox, feed, card: { summary, reply }, reel };
}
