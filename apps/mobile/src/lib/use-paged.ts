import { pagedThreads, type PagedState, type PagedThreads, type PageSource } from "@terno/client/paged";
import { useEffect, useState } from "react";
import { useClient } from "../client-context";

const START: PagedState = { items: [], loading: true, done: false, error: null };

interface Held {
  /** the subscription that pushed it: a later one for the same question is another (Astra's review, 4) */
  list: PagedThreads;
  key: string;
  state: PagedState;
  /** its subscription ended: its rows may still be shown (`keep`), never acted on */
  ended: boolean;
}

/**
 * A mailbox's or a search's rows for a screen (`pagedThreads`): `source` is compared by value, `null` asks nothing. The
 * handle (`more`, `refresh`, `hide`, `patch`) is the live subscription's, never one that ended (the question asked
 * again, the client changed). Another source's rows don't show while this one's are asked, unless `keep` says they may
 * (Search: the last words' results stay until the new ones come, so typing doesn't flash the list); they then come with
 * `stale`, and no handle, so a screen shows them without letting them be opened or acted on.
 */
export function usePaged(source: PageSource | null, keep = false): PagedState & { list: PagedThreads | null; stale: boolean } {
  const client = useClient();
  const key = source === null ? null : JSON.stringify(source);
  const [held, setHeld] = useState<Held | null>(null);
  useEffect(() => {
    if (key === null) return;
    const box: { list: PagedThreads | null } = { list: null };
    box.list = pagedThreads(client, JSON.parse(key) as PageSource, (state) => box.list && setHeld({ list: box.list, key, state, ended: false }));
    return () => {
      box.list?.stop();
      setHeld((h) => (h && h.list === box.list ? { ...h, ended: true } : h));
    };
  }, [client, key]);
  if (held && !held.ended && held.key === key) return { ...held.state, list: held.list, stale: false };
  return keep && held && key !== null ? { ...held.state, loading: true, list: null, stale: true } : { ...START, list: null, stale: false };
}
