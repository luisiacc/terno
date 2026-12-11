import { liveBootstrap, type LiveBootstrap } from "@terno/client/boot";
import type { Bootstrap } from "@terno/core/rpc";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useClient } from "../client-context";
import { EngineFailed } from "../ui/engine-failed";

/**
 * Plan 377 (Neon's review, 9): the app's accounts, categories, folders, counts, settings and signatures, asked once the
 * engine is open and kept current by its events (`liveBootstrap`), for every screen that reads them. Null until the first
 * answer; if it can't be had, Try Again in place of the screens. `useBootApply` lays a change the phone made (and the
 * backend answered) over it.
 */
const BootContext = createContext<Bootstrap | null>(null);
const ApplyContext = createContext<LiveBootstrap["apply"]>(() => {});

export function BootProvider({ children }: { children: ReactNode }) {
  const client = useClient();
  const [held, setHeld] = useState<{ client: object; boot: Bootstrap } | null>(null);
  const [live, setLive] = useState<LiveBootstrap | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const next = liveBootstrap(client, (boot) => setHeld({ client, boot }), () => setFailed(true));
    setLive(next);
    return () => next.stop();
  }, [client]);
  if (failed && !held) {
    return (
      <EngineFailed
        onRetry={() => {
          setFailed(false);
          live?.retry();
        }}
      />
    );
  }
  // another client's snapshot is never shown (Astra's review, 4)
  const boot = held && held.client === client ? held.boot : null;
  return (
    <ApplyContext.Provider value={live ? live.apply : () => {}}>
      <BootContext.Provider value={boot}>{children}</BootContext.Provider>
    </ApplyContext.Provider>
  );
}

export const useBoot = (): Bootstrap | null => useContext(BootContext);
export const useBootApply = (): LiveBootstrap["apply"] => useContext(ApplyContext);
