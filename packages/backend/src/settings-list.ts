import { RpcError } from "@terno/core/rpc";
import type { Localized } from "@terno/i18n";
import type { MailStore } from "@terno/store";
import type { SyncedWrite } from "./settings";

type SettingsStore = Pick<MailStore, "settings">;

/** without a recorder: the store's own unit */
const plainWrite: SyncedWrite = { update: (store, key, fallback, fn) => store.settings.update(key, fallback, fn) };

/**
 * A named list kept as one array under a settings key (plan 93's snippets,
 * plan 351's signatures): both stores have it, no migration. Every write is
 * one read-modify-write, saves are optimistic (`base`, STALE, `force`), and a
 * budget keeps the value small to parse and write. The person's own writes
 * take plan 348's `SyncedWrite` (each item a record, in the same unit); what
 * another device set comes in through `writeSynced`.
 */
export interface ListItem {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

export interface ListSpec<T extends ListItem, F> {
  key: string;
  /** an item as stored (a zod schema); an invalid one is left out */
  schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } };
  max: number;
  bytesMax: number;
  /** what a refusal says */
  tooMany(): Localized;
  tooLarge(): Localized;
  changed(): Localized;
  /** the stored item from what the user edits */
  build(id: string, fields: F, createdAt: number, updatedAt: number): T;
}

export interface SaveItem {
  id: string;
  /** the updatedAt the edit started from; null creates (or restores a deleted one) */
  base: number | null;
  /** save over whatever is there (the editor's "Keep mine") */
  force?: boolean;
}

const bytesOf = (list: readonly unknown[]): number => new TextEncoder().encode(JSON.stringify(list)).length;
const byName = (a: ListItem, b: ListItem) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.createdAt - b.createdAt;

export function settingsList<T extends ListItem, F>(spec: ListSpec<T, F>) {
  /** What is stored, keeping only valid items (a damaged value lists what it can). */
  function readList(raw: unknown): T[] {
    if (!Array.isArray(raw)) return [];
    const out: T[] = [];
    for (const item of raw) {
      const r = spec.schema.safeParse(item);
      if (r.success) out.push(r.data);
    }
    return out;
  }

  function withinBudget(list: T[]): void {
    if (list.length > spec.max) throw new RpcError("BAD_REQUEST", spec.tooMany());
    if (bytesOf(list) > spec.bytesMax) throw new RpcError("BAD_REQUEST", spec.tooLarge());
  }

  return {
    readList,
    async list(store: SettingsStore): Promise<T[]> {
      return readList(await store.settings.get<unknown>(spec.key, [])).sort(byName);
    },

    /** Creates or updates one; `created` says which (a retried create is the same item saved again). */
    async save(store: SettingsStore, p: SaveItem & F, now: number, sync: SyncedWrite = plainWrite): Promise<{ item: T; created: boolean; list: T[] }> {
      return sync.update<unknown, { item: T; created: boolean; list: T[] }>(store, spec.key, [], (raw) => {
        const list = readList(raw);
        const at = list.findIndex((s) => s.id === p.id);
        const stored = at === -1 ? undefined : list[at];
        if (!p.force) {
          // created twice is the same item saved again (a retry); an update needs the version it was based on
          if (p.base === null && stored) throw new RpcError("STALE", spec.changed());
          if (p.base !== null && (!stored || stored.updatedAt !== p.base)) throw new RpcError("STALE", spec.changed());
        }
        // a strictly later version, so an editor's next base always tells its own save from another window's
        const updatedAt = Math.max(now, (stored?.updatedAt ?? 0) + 1);
        const next = spec.build(p.id, p, stored?.createdAt ?? now, updatedAt);
        // what it couldn't read back is never stored (plan 351, Gemini review: it would vanish from the list, unsaid)
        if (!spec.schema.safeParse(next).success) throw new RpcError("BAD_REQUEST", spec.tooLarge());
        const value = stored ? list.map((s, i) => (i === at ? next : s)) : [...list, next];
        withinBudget(value);
        return { value, result: { item: next, created: !stored, list: value } };
      });
    },

    /** Removes one; the item it removed, if it was there. */
    async remove(store: SettingsStore, id: string, sync: SyncedWrite = plainWrite): Promise<T | null> {
      return sync.update<unknown, T | null>(store, spec.key, [], (raw) => {
        const list = readList(raw);
        return { value: list.filter((s) => s.id !== id), result: list.find((s) => s.id === id) ?? null };
      });
    },

    /** An import's items: those whose id and name (any case) aren't here, while the budget allows. Returns how many went in. */
    async importItems(store: SettingsStore, items: readonly T[], sync: SyncedWrite = plainWrite): Promise<number> {
      return sync.update<unknown, number>(store, spec.key, [], (raw) => {
        const list = readList(raw);
        const ids = new Set(list.map((s) => s.id));
        const names = new Set(list.map((s) => s.name.toLocaleLowerCase()));
        let added = 0;
        let bytes = bytesOf(list);
        for (const s of items) {
          if (ids.has(s.id) || names.has(s.name.toLocaleLowerCase())) continue;
          // each item adds itself and a comma to the array's JSON
          const more = bytesOf([s]) - 1;
          if (list.length + 1 > spec.max) break;
          // one too large for what's left is skipped; a smaller one after it may still fit (plan 93, Codex code review 7)
          if (bytes + more > spec.bytesMax) continue;
          bytes += more;
          list.push(s);
          ids.add(s.id);
          names.add(s.name.toLocaleLowerCase());
          added++;
        }
        return { value: list, result: added };
      });
    },

    /**
     * Plan 348: items as another device has them (each by its id; null: deleted there), in remote mode: no version
     * check, and this Mac's own limits hold (a list past them refuses the addition, which stays in the mirror).
     */
    async writeSynced(store: SettingsStore, changes: readonly { id: string; item: T | null }[]): Promise<T[]> {
      return store.settings.update<unknown, T[]>(spec.key, [], (raw) => {
        let list = readList(raw);
        for (const c of changes) {
          const at = list.findIndex((s) => s.id === c.id);
          if (c.item === null) list = list.filter((s) => s.id !== c.id);
          else list = at >= 0 ? list.map((s, i) => (i === at ? c.item! : s)) : [...list, c.item];
        }
        withinBudget(list);
        return { value: list, result: list };
      });
    },
  };
}
