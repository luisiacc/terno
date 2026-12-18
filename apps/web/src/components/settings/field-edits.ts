import { useState } from "react";
import { createStore, useStore, type StoreApi } from "zustand";

type Pending<T> = { value: T; done: Promise<void> };
type Edit<T> = { value: T; error: string | null; unparsed?: string; pending?: Pending<T> };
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
  const current = () => store.getState()[key];
  const change = (next: T) => {
    const pending = current()?.pending;
    set(next === saved && !pending ? undefined : { value: next, error: null, pending });
  };
  const reset = () => change(saved);
  const commit = async (next: T, error?: string | null, unparsed?: string) => {
    const previous = current()?.pending;
    if (error) return set({ value: next, error, unparsed, pending: previous });
    if (previous && previous.value === next) return;
    if (!previous && next === saved) return reset();

    // An edit back to the last stored value can still be a reversal of a save on the wire.
    const save = async () => {
      if (previous) await previous.done;
      await onSave(next);
    };
    const result = save();
    const pending = { value: next, done: result.catch(() => {}) };
    set({ value: next, error: null, pending });
    let failure: string | null = null;
    try {
      await result;
    } catch (e) {
      failure = e instanceof Error ? e.message : String(e);
    }
    const latest = current();
    if (latest?.pending !== pending) return;
    if (latest.value !== next || latest.error) set({ ...latest, pending: undefined });
    else set(failure ? { value: next, error: failure } : undefined);
  };
  return { value, editing: !!edit, error: edit?.error, unparsed: edit?.unparsed, change, reset, commit };
}
