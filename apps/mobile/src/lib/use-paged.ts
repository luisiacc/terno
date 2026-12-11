import { pagedThreads, type PagedState, type PagedThreads, type PageSource } from "@terno/client/paged";
import { useEffect, useState } from "react";
import { useClient } from "../client-context";

const START: PagedState = { items: [], loading: true, done: false, error: null };

interface Held {
  key: string;
  state: PagedState;
  list: PagedThreads;
}

/**
 * A mailbox's or a search's rows for a screen (`pagedThreads`): `source` is compared by value, `null` asks nothing. The
 * handle (`more`, `refresh`, `hide`, `patch`) is the current source's. Another source's rows don't show while this one's
 * are asked, unless `keep` says they may (Search: the last words' results stay until the new ones come, so typing
 * doesn't flash the list), and then they can't be acted on (no handle).
 */
export function usePaged(source: PageSource | null, keep = false): PagedState & { list: PagedThreads | null } {
  const client = useClient();
  const key = source === null ? null : JSON.stringify(source);
  const [held, setHeld] = useState<Held | null>(null);
  useEffect(() => {
    if (key === null) return;
    const box: { list: PagedThreads | null } = { list: null };
    box.list = pagedThreads(client, JSON.parse(key) as PageSource, (state) => box.list && setHeld({ key, state, list: box.list }));
    return () => box.list?.stop();
  }, [client, key]);
  if (held && held.key === key) return { ...held.state, list: held.list };
  return keep && held && key !== null ? { ...held.state, loading: true, list: null } : { ...START, list: null };
}
