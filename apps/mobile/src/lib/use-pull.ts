import type { RpcLike } from "@terno/client/rpc";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * A pull's check for new mail: true once every pass it started has ended well, false when one failed or the ask did
 * (plan 400, Astra's code review 2: `wait`, so the indicator isn't gone while the servers are still being asked)
 */
export const checkForMail = (rpc: RpcLike): Promise<boolean> =>
  rpc.call("sync.now", { reason: "user", wait: true }).then(
    (r) => !r.failed,
    () => false,
  );

/** A job whose callers, while it runs, all wait on the one run (a second pull is the same refresh). */
export function joined<T>(run: () => Promise<T>): () => Promise<T> {
  let running: Promise<T> | null = null;
  return () =>
    (running ??= run().finally(() => {
      running = null;
    }));
}

/** `joined` per scope: a pull in another scope (another search, another space) is a run of its own, never the last one's */
export function scopedJoin<T>(run: () => Promise<T>): (scope: string | null) => Promise<T> {
  let now: { scope: string | null; job: () => Promise<T> } | null = null;
  return (scope) => {
    if (!now || now.scope !== scope) now = { scope, job: joined(run) };
    return now.job();
  };
}

/**
 * Pull to refresh for a list (plan 400, Astra's review 12): `run` checks and asks again, true once its answer came, false
 * when it couldn't. The native indicator (`refreshing`) stays until then; a pull while one runs in the same scope joins
 * it, and so does `retry`, which shows no indicator (the Retry line's own). The indicator and a failure are their scope's:
 * another search or mailbox shows neither (Astra's code review, 5). The native control's own feel is the only feedback
 * (no haptic of ours). `run` and `scope` are read as committed, never written during a render.
 */
export function usePull(run: () => Promise<boolean>, scope: string | null): { refreshing: boolean; failed: boolean; onRefresh: () => void; retry: () => void } {
  const latest = useRef(run);
  const at = useRef(scope);
  useEffect(() => {
    latest.current = run;
    at.current = scope;
  });
  const [job] = useState(() => scopedJoin(() => latest.current().catch(() => false)));
  const [refreshingIn, setRefreshingIn] = useState<{ scope: string | null } | null>(null);
  const [failedIn, setFailedIn] = useState<{ scope: string | null } | null>(null);
  const go = useCallback(
    (shown: boolean) => {
      const asked = at.current;
      const mine = { scope: asked };
      if (shown) setRefreshingIn(mine);
      void job(asked).then((ok) => {
        if (shown) setRefreshingIn((now) => (now === mine ? null : now));
        setFailedIn((now) => (ok ? (now?.scope === asked ? null : now) : { scope: asked }));
      });
    },
    [job],
  );
  return { refreshing: refreshingIn?.scope === scope, failed: failedIn?.scope === scope, onRefresh: useCallback(() => go(true), [go]), retry: useCallback(() => go(false), [go]) };
}
