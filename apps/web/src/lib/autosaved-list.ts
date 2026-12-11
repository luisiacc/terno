import { autosavedList as engine, type Item, type ListBackend, type SaveStatus } from "@terno/client/autosaved-list";
import { create } from "zustand";
import { registerUndo, snack } from "./snack";

/**
 * Plan 93 / 351: snippets' and signatures' autosaved list. Plan 382: the engine moved to @terno/client (the phone keeps
 * the same rules); here its three cells are zustand stores, so the composer, Settings and tests read them as before, and
 * what it says goes through the snack (an Undo registered for z).
 */
export type { Item, ListBackend, SaveStatus } from "@terno/client/autosaved-list";
export { newItemId, SAVE_DELAY_MS } from "@terno/client/autosaved-list";

export function autosavedList<T extends Item, F, R>(backend: ListBackend<T, F, R>) {
  const useList = create<{ list: T[] | null }>(() => ({ list: null }));
  const useSaveStatus = create<Record<string, SaveStatus>>(() => ({}));
  const useUnsaved = create<Record<string, F>>(() => ({}));
  const list = engine<T, F, R>(
    backend,
    {
      list: { get: () => useList.getState().list, set: (next) => useList.setState({ list: next }) },
      status: { get: () => useSaveStatus.getState(), set: (next) => useSaveStatus.setState(next, true) },
      unsaved: { get: () => useUnsaved.getState(), set: (next) => useUnsaved.setState(next, true) },
    },
    // read at use, not when the list is made: a module that imports a list loads without the snack (tests mock it)
    { error: (text) => snack.error(text), undo: (run) => registerUndo(run) },
  );
  return { ...list, useList, useSaveStatus, useUnsaved };
}
