import { useState } from "react";
import { createStore, useStore, type StoreApi } from "zustand";

type Edit<T> = { value: T; error: string | null; pending?: boolean };
type Entries<T> = Record<string, Edit<T> | undefined>;
export interface FieldEdit<T> {
  store: StoreApi<Entries<T>>;
  key: string;
}

/** One tab's unsaved fields. Each input subscribes to its own entry, never to other accounts' typing. */
export function fieldEdits<T>() {
  const store = createStore<Entries<T>>(() => ({}));
  return (key: string) => ({ store, key });
}

/** A field owns its edit unless a page keeps it across navigation. Late saves only finish their own edit. */
export function useFieldEdit<T>(saved: T, onSave: (value: T) => Promise<void>, memory?: FieldEdit<T>) {
  const [local] = useState(() => memory ?? fieldEdits<T>()("local"));
  const { store, key } = memory ?? local;
  const edit = useStore(store, (s) => s[key]);
  const value = edit ? edit.value : saved;
  const set = (entry?: Edit<T>) => store.setState({ [key]: entry });
  const change = (next: T) => set({ value: next, error: null });
  const reset = () => set();
  const commit = async (next: T, error?: string | null) => {
    if (error) return set({ value: next, error });
    const current = store.getState()[key];
    if (current?.pending && current.value === next) return;
    if (next === saved) return reset();
    const pending = { value: next, error: null, pending: true };
    set(pending);
    try {
      await onSave(next);
      if (store.getState()[key] === pending) reset();
    } catch (e) {
      if (store.getState()[key] === pending) set({ value: next, error: e instanceof Error ? e.message : String(e) });
    }
  };
  return { value, error: edit?.error, change, reset, commit };
}
