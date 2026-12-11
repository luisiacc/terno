import { allAccountsFilter } from "@terno/client/people";
import { peopleListStore, type PeopleListState, type PeopleListStore } from "@terno/client/people-list";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useClient } from "../client-context";
import { useBoot } from "./boot";

/**
 * People's list for the screen (plan 377 §5): the shared store (`peopleListStore`), one for the phone's connection, read
 * only while the screen is focused, in the accounts of the all-accounts Inbox (plan 356), read again when they change.
 */
export function usePeopleList(): { state: PeopleListState; store: PeopleListStore } {
  const client = useClient();
  const accounts = useBoot()?.accounts ?? null;
  const scope = useRef(accounts ?? []);
  // another connection gets its own store (never another's rows)
  const [mine, setMine] = useState(() => ({ client, store: peopleListStore(client, () => allAccountsFilter(scope.current)) }));
  useEffect(() => {
    if (mine.client === client) return;
    setMine({ client, store: peopleListStore(client, () => allAccountsFilter(scope.current)) });
  }, [client, mine.client]);
  useEffect(() => () => mine.store.stop(), [mine]);
  const key = JSON.stringify(allAccountsFilter(accounts ?? []));
  const first = useRef(true);
  useEffect(() => {
    scope.current = accounts ?? [];
    if (first.current) {
      first.current = false;
      return;
    }
    mine.store.refresh();
    // the scope's key, not the accounts' every change (a sync state)
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [key, mine]);
  useFocusEffect(
    useCallback(() => {
      mine.store.show(true);
      return () => mine.store.show(false);
    }, [mine]),
  );
  const state = useSyncExternalStore(mine.store.subscribe, mine.store.get);
  return { state, store: mine.store };
}

/** The scope a person's page reads in: the list's (a question compared by value: `useRpc`) */
export const usePeopleScope = () => allAccountsFilter(useBoot()?.accounts ?? []);
