import { excerptAsker, type ExcerptAsker } from "@terno/client/excerpts";
import type { RowMatch, ThreadSummary } from "@terno/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { useClient } from "../client-context";

const NONE: ReadonlyMap<number, string> = new Map();

/**
 * Plan 428: the sentences a search's results matched in, for its rows whose own words don't show why (`excerptAsker`, the
 * desktop's rules). One asker per question (`key`: the list's whole source, its accounts too) and connection; `want`
 * takes the rows on screen; `byThread` is this question's answers only (another's, or another connection's, never show).
 * `shown`: the words the row shows (what explains it).
 */
export function useExcerpts(key: string | null, query: string | null, match: RowMatch | null, shown: (row: ThreadSummary) => readonly string[]): { byThread: ReadonlyMap<number, string>; want: (rows: readonly ThreadSummary[]) => void } {
  const client = useClient();
  const asker = useRef<ExcerptAsker | null>(null);
  const [held, setHeld] = useState<{ match: RowMatch; client: object; byThread: ReadonlyMap<number, string> } | null>(null);
  useEffect(() => {
    if (key === null || query === null || match === null) return;
    const a = excerptAsker(client, query, match, (byThread) => setHeld({ match, client, byThread }), { shown });
    asker.current = a;
    return () => {
      a.stop();
      if (asker.current === a) asker.current = null;
    };
    // `shown` is the list's own, fixed
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [client, key, query, match]);
  const want = useCallback((rows: readonly ThreadSummary[]) => asker.current?.want(rows), []);
  return { byThread: held && held.match === match && held.client === client ? held.byThread : NONE, want };
}
