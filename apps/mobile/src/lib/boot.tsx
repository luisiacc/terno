import { liveBootstrap, type LiveBootstrap } from "@terno/client/boot";
import type { Bootstrap } from "@terno/core/rpc";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useClient } from "../client-context";
import { EngineFailed } from "../ui/engine-failed";
import { bootShown } from "./client-scope";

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
  // each is the client's it came from: another client's snapshot, failure or retry is never this one's (Astra's review 4;
  // step 2's, 13)
  const [held, setHeld] = useState<{ client: object; boot: Bootstrap } | null>(null);
  const [live, setLive] = useState<{ client: object; live: LiveBootstrap } | null>(null);
  const [failed, setFailed] = useState<object | null>(null);
  useEffect(() => {
    const next = liveBootstrap(client, (boot) => setHeld({ client, boot }), () => setFailed(client));
    setLive({ client, live: next });
    return () => next.stop();
  }, [client]);
  const { boot, mine, failing } = bootShown(held, live, failed, client);
  if (failing) {
    return (
      <EngineFailed
        onRetry={() => {
          setFailed(null);
          mine?.retry();
        }}
      />
    );
  }
  return (
    <ApplyContext.Provider value={mine ? mine.apply : () => {}}>
      <BootContext.Provider value={boot}>{children}</BootContext.Provider>
    </ApplyContext.Provider>
  );
}

export const useBoot = (): Bootstrap | null => useContext(BootContext);
export const useBootApply = (): LiveBootstrap["apply"] => useContext(ApplyContext);
