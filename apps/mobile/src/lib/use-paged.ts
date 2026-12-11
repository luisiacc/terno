import { pagedThreads, type PagedState, type PagedThreads, type PageSource } from "@terno/client/paged";
import { accountScope, pagedShown, type Held } from "./client-scope";
import { useEffect, useState } from "react";
import { useClient } from "../client-context";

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
    const asked = JSON.parse(key) as PageSource;
    const scope = accountScope(asked);
    box.list = pagedThreads(client, asked, (state) => box.list && setHeld({ list: box.list, client, key, scope, state, ended: false }));
    return () => {
      box.list?.stop();
      setHeld((h) => (h && h.list === box.list ? { ...h, ended: true } : h));
    };
  }, [client, key]);
  return pagedShown(held, client, key, keep, accountScope(source));
}
