import type { Snippet, SnippetFields } from "@terno/core";
import { client } from "~/rpc/connection";
import { autosavedList, newItemId } from "./autosaved-list";
import { retireTip } from "./tips";

/**
 * Plan 93: the snippets, loaded on first need (the palette, ⌘;, Settings) and
 * kept; each open lists them again (a local call), so another window's edits
 * show. Saves go one at a time per snippet, the latest content winning
 * (plan 351's autosaved list, shared with signatures).
 */

const snippets = autosavedList<Snippet, SnippetFields, void>({
  list: () => client.call("snippets.list", {}),
  save: (id, fields, base, force) => client.call("snippets.save", { ...fields, id, base, ...(force ? { force: true } : {}) }),
  remove: async (id) => {
    await client.call("snippets.delete", { id });
  },
  restore: (id, fields) => client.call("snippets.save", { ...fields, id, base: null }),
  fieldsOf: ({ name, bodyHtml, bodyText, subject, to, cc, bcc }) => ({ name, bodyHtml, bodyText, subject, to, cc, bcc }),
  // plan 333: someone who makes snippets needs no tip about them
  onPut: () => retireTip("snippets"),
});

export const useSnippets = snippets.useList;
export const reloadSnippets = snippets.reload;
export const loadSnippets = snippets.load;
export const { useSaveStatus, useUnsaved, beginEdit, unsavedContent, queueSave, flushSave, retrySave, keepMine, loadTheirs } = snippets;
export type { SaveStatus } from "./autosaved-list";
export { SAVE_DELAY_MS } from "./autosaved-list";

/** A new snippet's id (made here, so every autosave of a new one is the same snippet). */
export const newSnippetId = (): string => newItemId("s_");

/** Plan 333: whether there are any, asked quietly (a tip's check: a failure is "don't know", never a snack). */
export async function hasSnippetsQuietly(): Promise<boolean | null> {
  const known = useSnippets.getState().list;
  if (known) return known.length > 0;
  return reloadSnippets().then(
    (list) => list.length > 0,
    () => null,
  );
}

/** Deletes it at once; its Undo (or null when the delete failed). */
export const deleteSnippet = (snippet: Snippet) => snippets.remove(snippet);

/** Quitting, updating or reloading: every waiting save goes now (plan 93, Codex code review 3). */
export const snippetsSaved = (capMs = 4000): Promise<boolean> => snippets.saved(capMs);

/** A new snippet straight from content (Save as snippet…): created now, so the editor opens on it. */
export const createSnippet = (id: string, fields: SnippetFields): Promise<Snippet> => snippets.createItem(id, fields);

/** Test seam: forget every session (jsdom tests). */
export const resetSnippetsForTests = (): void => snippets.reset();
