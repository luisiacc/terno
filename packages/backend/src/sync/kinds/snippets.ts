import { snippetSchema, snippetsBytes, SNIPPETS_BYTES_MAX, SNIPPETS_MAX, type Snippet } from "@terno/core";
import type { KindAdapter } from "../kinds";
import type { RecordEdit } from "./recorder";
import { collect, InvalidRecord, parseJson, SETTINGS_FAMILY } from "./settings";

/**
 * Plan 348 §1, §5: each snippet one record by its UUID, a deletion a tombstone. A first join is a union: the account's
 * all come in, and this Mac's own others while SNIPPETS_MAX and SNIPPETS_BYTES_MAX allow, newest first; the older ones
 * that don't fit aren't added (the note says how many).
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

export function snippetKind(host: SnippetKindHost): KindAdapter {
  return {
    kind: SNIPPET_KIND,
    family: SETTINGS_FAMILY,
    applyRemote: async (c) => {
      if (c.deleted) return host.applySnippets([{ id: c.key, snippet: null }]);
      const s = read(c.value);
      if (!s || s.id !== c.key) throw new InvalidRecord();
      await host.applySnippets([{ id: c.key, snippet: s }]);
    },
    localValues: async (after, limit) =>
      (await host.snippets())
        .filter((s) => after === null || s.id > after)
        .sort((a, b) => (a.id < b.id ? -1 : 1))
        .slice(0, limit)
        .map((s) => ({ key: s.id, value: JSON.stringify(s) })),
    joinKind: async (ctx) => {
      const own = await host.snippets();
      for (const s of own) ctx.keep(SNIPPET_KIND, s.id, JSON.stringify(s));
      const account = await collect(ctx, SNIPPET_KIND);
      const theirs = [...account.values()].flatMap((r) => (r.deleted ? [] : (read(r.value) ?? [])));
      // this Mac's own the account doesn't have (or deleted: its tombstone wins), newest first, while they fit
      const extra = own.filter((s) => !account.has(s.id)).sort((a, b) => b.updatedAt - a.updatedAt);
      const kept: Snippet[] = [];
      const left: Snippet[] = [];
      let bytes = snippetsBytes(theirs);
      for (const s of extra) {
        // each adds itself and a comma to the array's JSON
        const more = snippetsBytes([s]) - 1;
        const fits = theirs.length + kept.length < SNIPPETS_MAX && bytes + more <= SNIPPETS_BYTES_MAX;
        if (fits) bytes += more;
        (fits ? kept : left).push(s);
      }
      if (left.length) {
        ctx.notAdded(SNIPPET_KIND, left.length);
        // room first, so the account's all fit here
        await host.applySnippets(left.map((s) => ({ id: s.id, snippet: null })));
      }
      for (const r of account.values()) await ctx.apply(r);
      for (const s of kept) await ctx.contribute(SNIPPET_KIND, s.id, s);
    },
  };
}
