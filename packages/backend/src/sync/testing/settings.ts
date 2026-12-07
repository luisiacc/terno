import type { Account } from "@terno/core";
import type { MailStore } from "@terno/store";
import { updateSettings, writeSyncedFavorites, writeSyncedSettings, writeSyncedTheme } from "../../settings";
import { deleteSnippet, listSnippets, readList, saveSnippet, SNIPPETS_KEY, writeSyncedSnippets } from "../../snippets";
import type { RecordsEngine } from "../engine";
import { SyncRecorder } from "../kinds/recorder";
import { appEdits, settingsKinds } from "../kinds/settings";
import { snippetEdits, snippetKind } from "../kinds/snippets";

/**
 * Plan 348's general settings, custom themes, favourites and snippets on a test Mac's store, as the backend wires them
 * (the person's commands record through the engine `records` names; another device's apply through the same writes in
 * remote mode), without the backend's reactions, and their record kinds.
 */
export function settingsOn(store: MailStore, records: () => RecordsEngine | null) {
  const accounts = (): Promise<Account[]> => store.accounts.list();
  const mirrored = async (kind: string, key: string) => (await records()?.current(kind, key)) ?? null;
  const writes = new SyncRecorder(records, async (key, before, after) => {
    if (key === "app") return appEdits({ accounts, mirrored }, before, after);
    if (key === SNIPPETS_KEY) return snippetEdits(readList(before), readList(after));
    return [];
  });
  const kinds = [
    ...settingsKinds({
      store,
      accounts,
      mirrored,
      applySettings: (values) => writeSyncedSettings(store, values),
      applyTheme: (id, theme) => writeSyncedTheme(store, id, theme),
      applySpaces: (spaces) => writeSyncedSettings(store, { spaces }),
      applyFavorites: async (accountId, items) => void (await writeSyncedFavorites(store, accountId, items)),
    }),
    snippetKind({ snippets: () => listSnippets(store), applySnippets: (changes) => writeSyncedSnippets(store, changes) }),
  ];
  return {
    kinds,
    update: (patch: Parameters<typeof updateSettings>[1]) => updateSettings(store, patch, Date.now(), writes),
    saveSnippet: (p: Parameters<typeof saveSnippet>[1]) => saveSnippet(store, p, Date.now(), writes),
    deleteSnippet: (id: string) => deleteSnippet(store, id, writes),
  };
}
