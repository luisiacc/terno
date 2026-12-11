import type { Account } from "@terno/core";
import type { ParamsOf } from "@terno/core/rpc";

/** what an account's page changes (`accounts.update` without its id) */
export type AccountEdit = Omit<ParamsOf<"accounts.update">, "id">;
type Field = keyof AccountEdit;

/**
 * Plan 383 §3 (Neon's review, 6): an account's settings as its page shows them, each change at once. Per field, the
 * newest edit is shown until the backend has it; then the account as reported shows again, so a later change from
 * elsewhere (another device's sync, an Undo) is never hidden behind it. An older edit that fails never undoes a newer
 * one; the newest that fails puts back what the backend has.
 */
export function accountEdits(save: (id: number, patch: AccountEdit) => Promise<unknown>) {
  let gen = 0;
  /** `${account}:${field}` → the newest edit on its way */
  const pending = new Map<string, { gen: number; value: unknown }>();
  const listeners = new Set<() => void>();
  let version = 0;
  const changed = () => {
    version++;
    for (const l of listeners) l();
  };
  const settle = (id: number, fields: Field[], mine: number) => {
    let any = false;
    for (const f of fields) {
      const key = `${id}:${f}`;
      if (pending.get(key)?.gen === mine) {
        pending.delete(key);
        any = true;
      }
    }
    if (any) changed();
  };
  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** changes whenever what's shown may have: for useSyncExternalStore */
    version: () => version,
    /** the account with its edits on their way laid over it */
    shown(account: Account): Account {
      let out = account;
      for (const [key, edit] of pending) {
        const [id, field] = key.split(":") as [string, Field];
        if (Number(id) === account.id) out = { ...out, [field]: edit.value };
      }
      return out;
    },
    /** saves `patch`, shown at once; the error when it couldn't be saved (and what's shown is the backend's again) */
    async edit(id: number, patch: AccountEdit): Promise<Error | null> {
      const mine = ++gen;
      const fields = Object.keys(patch) as Field[];
      for (const f of fields) pending.set(`${id}:${f}`, { gen: mine, value: patch[f] });
      changed();
      try {
        await save(id, patch);
        return null;
      } catch (error) {
        return error instanceof Error ? error : new Error(String(error));
      } finally {
        settle(id, fields, mine);
      }
    },
  };
}

export type AccountEdits = ReturnType<typeof accountEdits>;
