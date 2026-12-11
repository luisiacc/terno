import type { RpcLike } from "@terno/client/rpc";
import type { RemovableBucket, StorageAge } from "@terno/core";
import { t } from "@terno/i18n";

/**
 * Plan 383 §4: Settings → Storage's removal, apart from its page, so leaving the page and coming back finds it as it
 * stands (its progress, then a fresh report), and its result is said wherever the person is. One at a time; another
 * mailbox waits for it (`putAwayForSwitch`), and its page shows only its own mailbox's (`client`). What's chosen (the
 * age, the views) stays for as long as the app runs, as the desktop's.
 */
export interface StorageJob {
  /** the mailbox the removal runs in; null before any */
  client: RpcLike | null;
  removing: boolean;
  percent: number;
  /** bumped when a removal ends: the page measures again */
  finished: number;
  age: StorageAge;
  picked: ReadonlySet<RemovableBucket>;
}

let state: StorageJob = { client: null, removing: false, percent: 0, finished: 0, age: 365, picked: new Set(["spam", "trash"]) };
const listeners = new Set<() => void>();
const set = (patch: Partial<StorageJob>) => {
  state = { ...state, ...patch };
  for (const l of listeners) l();
};

/** what a removal ended with, in words; `error` when it failed */
export interface Removed {
  text: string;
  error?: boolean;
}

export const storageJob = {
  get: (): StorageJob => state,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  setAge: (age: StorageAge) => set({ age }),
  toggle(bucket: RemovableBucket): void {
    const picked = new Set(state.picked);
    if (picked.has(bucket)) picked.delete(bucket);
    else picked.add(bucket);
    set({ picked });
  },
  /** whether `client`'s removal is running (another mailbox's is not this page's) */
  removingIn: (client: RpcLike): boolean => state.removing && state.client === client,
  /**
   * Removes the chosen views' conversations older than the age, following the backend's progress for this job alone,
   * and says the result in the desktop's words (`device`: "this iPhone"). Nothing starts while one runs.
   */
  async remove(client: RpcLike, buckets: RemovableBucket[], device: string, say: (r: Removed) => void): Promise<void> {
    if (state.removing || !buckets.length) return;
    const jobId = `storage-${Date.now()}`;
    set({ client, removing: true, percent: 0 });
    const off = client.on("bulkProgress", (p) => {
      if (p.jobId === jobId && p.total) set({ percent: Math.min(100, Math.floor((p.done / p.total) * 100)) });
    });
    try {
      const r = await client.call("storage.remove", { buckets, olderThanDays: state.age, jobId });
      // (the phone's SQLite gives space back as it goes: no "the next time Terno opens", Neon's review 7)
      say({ text: r.threads ? t("storage.done", { count: r.threads, device }) : t("storage.nothingRemoved") });
    } catch (e) {
      say({ text: e instanceof Error && e.message ? e.message : t("mobile.storage.failed"), error: true });
    } finally {
      off();
      set({ removing: false, percent: 0, finished: state.finished + 1 });
    }
  },
};
