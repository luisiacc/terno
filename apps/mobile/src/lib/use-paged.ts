import { pagedThreads, type PagedState, type PagedThreads, type PageSource } from "@terno/client/paged";
import { accountScope, pagedShown, type Held } from "./client-scope";
import { useEffect, useRef, useState } from "react";
import { useClient } from "../client-context";
import { useShown } from "./use-shown";

/**
 * A mailbox's or a search's rows for a screen (`pagedThreads`): `source` is compared by value, `null` asks nothing. The
 * handle (`more`, `refresh`, `hide`, `patch`) is the live subscription's, never one that ended (the question asked
 * again, the client changed). Another source's rows don't show while this one's are asked, unless `keep` says they may
 * (Search: the last words' results stay until the new ones come, so typing doesn't flash the list); they then come with
 * `stale`, and no handle, so a screen shows them without letting them be opened or acted on.
 * Plan 425: out of sight (`active` false: a pill not chosen; or its screen not in front) it notes changes and asks once
 * when it's back. One made out of sight is made paused: its first page comes, and nothing more (Codex code review, 5).
 */
export function usePaged(source: PageSource | null, keep = false, active = true): PagedState & { list: PagedThreads | null; stale: boolean; of: string | null } {
  const client = useClient();
  const shown = useShown() && active;
  const key = source === null ? null : JSON.stringify(source);
  const [held, setHeld] = useState<Held | null>(null);
  const showing = useRef(shown);
  useEffect(() => {
    if (key === null) return;
    const box: { list: PagedThreads | null } = { list: null };
    const asked = JSON.parse(key) as PageSource;
    const scope = accountScope(asked);
    box.list = pagedThreads(client, asked, (state) => box.list && setHeld({ list: box.list, client, key, scope, state, ended: false }), undefined, { paused: !showing.current });
    return () => {
      box.list?.stop();
      setHeld((h) => (h && h.list === box.list ? { ...h, ended: true } : h));
    };
  }, [client, key]);
  const list = held && held.key === key && held.client === client && !held.ended ? held.list : null;
  useEffect(() => {
    showing.current = shown;
    if (!list) return;
    if (shown) list.resume();
    else list.pause();
  }, [list, shown]);
  return pagedShown(held, client, key, keep, accountScope(source));
}
