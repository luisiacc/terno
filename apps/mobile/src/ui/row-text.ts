import { faceOf, itemWho, type FeedRow } from "@terno/client/feed";
import { initials, listDate } from "@terno/client/format";
import { threadLabel } from "@terno/client/thread-label";
import { historySentence, historyWhen, todaySentence, todayWhen, type TodayTone } from "@terno/client/today-sentence";
import type { ThreadSummary } from "@terno/core";
import type { PreviewLines } from "@terno/core/rpc";
import { t } from "@terno/i18n";

/**
 * Plan 386: what a list row says, from its props alone. The live rows (with their swipes, menus and router) and the
 * onboarding's still previews draw the same words from here, so a preview is the real row and never a lookalike.
 */

export interface ThreadRowText {
  from: string;
  date: string;
  subject: string;
  /** the row's whole name for a screen reader (`threadLabel`) */
  label: string;
}

/** With `preview` 0 (the phone's setting, plan 423) the row shows no preview, so its name says none either */
export function threadRowText(thread: ThreadSummary, preview: PreviewLines = 2): ThreadRowText {
  const date = listDate(thread.lastDate);
  const from = thread.fromName || thread.fromEmail;
  // what the row shows is what it says: "No subject" for none, no preview for a blank one (Astra's plan 427 code review, 2)
  const subject = thread.subject.trim() === "" ? t("common.noSubject") : thread.subject;
  const snippet = preview === 0 || thread.snippet.trim() === "" ? "" : thread.snippet;
  return { from, date, subject, label: threadLabel({ ...thread, from, date, subject, snippet, starred: thread.starred, hasAttachments: thread.hasAttachments }) };
}

export interface FeedLineText {
  kind: "line";
  done: boolean;
  from: string;
  sentence: string;
  when: string;
  label: string;
}

export interface FeedOpenText {
  kind: "open";
  sentence: string;
  also: string | null;
  when: { text: string | null; tone: TodayTone };
  /** one of Coming up's, drawn quietly */
  later: boolean;
  face: { initials: string; seed: string };
  label: string;
}

/** A What matters row's words (plan 375 §4): a history line's, or an open item's; null for a row with no conversation */
export function feedRowText(row: FeedRow, now: number): FeedLineText | FeedOpenText | null {
  const thread = row.entry?.thread ?? row.line?.thread;
  if (!thread) return null;
  if (row.line) {
    const from = thread.fromName || thread.fromEmail;
    const sentence = historySentence(row.line);
    const when = historyWhen(row.line, now);
    return { kind: "line", done: row.line.outcome === "done", from, sentence, when, label: `${sentence}, ${from}, ${when}` };
  }
  const entry = row.entry!;
  const later = row.ahead === true;
  const sentence = todaySentence(entry);
  const when = todayWhen(entry, now, row.group, later);
  const face = faceOf(thread, row.task, entry);
  const also = row.task?.also ?? null;
  const label = [sentence, also, itemWho(thread, row.task, entry), when.text].filter(Boolean).join(", ");
  return { kind: "open", sentence, also, when, later, face: { initials: initials(face.name || face.email), seed: face.email || face.name }, label };
}
