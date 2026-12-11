import { useCallback, useRef, useState } from "react";

/** A job whose callers, while it runs, all wait on the one run (a second pull is the same refresh). */
export function joined<T>(run: () => Promise<T>): () => Promise<T> {
  let running: Promise<T> | null = null;
  return () =>
    (running ??= run().finally(() => {
      running = null;
    }));
}

/**
 * Pull to refresh for a list (plan 400, Astra's review 12): `run` checks and asks again, true once its answer came, false
 * when it couldn't. The native indicator (`refreshing`) stays until then; a pull while one runs joins it, and so does
 * `retry`, which shows no indicator (the Retry line's own). A failure is `scope`'s: another mailbox doesn't show it. The
 * native control's own feel is the only feedback (no haptic of ours).
 */
export function usePull(run: () => Promise<boolean>, scope: string | null): { refreshing: boolean; failed: boolean; onRefresh: () => void; retry: () => void } {
  const latest = useRef(run);
  latest.current = run;
  const [job] = useState(() => joined(() => latest.current().catch(() => false)));
  const [refreshing, setRefreshing] = useState(false);
  const [failedIn, setFailedIn] = useState<{ scope: string | null } | null>(null);
  const at = useRef(scope);
  at.current = scope;
  const go = useCallback(
    (shown: boolean) => {
      if (shown) setRefreshing(true);
      const asked = at.current;
      void job().then((ok) => {
        if (shown) setRefreshing(false);
        setFailedIn(ok ? null : { scope: asked });
      });
    },
    [job],
  );
  return { refreshing, failed: failedIn !== null && failedIn.scope === scope, onRefresh: useCallback(() => go(true), [go]), retry: useCallback(() => go(false), [go]) };
}
