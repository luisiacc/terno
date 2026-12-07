import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, SqlMailStore } from "@terno/db";

export type { SqlMailStore };

/** The test seam's SQLite mailbox in a folder of its own: the caller closes it and removes the folder at cleanup. */
export function sqliteStore(): { store: SqlMailStore; dir: string; close(): void } {
  const dir = mkdtempSync(join(tmpdir(), "terno-sync-"));
  const db = openDatabase(join(dir, "m.db"));
  return { store: new SqlMailStore(db), dir, close: () => db.close() };
}
