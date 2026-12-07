import { snippetSchema, SNIPPETS_BYTES_MAX, SNIPPETS_MAX, type Snippet, type SnippetFields } from "@terno/core";
import { L } from "@terno/i18n";
import type { SettingsStore } from "./settings";
import { settingsList, type SaveItem } from "./settings-list";

/**
 * Plan 93: snippets, one array under the settings key "snippets" (both
 * stores have it; no migration), kept by plan 351's settings-list.
 */
const snippets = settingsList<Snippet, SnippetFields>({
  key: "snippets",
  schema: snippetSchema,
  max: SNIPPETS_MAX,
  bytesMax: SNIPPETS_BYTES_MAX,
  tooMany: () => L("snippets.error.tooMany", { max: SNIPPETS_MAX }),
  tooLarge: () => L("snippets.error.tooLarge"),
  changed: () => L("snippets.error.changed"),
  build: (id, f, createdAt, updatedAt) => ({ id, name: f.name, bodyHtml: f.bodyHtml, bodyText: f.bodyText, subject: f.subject, to: f.to, cc: f.cc, bcc: f.bcc, createdAt, updatedAt }),
});

export const listSnippets = (store: SettingsStore): Promise<Snippet[]> => snippets.list(store);

export type SaveSnippet = SnippetFields & SaveItem;

export async function saveSnippet(store: SettingsStore, p: SaveSnippet, now: number): Promise<Snippet> {
  return (await snippets.save(store, p, now)).item;
}

export async function deleteSnippet(store: SettingsStore, id: string): Promise<void> {
  await snippets.remove(store, id);
}

/** An import's snippets: those whose id and name (any case) aren't here, while the budget allows. Returns how many went in. */
export const importSnippets = (store: SettingsStore, items: readonly Snippet[]): Promise<number> => snippets.importItems(store, items);
