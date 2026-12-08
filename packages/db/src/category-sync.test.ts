import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { fillSyncIds } from "./category-sync";
import { MIGRATIONS, runMigration } from "./migrations";
import { nodeSqliteDriver } from "./node-driver";
import { Db } from "./sqlite";

const dirs: string[] = [];
const opened: Db[] = [];
afterEach(() => {
  for (const db of opened.splice(0)) db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Plan 321 §1: categories and filters made before v91 have no name everywhere until the background fill gives them one. */
it("v91 leaves earlier categories and filters unnamed; the fill names them a slice at a time, resumably, each once and uniquely", () => {
  const dir = mkdtempSync(join(tmpdir(), "terno-sync-ids-"));
  dirs.push(dir);
  const db = new Db(nodeSqliteDriver, join(dir, "m.db"));
  opened.push(db);
  for (const m of MIGRATIONS.filter((x) => x.version <= 90)) runMigration(db, m);
  for (let i = 1; i <= 5; i++) db.run("INSERT INTO categories (id, name, color, position) VALUES (?, ?, 'blue', ?)", i, `C${i}`, i);
  for (let i = 1; i <= 3; i++) db.run("INSERT INTO filters (name, enabled, source, rule_json, position, created_at) VALUES (?, 1, 'manual', '{}', ?, 0)", `F${i}`, i);
  runMigration(db, MIGRATIONS.find((m) => m.version === 91)!);
  expect(db.all("SELECT sync_id FROM categories WHERE sync_id IS NOT NULL")).toEqual([]);
  expect(fillSyncIds(db, 4)).toEqual({ filled: 4, more: true });
  // a quit between slices: the next start goes on from what's still unnamed
  expect(fillSyncIds(db, 3)).toEqual({ filled: 3, more: true });
  expect(fillSyncIds(db, 3)).toEqual({ filled: 1, more: false });
  expect(fillSyncIds(db, 3)).toEqual({ filled: 0, more: false });
  const ids = [...db.all<{ sync_id: string }>("SELECT sync_id FROM categories"), ...db.all<{ sync_id: string }>("SELECT sync_id FROM filters")].map((r) => r.sync_id);
  expect(ids).toHaveLength(8);
  expect(new Set(ids).size).toBe(8);
  expect(() => db.run("UPDATE categories SET sync_id = ? WHERE id = 2", ids[0]!)).toThrow(/UNIQUE/);
});
