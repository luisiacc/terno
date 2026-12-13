import { excerptAsker, type ExcerptAsker } from "@terno/client/excerpts";
import type { RowMatch, ThreadSummary } from "@terno/core";
import { create } from "zustand";
import { client } from "~/rpc/connection";

/**
 * Plan 158: the sentence a result matched in, for the rows on screen whose own words don't show why they're there. The
 * asking rules are the phone's too (`excerptAsker`, plan 428); this holds one search's answers for the rows to read.
 */
export const useExcerpts = create<{ match: RowMatch | null; byThread: ReadonlyMap<number, string> }>(() => ({ match: null, byThread: new Map() }));

let asker: ExcerptAsker | null = null;

/** The rows on screen now, for this search (null: no search, and what was kept goes). */
export function wantExcerpts(query: string, match: RowMatch | null, rows: readonly ThreadSummary[]): void {
  if (useExcerpts.getState().match !== match) {
    asker?.stop();
    asker = match ? excerptAsker(client, query, match, (byThread) => useExcerpts.getState().match === match && useExcerpts.setState({ byThread })) : null;
    useExcerpts.setState({ match, byThread: new Map() });
  }
  asker?.want(rows);
}
