import { faceOf, itemWho, type FeedRow } from "@terno/client/feed";
import { initials, listDate } from "@terno/client/format";
import { threadLabel } from "@terno/client/thread-label";
import { historySentence, historyWhen, todaySentence, todayWhen, type TodayTone } from "@terno/client/today-sentence";
import { bodyFocus, matchFocus, matchParts, type RowMatch, type ThreadSummary } from "@terno/core";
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
  /** the line under the subject and how many lines it may take; null: none */
  preview: { text: string; lines: number } | null;
  /** the row's whole name for a screen reader (`threadLabel`) */
  label: string;
}

/** A search's result (plan 428): its question's marks, and the sentence it matched in when its own words don't show it */
export interface RowSearch {
  match: RowMatch;
  excerpt?: string | undefined;
}

/** how far into its line a search's first match may stand (characters: kept short, so it shows at large text sizes too) */
const LEAD = { one: 12, two: 40, subject: 20 };

/**
 * With `preview` 0 (the phone's setting, plan 423) the row shows no preview, so its name says none either. In a search
 * (plan 428) the line is the sentence it matched in when there is one, else the preview, from near its first match; with
 * previews off, a result still has the one line that says why it's there (that sentence, or a preview holding a match).
 * The eye and VoiceOver get the same line (Codex review of plan 428, 8).
 */
export function threadRowText(thread: ThreadSummary, preview: PreviewLines = 2, search?: RowSearch | null, now?: number): ThreadRowText {
  const date = listDate(thread.lastDate, now);
  const from = thread.fromName || thread.fromEmail;
  // what the row shows is what it says: "No subject" for none, no preview for a blank one (Astra's plan 427 code review, 2)
  const subject = thread.subject.trim() === "" ? t("common.noSubject") : thread.subject;
  const line = previewLine(thread, preview, search ?? null, [from, thread.subject]);
  // a search's long subject (one line) from near its first match, so the match isn't past the ellipsis (Codex code
  // review of plan 428, 1); VoiceOver reads it whole
  const shownSubject = search && thread.subject.trim() !== "" ? matchFocus(subject, search.match.subject, LEAD.subject) : subject;
  return { from, date, subject: shownSubject, preview: line, label: threadLabel({ ...thread, from, date, subject, snippet: line?.text ?? "", starred: thread.starred, hasAttachments: thread.hasAttachments }) };
}

function previewLine(thread: ThreadSummary, preview: PreviewLines, search: RowSearch | null, shown: readonly string[]): ThreadRowText["preview"] {
  const snippet = thread.snippet.trim() === "" ? null : thread.snippet;
  if (!search) return preview > 0 && snippet ? { text: snippet, lines: preview } : null;
  const { match, excerpt } = search;
  const said = excerpt?.trim() ? excerpt : preview > 0 || (snippet && matchParts(snippet, match.body)) ? snippet : null;
  if (!said) return null;
  const lines = preview > 0 ? preview : 1;
  return { text: bodyFocus(said, match, shown, lines === 1 ? LEAD.one : LEAD.two), lines };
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
  /** plan 445: whose face, and whether their website icon may show (not in spam, not someone writing as a person) */
  face: { initials: string; seed: string; email: string; icon: boolean };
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
  return { kind: "open", sentence, also, when, later, face: { initials: initials(face.name || face.email), seed: face.email || face.name, email: face.email, icon: face.icon && !face.person }, label };
}
