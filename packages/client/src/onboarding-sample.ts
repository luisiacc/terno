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
  return { now, inbox, feed, card: { summary, reply } };
}
