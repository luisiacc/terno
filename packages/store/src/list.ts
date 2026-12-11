import type { ThreadSummary } from "@terno/core";
import type { Page, ScopeParams } from "./types";

/**
 * Plan 391: Sent is ordered by the last message you sent in each conversation (its `sent_date`, or its last date while
 * that's unknown), not by the newest of any kind; its rows' `lastDate` is that date, so the cursor, a space's merge and
 * the kept rows hold unchanged. A folder keeps its own order; a tab is never Sent.
 */
export const sentOrdered = (p: Pick<ScopeParams, "view" | "folder" | "tab">): boolean => p.view === "sent" && p.folder === undefined && p.tab === undefined;

const before = (a: ThreadSummary, b: { lastDate: number; id: number }) => a.lastDate > b.lastDate || (a.lastDate === b.lastDate && a.id > b.id);

/**
 * The unread filter's kept threads (`keepIds`: the open one, the checked
 * ones), read now, join the page they belong to: still in the view (read or
 * not; the store checked, the cursor included) and placed before the page's
 * last row, where the next page starts. Others wait for their own page; ones
 * already there change nothing.
 */
export function keepInPage(page: Page, kept: readonly ThreadSummary[]): Page {
  const have = new Set(page.items.map((t) => t.id));
  const next = page.nextCursor;
  const joining = kept.filter((k) => !have.has(k.id) && (!next || before(k, next)));
  if (joining.length === 0) return page;
  const items = [...page.items, ...joining].sort((a, b) => b.lastDate - a.lastDate || b.id - a.id);
  return { items, nextCursor: page.nextCursor };
}

/**
 * Plan 326: a page of a space (two or more accounts) from each account's own page: every account's newest `limit + 1`
 * after the cursor hold the space's newest `limit + 1`, so a k-way merge of them is exact, and the next page starts after
 * the last row it kept. `page` reads one account's page (its per-account path, index and all), without kept rows.
 */
export function mergeAccountPages(pages: readonly Page[], limit: number): Page {
  const rows: ThreadSummary[] = [];
  const at = pages.map(() => 0);
  let more = pages.some((p) => p.nextCursor !== null);
  while (rows.length <= limit) {
    let best = -1;
    for (let i = 0; i < pages.length; i++) {
      const row = pages[i]!.items[at[i]!];
      if (row && (best < 0 || before(row, pages[best]!.items[at[best]!]!))) best = i;
    }
    if (best < 0) break;
    rows.push(pages[best]!.items[at[best]!++]!);
  }
  if (rows.length > limit) more = true;
  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  return { items, nextCursor: more && last ? { lastDate: last.lastDate, id: last.id } : null };
}

/** Plan 326: a space's thread ids above `after`, ascending, from each account's own ascending page: merged and cut. */
export function mergeAccountIds(pages: readonly (readonly number[])[], limit: number): number[] {
  return [...new Set(pages.flat())].sort((a, b) => a - b).slice(0, limit);
}
