import { snippetSchema, snippetsBytes, SNIPPETS_BYTES_MAX, SNIPPETS_MAX, type Snippet } from "@terno/core";
import type { KindAdapter, SettleContext } from "../kinds";
import { retain, timeOf } from "./bounded";
import type { RecordEdit } from "./recorder";
import { collect, InvalidRecord, parseJson, SETTINGS_FAMILY } from "./settings";

/**
 * Plan 348 §1, §5: each snippet one record by its UUID, a deletion a tombstone. The list keeps the same snippets on every
 * device (the code review's A5): the newest by when each was saved, within SNIPPETS_MAX and SNIPPETS_BYTES_MAX
 * (`retain`). A first join is a union by that rule: this Mac's own others go up where they make it, and the ones that
 * don't aren't added (the note says how many).
 */

export const SNIPPET_KIND = "snippet";

const byId = (list: readonly Snippet[]) => new Map(list.map((s) => [s.id, s]));

/** The records a write of the snippets changes. */
export function snippetEdits(before: readonly Snippet[], after: readonly Snippet[]): RecordEdit[] {
  const [b, a] = [byId(before), byId(after)];
  const edits: RecordEdit[] = [];
  for (const [id, s] of a) if (JSON.stringify(b.get(id)) !== JSON.stringify(s)) edits.push({ kind: SNIPPET_KIND, key: id, value: s });
  for (const id of b.keys()) if (!a.has(id)) edits.push({ kind: SNIPPET_KIND, key: id, deleted: true });
  return edits;
}

export interface SnippetKindHost {
  snippets(): Promise<Snippet[]>;
  /** each by its id, null: gone (remote mode, this Mac's limits holding) */
  applySnippets(changes: readonly { id: string; snippet: Snippet | null }[]): Promise<void>;
}

const read = (value: string): Snippet | undefined => {
  const r = snippetSchema.safeParse(parseJson(value));
  return r.success ? r.data : undefined;
};

/** what a snippet adds to the stored list (itself and a comma), and what an empty list takes beside them */
const bytesOf = (s: Snippet) => snippetsBytes([s]) - 1;
const BUDGET = { bytes: SNIPPETS_BYTES_MAX, base: 1 };

export function snippetKind(host: SnippetKindHost): KindAdapter {
  /** the list as every device keeps it: the account's snippets and this Mac's that no record names yet, the newest that fit */
  const settle = async (ctx: SettleContext) => {
    const here = new Map((await host.snippets()).map((s) => [s.id, s]));
    const named = new Set<string>();
    const members: { key: string; at: number; bytes: number; s: Snippet }[] = [];
    for await (const r of ctx.records(SNIPPET_KIND)) {
      const s = r.deleted ? undefined : read(r.value);
      // one this build can't read names nothing here: this Mac's own of it stays as it is
      if (!r.deleted && s?.id !== r.key) continue;
      named.add(r.key);
      if (s) members.push({ key: s.id, at: timeOf(s, r.hlc), bytes: bytesOf(s), s });
    }
    for (const s of here.values()) if (!named.has(s.id)) members.push({ key: s.id, at: s.updatedAt, bytes: bytesOf(s), s });
    const { kept } = retain(members, SNIPPETS_MAX, BUDGET);
    const keep = new Map(kept.map((m) => [m.key, m.s]));
    const changes: { id: string; snippet: Snippet | null }[] = [];
    // room first: what isn't kept goes, then what is and isn't here (or is here older)
    for (const id of here.keys()) if (!keep.has(id)) changes.push({ id, snippet: null });
    for (const [id, s] of keep) if (JSON.stringify(here.get(id)) !== JSON.stringify(s)) changes.push({ id, snippet: s });
    if (changes.length) await host.applySnippets(changes);
  };

  return {
    kind: SNIPPET_KIND,
    family: SETTINGS_FAMILY,
    applyRemote: async (c) => {
      if (c.deleted) return host.applySnippets([{ id: c.key, snippet: null }]);
      const s = read(c.value);
      if (!s || s.id !== c.key) throw new InvalidRecord();
      // past this Mac's limits it's refused (and kept in the mirror): the page's settle makes the room the rule says
      await host.applySnippets([{ id: c.key, snippet: s }]);
    },
    localValues: async (after, limit) =>
      (await host.snippets())
        .filter((s) => after === null || s.id > after)
        .sort((a, b) => (a.id < b.id ? -1 : 1))
        .slice(0, limit)
        .map((s) => ({ key: s.id, value: JSON.stringify(s) })),
    settle,
    cleared: async () => ({ deleted: true }),
    joinKind: async (ctx) => {
      // this Mac's as the join's snapshot kept them (G11)
      const snapped = ctx.own(SNIPPET_KIND);
      const own = snapped ? [...snapped.values()].flatMap((v) => read(v) ?? []) : await host.snippets();
      for (const s of own) ctx.keep(SNIPPET_KIND, s.id, JSON.stringify(s));
      const account = await collect(ctx, SNIPPET_KIND);
      const theirs = [...account.values()].flatMap((r) => (r.deleted ? [] : (read(r.value) ?? [])));
      // this Mac's own the account doesn't have (or deleted: its tombstone wins), against the account's, by one rule
      const extra = own.filter((s) => !account.has(s.id));
      const { kept } = retain([...theirs.map((s) => ({ key: s.id, at: s.updatedAt, bytes: bytesOf(s), mine: false, s })), ...extra.map((s) => ({ key: s.id, at: s.updatedAt, bytes: bytesOf(s), mine: true, s }))], SNIPPETS_MAX, BUDGET);
      const going = new Set(kept.filter((m) => m.mine).map((m) => m.key));
      const left = extra.filter((s) => !going.has(s.id));
      if (left.length) {
        ctx.notAdded(SNIPPET_KIND, left.length);
        // room first, so what the account keeps fits here
        await host.applySnippets(left.map((s) => ({ id: s.id, snippet: null })));
      }
      // tombstones now; the account's snippets settle after the join, with this Mac's that go up
      for (const r of account.values()) if (r.deleted) await ctx.apply(r);
      for (const s of extra) if (going.has(s.id)) await ctx.contribute(SNIPPET_KIND, s.id, s);
    },
  };
}
