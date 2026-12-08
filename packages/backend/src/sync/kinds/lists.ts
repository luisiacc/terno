import type { KindAdapter, SettleContext } from "../kinds";
import { retain, timeOf } from "./bounded";
import type { RecordEdit } from "./recorder";
import { collect, InvalidRecord, parseJson, SETTINGS_FAMILY } from "./settings";

/**
 * Plan 348 §1, §5: a list kept by settings-list (snippets, plan 351's signatures), each item one record by its id, a
 * deletion a tombstone. The list keeps the same items on every device (the code review's A5): the newest by when each was
 * saved, within the list's count and byte limits (`retain`). A first join is a union by that rule: this Mac's own others
 * go up where they make it, and the ones that don't aren't added (the note says how many).
 */

export interface ListItem {
  id: string;
  updatedAt: number;
}

export interface ListKindSpec<T extends ListItem> {
  kind: string;
  /** an item as stored (a zod schema) */
  schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } };
  max: number;
  bytesMax: number;
  items(): Promise<T[]>;
  /** each by its id, null: gone (remote mode, this Mac's limits holding) */
  apply(changes: readonly { id: string; item: T | null }[]): Promise<void>;
}

/** The records a write of a list changes. */
export function listEdits<T extends ListItem>(kind: string, before: readonly T[], after: readonly T[]): RecordEdit[] {
  const b = new Map(before.map((s) => [s.id, s]));
  const a = new Map(after.map((s) => [s.id, s]));
  const edits: RecordEdit[] = [];
  for (const [id, s] of a) if (JSON.stringify(b.get(id)) !== JSON.stringify(s)) edits.push({ kind, key: id, value: s });
  for (const id of b.keys()) if (!a.has(id)) edits.push({ kind, key: id, deleted: true });
  return edits;
}

/** what an item adds to the stored list (itself and a comma), and what an empty list takes beside them */
const bytesOf = (item: ListItem) => new TextEncoder().encode(JSON.stringify([item])).length - 1;

export function listKind<T extends ListItem>(spec: ListKindSpec<T>): KindAdapter {
  const budget = { bytes: spec.bytesMax, base: 1 };
  const read = (value: string): T | undefined => {
    const r = spec.schema.safeParse(parseJson(value));
    return r.success ? r.data : undefined;
  };

  /** the list as every device keeps it: the account's items and this Mac's that no record names yet, the newest that fit */
  const settle = async (ctx: SettleContext) => {
    const here = new Map((await spec.items()).map((s) => [s.id, s]));
    const named = new Set<string>();
    const members: { key: string; at: number; bytes: number; s: T }[] = [];
    for await (const r of ctx.records(spec.kind)) {
      const s = r.deleted ? undefined : read(r.value);
      // one this build can't read names nothing here: this Mac's own of it stays as it is
      if (!r.deleted && s?.id !== r.key) continue;
      named.add(r.key);
      if (s) members.push({ key: s.id, at: timeOf(s, r.hlc), bytes: bytesOf(s), s });
    }
    for (const s of here.values()) if (!named.has(s.id)) members.push({ key: s.id, at: s.updatedAt, bytes: bytesOf(s), s });
    const { kept } = retain(members, spec.max, budget);
    const keep = new Map(kept.map((m) => [m.key, m.s]));
    const changes: { id: string; item: T | null }[] = [];
    // room first: what isn't kept goes, then what is and isn't here (or is here older)
    for (const id of here.keys()) if (!keep.has(id)) changes.push({ id, item: null });
    for (const [id, s] of keep) if (JSON.stringify(here.get(id)) !== JSON.stringify(s)) changes.push({ id, item: s });
    if (changes.length) await spec.apply(changes);
  };

  return {
    kind: spec.kind,
    family: SETTINGS_FAMILY,
    applyRemote: async (c) => {
      if (c.deleted) return spec.apply([{ id: c.key, item: null }]);
      const s = read(c.value);
      if (!s || s.id !== c.key) throw new InvalidRecord();
      // past this Mac's limits it's refused (and kept in the mirror): the page's settle makes the room the rule says
      await spec.apply([{ id: c.key, item: s }]);
    },
    localValues: async (after, limit) =>
      (await spec.items())
        .filter((s) => after === null || s.id > after)
        .sort((a, b) => (a.id < b.id ? -1 : 1))
        .slice(0, limit)
        .map((s) => ({ key: s.id, value: JSON.stringify(s) })),
    settle,
    cleared: async () => ({ deleted: true }),
    joinKind: async (ctx) => {
      // this Mac's as the join's snapshot kept them (G11)
      const snapped = ctx.own(spec.kind);
      const own = snapped ? [...snapped.values()].flatMap((v) => read(v) ?? []) : await spec.items();
      for (const s of own) ctx.keep(spec.kind, s.id, JSON.stringify(s));
      const account = await collect(ctx, spec.kind);
      const theirs = [...account.values()].flatMap((r) => (r.deleted ? [] : (read(r.value) ?? [])));
      // this Mac's own the account doesn't have (or deleted: its tombstone wins), against the account's, by one rule
      const extra = own.filter((s) => !account.has(s.id));
      const { kept } = retain([...theirs.map((s) => ({ key: s.id, at: s.updatedAt, bytes: bytesOf(s), mine: false, s })), ...extra.map((s) => ({ key: s.id, at: s.updatedAt, bytes: bytesOf(s), mine: true, s }))], spec.max, budget);
      const going = new Set(kept.filter((m) => m.mine).map((m) => m.key));
      const left = extra.filter((s) => !going.has(s.id));
      if (left.length) {
        ctx.notAdded(spec.kind, left.length);
        // room first, so what the account keeps fits here
        await spec.apply(left.map((s) => ({ id: s.id, item: null })));
      }
      // tombstones now; the account's items settle after the join, with this Mac's that go up
      for (const r of account.values()) if (r.deleted) await ctx.apply(r);
      for (const s of extra) if (going.has(s.id)) await ctx.contribute(spec.kind, s.id, s);
    },
  };
}
