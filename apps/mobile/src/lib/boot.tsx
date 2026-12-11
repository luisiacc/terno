import { liveBootstrap } from "@terno/client/boot";
import type { Bootstrap } from "@terno/core/rpc";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useClient } from "../client-context";

/**
 * Plan 377 (Neon's review, 9): the app's accounts, categories, folders, counts, settings and signatures, asked once the
 * engine is open and kept current by its events (`liveBootstrap`), for every screen that reads them. Null until the first
 * answer.
 */
const BootContext = createContext<Bootstrap | null>(null);

export function BootProvider({ children }: { children: ReactNode }) {
  const client = useClient();
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  useEffect(() => {
    const live = liveBootstrap(client, setBoot);
    return () => live.stop();
  }, [client]);
  return <BootContext.Provider value={boot}>{children}</BootContext.Provider>;
}

export const useBoot = (): Bootstrap | null => useContext(BootContext);
