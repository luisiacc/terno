import { faceOf, itemWho, type FeedRow } from "@terno/client/feed";
import { initials, listDate } from "@terno/client/format";
import { onboardingSample } from "@terno/client/onboarding-sample";
import { threadLabel } from "@terno/client/thread-label";
import { historySentence, historyWhen, todaySentence, todayWhen } from "@terno/client/today-sentence";
import type { TodayHistoryItem } from "@terno/core";
import { t } from "@terno/i18n";
import { describe, expect, it } from "vitest";
import { rowMatchOf } from "@terno/core";
import { feedRowText, threadRowText } from "./row-text";

/**
 * Plan 386: the rows' props-only views say what the live rows said. Each expectation is the live row's own formula from
 * before the split (thread-row.tsx and feed-row.tsx), so the onboarding's previews and the lists draw the same words.
 */
const s = onboardingSample();

describe("a conversation row's words", () => {
  it("are the live row's: sender, date, subject, and threadLabel's name", () => {
    for (const thread of s.inbox) {
      const from = thread.fromName || thread.fromEmail;
      const date = listDate(thread.lastDate);
      expect(threadRowText(thread)).toEqual({ from, date, subject: thread.subject, preview: thread.snippet.trim() ? { text: thread.snippet, lines: 2 } : null, label: threadLabel({ ...thread, from, date }) });
    }
  });

  it("names the address when there's no name, and says No subject", () => {
    const x = threadRowText({ ...s.inbox[2]!, fromName: "", subject: "" });
    expect(x.from).toBe(s.inbox[2]!.fromEmail);
    expect(x.subject).toBe(t("common.noSubject"));
    expect(x.label).toContain("3 messages");
  });

  it("says the No subject it shows, and no preview for a blank one (Astra's plan 427 code review, 2)", () => {
    for (const subject of ["", "   "]) {
      const x = threadRowText({ ...s.inbox[2]!, subject, snippet: "  " });
      expect(x.subject).toBe(t("common.noSubject"));
      expect(x.label).toBe(threadLabel({ ...s.inbox[2]!, from: x.from, date: x.date, subject: t("common.noSubject"), snippet: "" }));
    }
  });
});

describe("a search result's line (plan 428)", () => {
  const thread = { ...s.inbox[0]!, subject: "Lunch", snippet: "Hi all, a long note before the word we searched for, which is invoice, and more after it." };
  const search = (query: string, excerpt?: string) => ({ match: rowMatchOf(query)!, excerpt });

  it("is the sentence it matched in when there is one, from near its match, for the eye and VoiceOver alike", () => {
    const x = threadRowText(thread, 2, search("budget", "We went over the budget for the trip."));
    expect(x.preview).toEqual({ text: "We went over the budget for the trip.", lines: 2 });
    expect(x.label).toContain("We went over the budget");
    expect(x.label).not.toContain("Hi all");
  });

  it("is the preview from near its first match when the preview holds it", () => {
    const one = threadRowText(thread, 1, search("invoice"));
    expect(one.preview!.lines).toBe(1);
    expect(one.preview!.text.startsWith("…")).toBe(true);
    expect(one.preview!.text.indexOf("invoice")).toBeLessThanOrEqual(13);
    expect(one.label).toContain(one.preview!.text);
  });

  it("starts near what the sender and subject don't show, so the line adds it (plan 428, the excerpt's gap)", () => {
    const x = threadRowText(thread, 1, search("lunch invoice", "Lunch is on me, and a long while later in this sentence comes the invoice."));
    expect(x.preview!.text.startsWith("…")).toBe(true);
    expect(x.preview!.text.indexOf("invoice")).toBeLessThanOrEqual(13);
  });

  it("with previews off: one line only when it says why the row is here", () => {
    expect(threadRowText(thread, 0, search("invoice")).preview).toMatchObject({ lines: 1 });
    expect(threadRowText(thread, 0, search("budget", "The budget is attached.")).preview).toEqual({ text: "The budget is attached.", lines: 1 });
    // the subject says it: no line, as the setting asks
    expect(threadRowText(thread, 0, search("lunch")).preview).toBeNull();
    expect(threadRowText(thread, 0).preview).toBeNull();
  });
});

describe("a What matters row's words", () => {
  it("an open item's: the sentence, its when in its tone, the face, and the name the live row gave it", () => {
    for (const row of s.feed) {
      const entry = row.entry!;
      const when = todayWhen(entry, s.now, row.group, false);
      const face = faceOf(entry.thread, undefined, entry);
      const x = feedRowText(row, s.now);
      expect(x).toEqual({
        kind: "open",
        sentence: todaySentence(entry),
        also: null,
        when,
        later: false,
        // plan 445: whose face, and whether their website icon may show (not spam, not a person)
        face: { initials: initials(face.name || face.email), seed: face.email || face.name, email: face.email, icon: face.icon && !face.person },
        label: [todaySentence(entry), undefined, itemWho(entry.thread, undefined, entry), when.text].filter(Boolean).join(", "),
      });
    }
    expect(feedRowText(s.feed[0]!, s.now)).toMatchObject({ kind: "open", when: { tone: "missed" } });
  });

  it("a history line's: struck when done, named sentence, sender, when", () => {
    const thread = s.inbox[0]!;
    const line = { id: "dated:-9", item: { id: -9, revision: 1 }, thread, key: { at: s.now - 3_600_000, id: "dated:-9" }, outcome: "done", kind: "respond", text: "Answer Maya about dinner" } as unknown as TodayHistoryItem;
    const row: FeedRow = { id: line.id, threadId: thread.id, group: "history", line };
    const x = feedRowText(row, s.now);
    const sentence = historySentence(line);
    const when = historyWhen(line, s.now);
    expect(x).toEqual({ kind: "line", done: true, from: thread.fromName, sentence, when, label: `${sentence}, ${thread.fromName}, ${when}` });
  });

  it("nothing for a row without a conversation", () => {
    expect(feedRowText({ id: "digest", threadId: 0 } as FeedRow, s.now)).toBeNull();
  });
});
