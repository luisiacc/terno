import { snippetSchema, SNIPPETS_BYTES_MAX, SNIPPETS_MAX, type Snippet } from "@terno/core";
import type { KindAdapter } from "../kinds";
import { listEdits, listKind } from "./lists";
import type { RecordEdit } from "./recorder";

/** Plan 348 §1, §5: each snippet one record by its UUID, a deletion a tombstone; kept alike everywhere by `listKind`. */

export const SNIPPET_KIND = "snippet";

/** The records a write of the snippets changes. */
export const snippetEdits = (before: readonly Snippet[], after: readonly Snippet[]): RecordEdit[] => listEdits(SNIPPET_KIND, before, after);

export interface SnippetKindHost {
  snippets(): Promise<Snippet[]>;
  /** each by its id, null: gone (remote mode, this Mac's limits holding) */
  applySnippets(changes: readonly { id: string; snippet: Snippet | null }[]): Promise<void>;
}

export function snippetKind(host: SnippetKindHost): KindAdapter {
  return listKind<Snippet>({
    kind: SNIPPET_KIND,
    schema: snippetSchema,
    max: SNIPPETS_MAX,
    bytesMax: SNIPPETS_BYTES_MAX,
    items: () => host.snippets(),
    apply: (changes) => host.applySnippets(changes.map((c) => ({ id: c.id, snippet: c.item }))),
  });
}
