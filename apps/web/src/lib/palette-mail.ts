import { matchParts, rowExplains, type RowMatch, type ThreadSummary } from "@terno/core";

/**
 * Plan 331: why a conversation the palette found is there. Its sender and subject are marked where they match; when
 * neither says why, the words of its body that do follow the subject (the excerpt the backend found, or the snippet).
 */

/** The sender the row shows (and so the words it can explain itself with). */
export const shownSender = (row: ThreadSummary): string => row.fromName || row.fromEmail;

/** The body words a row shows after its subject; null when its sender or subject explains it, or nothing in reach does. */
export function bodyLine(match: RowMatch | null, row: ThreadSummary, excerpt: string | undefined): string | null {
  if (!match?.body.length || rowExplains(match, [shownSender(row), row.subject])) return null;
  if (excerpt) return excerpt;
  return row.snippet && matchParts(row.snippet, match.body) ? row.snippet : null;
}

/** The rows whose own words (the snippet too) don't explain them: their excerpt is asked for, once per answer. */
export function excerptsWanted(match: RowMatch | null, rows: readonly ThreadSummary[]): number[] {
  if (!match?.body.length) return [];
  return rows.filter((r) => !rowExplains(match, [shownSender(r), r.subject, r.snippet])).map((r) => r.id);
}

/** The most conversations one excerpt ask takes (threads.excerpts). */
export const EXCERPT_ASK = 10;

export type Excerpt = { threadId: number; text: string };

/**
 * The wanted rows' excerpts, EXCERPT_ASK at a time from the top, one ask at a time (the backend's lane is latest-wins);
 * each answer handed on as it comes. A failed ask loses only its own rows; a stale answer (`alive` false) ends it.
 */
export async function askExcerpts(wanted: readonly number[], ask: (threadIds: number[]) => Promise<readonly Excerpt[]>, alive: () => boolean, got: (excerpts: readonly Excerpt[]) => void): Promise<void> {
  for (let at = 0; at < wanted.length && alive(); at += EXCERPT_ASK) {
    const excerpts = await ask(wanted.slice(at, at + EXCERPT_ASK)).catch(() => null);
    if (!alive()) return;
    if (excerpts?.length) got(excerpts);
  }
}
