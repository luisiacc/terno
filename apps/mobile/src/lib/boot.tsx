import { liveBootstrap, type LiveBootstrap } from "@terno/client/boot";
import type { Bootstrap } from "@terno/core/rpc";
import { getLocale } from "@terno/i18n";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useClient } from "../client-context";
import { EngineFailed } from "../ui/engine-failed";
import { bootShown } from "./client-scope";

/**
 * Plan 377 (Neon's review, 9): the app's accounts, categories, folders, counts, settings and signatures, asked once the
 * engine is open and kept current by its events (`liveBootstrap`), for every screen that reads them. Null until the first
 * answer; if it can't be had, Try Again in place of the screens. `useChangeSettings` saves a settings change, shown at
 * once (the store keeps it over what's confirmed until it's answered).
 */
const BootContext = createContext<Bootstrap | null>(null);
const ChangeContext = createContext<LiveBootstrap["changeSettings"]>(async () => false);
const TakeContext = createContext<LiveBootstrap["take"]>(() => {});
const SpacesContext = createContext<LiveBootstrap["takeSpaces"]>(() => {});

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
    // the engine writes in the phone's language while its setting follows the system (summaries, forwards: plan 383,
    // Neon's review 5); the phone's language is set once, at launch (i18n.ts)
    void client.call("app.locale", { locale: getLocale() }).catch(() => {});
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
    <ChangeContext.Provider value={mine ? mine.changeSettings : async () => false}>
      <TakeContext.Provider value={mine ? mine.take : () => {}}>
        <SpacesContext.Provider value={mine ? mine.takeSpaces : () => {}}>
          <BootContext.Provider value={boot}>{children}</BootContext.Provider>
        </SpacesContext.Provider>
      </TakeContext.Provider>
    </ChangeContext.Provider>
  );
}

export const useBoot = (): Bootstrap | null => useContext(BootContext);
/** saves a settings change, shown at once over what the backend confirmed; false when it wasn't saved */
export const useChangeSettings = (): LiveBootstrap["changeSettings"] => useContext(ChangeContext);
/** lays in an answer that carries what an event would (the plan a code brings) */
export const useTakeBoot = (): LiveBootstrap["take"] => useContext(TakeContext);
/** plan 382: lays in a `spaces.edit` answer's spaces at once (its event follows) */
export const useTakeSpaces = (): LiveBootstrap["takeSpaces"] => useContext(SpacesContext);
