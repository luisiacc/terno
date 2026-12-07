import { snippetSchema, SNIPPETS_BYTES_MAX, SNIPPETS_MAX, type Snippet, type SnippetFields } from "@terno/core";
import { L } from "@terno/i18n";
import type { SettingsStore, SyncedWrite } from "./settings";
import { settingsList, type SaveItem } from "./settings-list";

/**
 * Plan 93: snippets, one array under the settings key "snippets" (both
 * stores have it; no migration), kept by plan 351's settings-list.
 */
export const SNIPPETS_KEY = "snippets";

const snippets = settingsList<Snippet, SnippetFields>({
  key: SNIPPETS_KEY,
  schema: snippetSchema,
  max: SNIPPETS_MAX,
  bytesMax: SNIPPETS_BYTES_MAX,
  tooMany: () => L("snippets.error.tooMany", { max: SNIPPETS_MAX }),
  tooLarge: () => L("snippets.error.tooLarge"),
  changed: () => L("snippets.error.changed"),
  build: (id, f, createdAt, updatedAt) => ({ id, name: f.name, bodyHtml: f.bodyHtml, bodyText: f.bodyText, subject: f.subject, to: f.to, cc: f.cc, bcc: f.bcc, createdAt, updatedAt }),
});

/** What is stored, keeping only valid items (a damaged value lists what it can). */
export const readList = (raw: unknown): Snippet[] => snippets.readList(raw);

export const listSnippets = (store: SettingsStore): Promise<Snippet[]> => snippets.list(store);

export type SaveSnippet = SnippetFields & SaveItem;

export async function saveSnippet(store: SettingsStore, p: SaveSnippet, now: number, sync?: SyncedWrite): Promise<Snippet> {
  return (await snippets.save(store, p, now, sync)).item;
}

export async function deleteSnippet(store: SettingsStore, id: string, sync?: SyncedWrite): Promise<void> {
  await snippets.remove(store, id, sync);
}

/** Plan 348: snippets as another device has them (each by its id; null: deleted there), in remote mode. */
export async function writeSyncedSnippets(store: SettingsStore, changes: readonly { id: string; snippet: Snippet | null }[]): Promise<void> {
  await snippets.writeSynced(store, changes.map((c) => ({ id: c.id, item: c.snippet })));
}

/** An import's snippets: those whose id and name (any case) aren't here, while the budget allows. Returns how many went in. */
export const importSnippets = (store: SettingsStore, items: readonly Snippet[], sync?: SyncedWrite): Promise<number> => snippets.importItems(store, items, sync);
