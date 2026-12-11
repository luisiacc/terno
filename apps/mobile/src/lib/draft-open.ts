import type { Draft } from "@terno/core/rpc";

/**
 * What a tap on a Drafts row opens (plan 400, Astra's code review 3): the draft as stored now. A row Drafts kept while it
 * read again may be one since sent or discarded: gone from the list read now, it opens nothing; a list that couldn't be
 * read opens nothing either, never the row's old copy.
 */
export function draftToOpen(now: readonly Draft[] | null, id: number): { kind: "open"; draft: Draft } | { kind: "gone" } | { kind: "failed" } {
  if (!now) return { kind: "failed" };
  const draft = now.find((d) => d.id === id);
  return draft ? { kind: "open", draft } : { kind: "gone" };
}
