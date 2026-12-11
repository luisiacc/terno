import { activeSpace, spaceAccounts, spacePeopleFilter, switchableSpaces, windowAccountList } from "@terno/client/space-scope";
import type { Account, PeopleFilter, Space } from "@terno/core";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { phoneSpaceFile } from "../host/space-file";
import type { Which } from "../host/mailbox";
import { useBoot } from "./boot";

/**
 * Plan 382 §6: the phone's space, as the desktop's window has one (plan 326): a view over some accounts, chosen on
 * Mailboxes and remembered for each mailbox on this device. While one is active, every "all accounts" read names its
 * accounts (`reads`), People reads in them, and the screens show Terno as if only they were connected; Settings stays
 * every account's. Turned off, or with none of its accounts here, it's every account again, by the same rules
 * (`activeSpace`).
 */
export interface SpaceView {
  /** the active space; null: every account */
  space: Space | null;
  /** its accounts that are here (null: every account) */
  ids: readonly number[] | null;
  /** the accounts the screens show: the space's, or all */
  accounts: readonly Account[];
  /** the spaces a switch may go to (none while spaces are off) */
  offered: readonly Space[];
  /** an "all accounts" read's params: `{ accounts }` in a space, else nothing */
  reads: { accounts?: number[] };
  people: PeopleFilter;
  switchTo(id: string | null): void;
}

const NONE: SpaceView = { space: null, ids: null, accounts: [], offered: [], reads: {}, people: {}, switchTo: () => {} };
const SpaceContext = createContext<SpaceView>(NONE);

export function SpaceProvider({ which, children }: { which: Which; children: ReactNode }) {
  const boot = useBoot();
  const [spaceId, setSpaceId] = useState(() => phoneSpaceFile.read(which));
  const value = useMemo<SpaceView>(() => {
    const input = { settings: boot?.settings ?? null, spaces: boot?.settings.spaces ?? [], spaceId, accounts: boot?.accounts ?? [] };
    const ids = spaceAccounts(input);
    return {
      space: activeSpace(input),
      ids,
      accounts: windowAccountList(input),
      offered: switchableSpaces(input),
      reads: ids ? { accounts: [...ids] } : {},
      people: spacePeopleFilter(input),
      switchTo(id) {
        setSpaceId(id);
        void phoneSpaceFile.write(which, id);
      },
    };
  }, [boot?.settings, boot?.accounts, spaceId, which]);
  return <SpaceContext.Provider value={value}>{children}</SpaceContext.Provider>;
}

export const useSpace = (): SpaceView => useContext(SpaceContext);
