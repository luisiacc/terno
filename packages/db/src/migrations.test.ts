import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { generateDataset } from "@terno/mock-data";
import { movePending, movePhase, restoreMoveSlice, trainMoveSlice, undoMoveBegin, undoMoveSlice } from "./categorize";
import { getThread } from "./queries";
import { ingestMessages } from "./ingest";
import { rebuildFolders } from "./folders";
import { MIGRATIONS, migrate, SCHEMA_VERSION } from "./migrations";
import { openDatabase } from "./index";
import { nodeSqliteDriver } from "./node-driver";
import { writeLegacyCopy } from "./test/legacy";
import { Db } from "./sqlite";

const dirs: string[] = [];
const dbs: Db[] = [];
/**
 * plan 210 (iteration 4): the columns each of its shape-only migrations adds, null on every row migrated from before it.
 * A migration's test starts from the version just before it, and expects its own columns and every later one's.
 */
const ADDED: Record<number, { dated?: Record<string, unknown>; followups?: Record<string, unknown>; drafts?: Record<string, unknown> }> = {
  65: { dated: { settled_by: null, settled_at: null }, followups: { settled_by: null, settled_at: null } },
  66: { followups: { holds: null } },
  67: { dated: { before_day: null, confirms: null, wall: null }, followups: { before_day: null } },
  68: { dated: { changed_at: null, changed_from: null, proposal: null }, followups: { changed_at: null, changed_from: null, proposal: null } },
  70: { dated: { handed_to: null }, followups: { handed_to: null }, drafts: { handoff_json: null } },
  // (iteration 5)
  71: { dated: { part_of_day: null }, followups: { part_of_day: null } },
  // plan 280: their promises (a firm one by default)
  85: { followups: { firm: 1, due_day: null, person_key: null, arrived_hint: null, moved_at: null, moved_by: null } },
  // plan 351: a draft's signature (none: its account's default)
  88: { drafts: { signature_json: null } },
  // plan 320 §6: an item's words and day as read (none for a row read before)
  92: { dated: { born_text: null, born_day: null }, followups: { born_day: null } },
  // plan 433: a draft's dismissed checks (none)
  99: { drafts: { checks_json: null } },
  104: { drafts: { send_as: null } },
  108: { drafts: { forward_excluded_json: null } },
};
/** the columns `table` gains migrating from `from` to today's schema, from iteration 4's migrations */
const addedSince = (from: number, table: "dated" | "followups" | "drafts"): Record<string, unknown> =>
  Object.assign({}, ...Object.entries(ADDED).filter(([v]) => Number(v) > from).map(([, t]) => t[table] ?? {}));
const DATED_IT4 = addedSince(64, "dated");
const FOLLOWUPS_IT4 = addedSince(64, "followups");
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A database exactly as v2 of the app left it. */
function v2(): Db {
  const dir = mkdtempSync(join(tmpdir(), "terno-mig3-"));
  dirs.push(dir);
  const db = new Db(nodeSqliteDriver, join(dir, "v2.db"));
  dbs.push(db);
  for (const m of MIGRATIONS.filter((m) => m.version <= 2)) db.exec(m.sql);
  db.exec("PRAGMA user_version = 2");
  return db;
}

function account(db: Db, a: { id: number; kind: "imap" | "gmail"; email: string; createdAt: number; demo?: boolean; name?: string }) {
  db.run(
    "INSERT INTO accounts (id, kind, email, display_name, provider_config, created_at) VALUES (?,?,?,?,?,?)",
    a.id,
    a.kind,
    a.email,
    a.name ?? "",
    JSON.stringify(a.demo ? { demo: true } : { senderName: "x" }),
    a.createdAt,
  );
}

/**
 * A database at `version` holding a mock mailbox of one account (id 1): written by today's ingest, copied
 * row by row into that version's schema, as an install of it would hold the same mail.
 */
function legacyMail(version: number, o: { threads: number; seed: number }): { db: Db; path: string } {
  const dir = mkdtempSync(join(tmpdir(), `terno-mig${version}-`));
  dirs.push(dir);
  const source = openDatabase(join(dir, "source.db"));
  source.run("INSERT INTO accounts (id, kind, email, display_name, provider_config, created_at) VALUES (1, 'imap', 'yo@x.mx', '', '{}', 0)");
  ingestMessages(source, generateDataset({ threads: o.threads, accounts: 1, seed: o.seed, now: Date.UTC(2026, 9, 22) }).messages.map((m) => ({ ...m, accountId: 1 })));
  const path = join(dir, `v${version}.db`);
  writeLegacyCopy(source, path, version);
  source.close();
  const db = new Db(nodeSqliteDriver, path);
  dbs.push(db);
  return { db, path };
}

const owner = (db: Db) => db.get<Record<string, unknown>>("SELECT * FROM owner");
const appSettings = (db: Db) => {
  const r = db.get<{ value_json: string }>("SELECT value_json FROM settings WHERE key = 'app'");
  return r ? (JSON.parse(r.value_json) as Record<string, unknown>) : null;
};

describe("migration v3: owner identity, AI secret, local mode", () => {
  it("adopts the earliest non-demo account as a migrated owner (ties broken by id)", () => {
    const db = v2();
    account(db, { id: 1, kind: "imap", email: "demo@demo.dev", createdAt: 10, demo: true });
    account(db, { id: 3, kind: "gmail", email: "work@acme.com", createdAt: 50, name: "Work" });
    account(db, { id: 2, kind: "imap", email: "me@fastmail.com", createdAt: 50, name: "Me" });
    account(db, { id: 4, kind: "gmail", email: "late@gmail.com", createdAt: 90 });
    expect(migrate(db)).toEqual({ from: 2, to: SCHEMA_VERSION });
    const o = owner(db)!;
    expect(o).toMatchObject({
      id: 1,
      email: "me@fastmail.com",
      display_name: "Me",
      provider: "imap",
      verified_by: "imap_login",
      evidence_json: '{"migrated":true}',
      verified_at: 50,
      account_id: 2,
      created_at: 50,
    });
    expect(o.user_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it("maps a Gmail owner to google_oauth", () => {
    const db = v2();
    account(db, { id: 7, kind: "gmail", email: "luis@gmail.com", createdAt: 5 });
    migrate(db);
    expect(owner(db)).toMatchObject({ provider: "gmail", verified_by: "google_oauth", account_id: 7 });
  });

  it("leaves no owner for demo-only and empty databases", () => {
    const demo = v2();
    account(demo, { id: 1, kind: "imap", email: "a@demo.dev", createdAt: 1, demo: true });
    account(demo, { id: 2, kind: "gmail", email: "b@demo.dev", createdAt: 2, demo: true });
    migrate(demo);
    expect(owner(demo)).toBeUndefined();
    const empty = v2();
    migrate(empty);
    expect(owner(empty)).toBeUndefined();
  });

  it("renames the Anthropic key secret without touching its (encrypted) blob or other secrets", () => {
    const db = v2();
    const blob = new Uint8Array([1, 2, 3, 250]);
    db.run("INSERT INTO secrets (name, blob) VALUES ('anthropicApiKey', ?)", blob);
    db.run("INSERT INTO secrets (name, blob) VALUES ('gmailClientSecret', ?)", new Uint8Array([9]));
    db.run("INSERT INTO secrets (name, blob) VALUES ('account:1:password', ?)", new Uint8Array([8]));
    migrate(db);
    const names = db.all<{ name: string }>("SELECT name FROM secrets ORDER BY name").map((r) => r.name);
    expect(names).toEqual(["account:1:password", "ai:anthropic:apiKey", "gmailClientSecret"]);
    expect([...db.get<{ blob: Uint8Array }>("SELECT blob FROM secrets WHERE name = 'ai:anthropic:apiKey'")!.blob]).toEqual([...blob]);
  });

  it("keeps existing installs out of local mode, merging into stored settings", () => {
    const withSettings = v2();
    withSettings.run("INSERT INTO settings (key, value_json) VALUES ('app', ?)", JSON.stringify({ theme: "dark", aiProvider: "anthropic" }));
    migrate(withSettings);
    expect(appSettings(withSettings)).toEqual({ theme: "dark", aiProvider: "anthropic", localMode: false });

    const withAccountsOnly = v2();
    account(withAccountsOnly, { id: 1, kind: "imap", email: "a@b.c", createdAt: 1 });
    migrate(withAccountsOnly);
    expect(appSettings(withAccountsOnly)).toEqual({ localMode: false });
  });

  it("writes nothing for a fresh install, so local mode stays the default", () => {
    const dir = mkdtempSync(join(tmpdir(), "terno-mig3-"));
    dirs.push(dir);
    const db = new Db(nodeSqliteDriver, join(dir, "fresh.db"));
    dbs.push(db);
    migrate(db);
    expect(appSettings(db)).toBeNull();
    expect(owner(db)).toBeUndefined();
  });

  it("owner survives mailbox removal with account_id cleared (ON DELETE SET NULL)", () => {
    const db = v2();
    account(db, { id: 1, kind: "imap", email: "me@x.dev", createdAt: 1 });
    migrate(db);
    db.run("DELETE FROM accounts WHERE id = 1");
    expect(owner(db)).toMatchObject({ email: "me@x.dev", account_id: null });
  });

  it("enforces a single owner row", () => {
    const db = v2();
    account(db, { id: 1, kind: "imap", email: "me@x.dev", createdAt: 1 });
    migrate(db);
    expect(() =>
      db.run("INSERT INTO owner (id, user_id, email, provider, verified_by, created_at, updated_at) VALUES (2, 'u', 'e', 'imap', 'imap_login', 0, 0)"),
    ).toThrow(/CHECK/);
  });
});

describe("migration v4: smart categorization", () => {
  /** A v3 database with real mail and categories, as the previous release left it. */
  function seededV3(): { db: Db; threads: number[] } {
    const dir = mkdtempSync(join(tmpdir(), "terno-mig4-"));
    dirs.push(dir);
    // mail threaded by today's code, written into the v3 schema the way that release stored it
    const source = openDatabase(join(dir, "source.db"));
    const data = generateDataset({ threads: 600, accounts: 3, seed: 11 });
    const accountIds = data.accounts.map((a, i) => {
      source.run("INSERT INTO accounts (id, kind, email, created_at) VALUES (?,?,?,?)", i + 1, a.kind, a.email, 1);
      return i + 1;
    });
    ingestMessages(source, data.messages.map((m) => ({ ...m, accountId: accountIds[m.accountIndex]! })), 1);
    writeLegacyCopy(source, join(dir, "v3.db"), 3);
    source.close();
    const db = new Db(nodeSqliteDriver, join(dir, "v3.db"));
    dbs.push(db);
    db.run("INSERT INTO categories (id, name, color, position) VALUES (1, 'Facturas', 'amber', 0), (2, 'Lecturas', 'violet', 1)");
    const threads = db.all<{ id: number }>("SELECT id FROM threads ORDER BY id").map((r) => r.id);
    const origins = ["user", "filter", "agent", "suggestion"];
    threads.slice(0, 200).forEach((t, i) => db.run("INSERT INTO thread_categories VALUES (?, ?, ?, ?)", t, 1 + (i % 2), origins[i % 4]!, 1000 + i));
    return { db, threads };
  }

  const plan = (db: Db, sql: string, ...params: (number | string)[]) => db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, ...params).map((r) => r.detail).join(" | ");

  it("keeps every category row, with its origin and date, and the FTS index consistent", () => {
    const { db } = seededV3();
    const before = db.all("SELECT thread_id, category_id, added_by, added_at FROM thread_categories ORDER BY thread_id, category_id");
    const ftsBefore = db.get<{ c: number }>("SELECT count(*) AS c FROM messages_fts WHERE messages_fts MATCH 'factura'")!.c;
    expect(migrate(db)).toEqual({ from: 3, to: SCHEMA_VERSION });
    expect(db.all("SELECT thread_id, category_id, added_by, added_at FROM thread_categories ORDER BY thread_id, category_id")).toEqual(before);
    expect(db.get<{ c: number }>("SELECT count(*) AS c FROM thread_categories WHERE batch_id IS NOT NULL")!.c).toBe(0);
    // external-content FTS: triggers survive and the index still matches its content
    db.exec("INSERT INTO messages_fts(messages_fts, rank) VALUES('integrity-check', 1)");
    expect(db.get<{ c: number }>("SELECT count(*) AS c FROM messages_fts WHERE messages_fts MATCH 'factura'")!.c).toBe(ftsBefore);
    const triggers = db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE '%fts%' ORDER BY name").map((r) => r.name);
    expect(triggers).toEqual(["message_bodies_fts_ad", "message_bodies_fts_ai", "message_bodies_fts_au", "messages_fts_ad", "messages_fts_ai", "messages_fts_au"]);
    db.run("UPDATE messages SET subject = 'zzqqmigrated' WHERE id = (SELECT min(id) FROM messages)");
    db.run("DELETE FROM messages WHERE id = (SELECT max(id) FROM messages)");
    db.exec("INSERT INTO messages_fts(messages_fts, rank) VALUES('integrity-check', 1)");
    expect(db.get<{ c: number }>("SELECT count(*) AS c FROM messages_fts WHERE messages_fts MATCH 'zzqqmigrated'")!.c).toBe(1);
  });

  it("recreates the category indexes, so category views stay index walks", () => {
    const { db } = seededV3();
    migrate(db);
    const indexes = db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'thread_categories' ORDER BY name").map((r) => r.name);
    expect(indexes).toEqual(expect.arrayContaining(["thread_categories_batch", "thread_categories_c"]));
    expect(plan(db, "SELECT thread_id FROM thread_categories WHERE category_id = ?", 1)).toMatch(/thread_categories_c/);
    expect(plan(db, "SELECT thread_id FROM thread_categories WHERE batch_id = ?", 1)).toMatch(/thread_categories_batch/);
  });

  it("allows auto and bulk adds, still rejects unknown origins, and cascades", () => {
    const { db, threads } = seededV3();
    migrate(db);
    db.run("INSERT INTO thread_categories (thread_id, category_id, added_by, added_at, batch_id) VALUES (?, 1, 'auto', 1, NULL)", threads[300]!);
    db.run("INSERT INTO thread_categories (thread_id, category_id, added_by, added_at, batch_id) VALUES (?, 1, 'bulk', 1, 7)", threads[301]!);
    expect(() => db.run("INSERT INTO thread_categories (thread_id, category_id, added_by) VALUES (?, 1, 'robot')", threads[302]!)).toThrow(/CHECK/);
    expect(db.get<{ auto_apply: number }>("SELECT auto_apply FROM categories WHERE id = 1")!.auto_apply).toBe(1);
    db.run("INSERT INTO cls_examples (thread_id, category_id, label, weight, source, at, features) VALUES (?, 1, -1, 3, 'removal', 1, x'01')", threads[300]!);
    db.run("INSERT INTO cls_decisions (thread_id, category_id, kind, p, explain_json, at) VALUES (?, 1, 'auto', 0.99, '[]', 1)", threads[300]!);
    db.run("DELETE FROM messages WHERE thread_id = ?", threads[300]!);
    db.run("DELETE FROM threads WHERE id = ?", threads[300]!);
    for (const t of ["thread_categories", "cls_examples", "cls_decisions"]) {
      expect(db.get<{ c: number }>(`SELECT count(*) AS c FROM ${t} WHERE thread_id = ?`, threads[300]!)!.c, t).toBe(0);
    }
    db.run("DELETE FROM categories WHERE id = 1");
    expect(db.get<{ c: number }>("SELECT count(*) AS c FROM thread_categories WHERE category_id = 1")!.c).toBe(0);
    expect(db.get<{ fk: number }>("SELECT count(*) AS fk FROM pragma_foreign_key_check")!.fk).toBe(0);
  });

  it("rolls back as one transaction", () => {
    const { db } = seededV3();
    // a stray table with the temporary name makes the migration fail halfway
    db.exec("CREATE TABLE thread_categories_new (x)");
    expect(() => migrate(db)).toThrow();
    expect(db.get<{ user_version: number }>("PRAGMA user_version")!.user_version).toBe(3);
    expect(db.get<{ c: number }>("SELECT count(*) AS c FROM thread_categories")!.c).toBe(200);
    expect(db.get("SELECT name FROM sqlite_master WHERE name = 'cls_examples'")).toBeUndefined();
  });
});

describe("migration v8: exclusive moves", () => {
  it("keys journaled move rows by their category, taken from the old move's single source, and that move still trains and undoes", () => {
    const { db } = legacyMail(7, { threads: 20, seed: 3 });
    const [t1, t2] = db.all<{ id: number }>("SELECT id FROM threads ORDER BY id LIMIT 2").map((r) => r.id) as [number, number];
    db.run("INSERT INTO categories (id, name, color, position) VALUES (1, 'Origen', 'rose', 0), (2, 'Destino', 'cyan', 1)");
    // a v7 move from 1 to 2 that committed its memberships before the upgrade, its training not done yet
    db.run("INSERT INTO cat_batches (id, category_id, source, scope_json, created_at, added) VALUES (5, 2, 'dnd', ?, 0, 2)", JSON.stringify({ kind: "move", from: 1, addedBy: "user", phase: "training" }));
    db.run("INSERT INTO cat_move_threads (batch_id, thread_id, added, moved) VALUES (5, ?, 1, 1), (5, ?, 1, 1)", t1, t2);
    db.run("INSERT INTO cat_move_rows (batch_id, thread_id, added_by, added_at, prev_batch_id) VALUES (5, ?, 'user', 10, NULL), (5, ?, 'bulk', 11, 3)", t1, t2);
    db.run("INSERT INTO thread_categories (thread_id, category_id, added_by, added_at, batch_id) VALUES (?, 2, 'user', 20, 5), (?, 2, 'user', 20, 5)", t1, t2);
    expect(migrate(db)).toEqual({ from: 7, to: SCHEMA_VERSION });
    expect(db.all("SELECT thread_id, category_id, added_by, added_at, prev_batch_id FROM cat_move_rows ORDER BY thread_id")).toEqual([
      { thread_id: t1, category_id: 1, added_by: "user", added_at: 10, prev_batch_id: null },
      { thread_id: t2, category_id: 1, added_by: "bulk", added_at: 11, prev_batch_id: 3 },
    ]);
    trainMoveSlice(db, 5, [t1, t2], 30);
    expect(movePhase(db, 5)).toBe("done");
    // the removal examples land in the old move's source
    expect(db.all("SELECT DISTINCT category_id FROM cls_examples WHERE label = -1")).toEqual([{ category_id: 1 }]);
    undoMoveBegin(db, 5, 40);
    undoMoveSlice(db, 5, movePending(db, 5), 40);
    expect(db.all("SELECT thread_id, category_id, added_by, batch_id FROM thread_categories ORDER BY thread_id")).toEqual([
      { thread_id: t1, category_id: 1, added_by: "user", batch_id: null },
      { thread_id: t2, category_id: 1, added_by: "bulk", batch_id: 3 },
    ]);
  });
});

describe("migration v8: an undo of a v7 move left half-restored", () => {
  /** A v7 database whose ⌥-move (from 1 to 2) was undone and crashed while restoring examples. */
  function v7Restoring() {
    const { db, path } = legacyMail(7, { threads: 20, seed: 3 });
    const [moved, stale] = db.all<{ id: number }>("SELECT id FROM threads ORDER BY id LIMIT 2").map((r) => r.id) as [number, number];
    db.run("INSERT INTO categories (id, name, color, position) VALUES (1, 'Origen', 'rose', 0), (2, 'Destino', 'cyan', 1)");
    const example = (t: number, cat: number, label: number, source: string) =>
      db.run("INSERT INTO cls_examples (thread_id, category_id, label, weight, source, at, sender, content, batch_id, features) VALUES (?, ?, ?, 1, ?, 1, 's', 1, NULL, x'01')", t, cat, label, source);
    db.run("INSERT INTO cat_batches (id, category_id, source, scope_json, created_at, added, undone_at) VALUES (5, 2, 'dnd', ?, 0, 2, 9)", JSON.stringify({ kind: "move", from: 1, addedBy: "user", phase: "restoring" }));
    // `moved` was in the source; `stale` wasn't (a stale drag): v7 still journaled both categories' examples for both
    db.run("INSERT INTO cat_move_threads (batch_id, thread_id, added, moved, done) VALUES (5, ?, 1, 1, 0), (5, ?, 1, 0, 0)", moved, stale);
    db.run("INSERT INTO cat_move_rows (batch_id, thread_id, added_by, added_at, prev_batch_id) VALUES (5, ?, 'user', 10, NULL)", moved);
    const journal = (t: number, cat: number, label: number, source: string) =>
      db.run("INSERT INTO cat_move_examples (batch_id, thread_id, category_id, label, weight, source, at, sender, content, example_batch_id, features) VALUES (5, ?, ?, ?, 1, ?, 1, 's', 1, NULL, x'01')", t, cat, label, source);
    journal(moved, 1, 1, "user");
    journal(stale, 1, 1, "user");
    // what the undo's membership commit left: memberships back, the move's examples still in place
    db.run("INSERT INTO thread_categories (thread_id, category_id, added_by, added_at, batch_id) VALUES (?, 1, 'user', 10, NULL), (?, 1, 'user', 10, NULL)", moved, stale);
    example(moved, 1, -1, "removal");
    example(moved, 2, 1, "user");
    example(stale, 1, 1, "user"); // the stale thread's own source example, never replaced
    example(stale, 2, 1, "user");
    return { db, path, moved, stale };
  }

  it("finishes restoring after the upgrade: the legacy source counts as touched, no key conflict", () => {
    const { db, moved, stale } = v7Restoring();
    migrate(db);
    expect(() => restoreMoveSlice(db, 5, movePending(db, 5))).not.toThrow();
    expect(movePhase(db, 5)).toBe("undone");
    expect(db.all("SELECT thread_id, category_id, label, source FROM cls_examples ORDER BY thread_id, category_id")).toEqual(
      [
        { thread_id: moved, category_id: 1, label: 1, source: "user" },
        { thread_id: stale, category_id: 1, label: 1, source: "user" },
      ].sort((a, b) => a.thread_id - b.thread_id),
    );
  });
});

describe("migration v9: drafts v2", () => {
  it("keeps every v8 draft as format 1 (its text untouched, no separate quote) and gives replies their conversation", () => {
    const { db } = legacyMail(8, { threads: 3, seed: 9 });
    const m =db.get<{ id: number; thread_id: number }>("SELECT id, thread_id FROM messages ORDER BY id LIMIT 1")!;
    const quoted = "Sí.\n\nEl 22 oct, Ana escribió:\n> hola";
    db.run("INSERT INTO drafts (id, account_id, to_json, cc_json, subject, body_text, in_reply_to_message_id, updated_at) VALUES (1, 1, '[]', '[]', 'Re: x', ?, ?, 5)", quoted, m.id);
    db.run("INSERT INTO drafts (id, account_id, to_json, cc_json, subject, body_text, in_reply_to_message_id, updated_at) VALUES (2, 1, '[]', '[]', 'Nuevo', 'texto', NULL, 6)");
    expect(migrate(db)).toEqual({ from: 8, to: SCHEMA_VERSION });
    expect(db.all("SELECT id, format, mode, thread_id, body_text, quoted_text, include_quote, revision, ui_state, bcc_json FROM drafts ORDER BY id")).toEqual([
      { id: 1, format: 1, mode: "reply", thread_id: m.thread_id, body_text: quoted, quoted_text: "", include_quote: 0, revision: 1, ui_state: "open", bcc_json: "[]" },
      { id: 2, format: 1, mode: "new", thread_id: null, body_text: "texto", quoted_text: "", include_quote: 0, revision: 1, ui_state: "open", bcc_json: "[]" },
    ]);
  });
});

describe("migration v10: the next op's sequence number", () => {
  it("is read from an index, not by scanning every op", () => {
    const dir = mkdtempSync(join(tmpdir(), "terno-mig10-"));
    dirs.push(dir);
    const db = new Db(nodeSqliteDriver, join(dir, "v10.db"));
    dbs.push(db);
    migrate(db);
    const plan = db.all<{ detail: string }>("EXPLAIN QUERY PLAN SELECT coalesce(max(seq), 0) + 1 FROM ops").map((r) => r.detail).join(" | ");
    expect(plan).toMatch(/ops_seq/);
    expect(plan).not.toMatch(/ops_account/);
  });
});

describe("migration v11: the unread filter's index", () => {
  it("every filtered page walks threads_unread in order, without a temporary sort, after statistics too", async () => {
    const { listSql, scopeIdsSql } = await import("./queries");
    const dir = mkdtempSync(join(tmpdir(), "terno-mig11-"));
    dirs.push(dir);
    const db = new Db(nodeSqliteDriver, join(dir, "v11.db"));
    dbs.push(db);
    migrate(db);
    expect(db.get<{ sql: string }>("SELECT sql FROM sqlite_schema WHERE name = 'threads_unread'")!.sql).toMatch(/WHERE unread_count > 0/);
    db.exec("ANALYZE");
    // (Sent's pages walk Sent's own order, filtered or not: plan 391's test)
    for (const view of ["inbox", "starred", "sent", "archive", "spam", "trash", "all"] as const) {
      for (const scope of [{}, { accountId: 1 }, { categoryId: 1 }, { accountId: 1, categoryId: 1 }]) {
        if (view === "sent") continue;
        const q = listSql({ view, ...scope, unreadOnly: true, limit: 100, cursor: { lastDate: 1, id: 1 } });
        const plan = db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${q.sql}`, ...q.params).map((r) => r.detail).join(" | ");
        expect(plan, `${view} ${JSON.stringify(scope)}`).toMatch(/USING INDEX threads_unread\b/);
        expect(plan, `${view} ${JSON.stringify(scope)}`).not.toMatch(/TEMP B-TREE/);
        // "select all N" pages of the filtered view walk the unread threads by id (a category, its memberships)
        const s = scopeIdsSql({ view, ...scope, unreadOnly: true, after: 0, limit: 500 });
        const scopePlan = db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${s.sql}`, ...s.params).map((r) => r.detail).join(" | ");
        expect(scopePlan, `scope ${view} ${JSON.stringify(scope)}`).toMatch("categoryId" in scope ? /thread_categories_c/ : /threads_unread_id/);
        expect(scopePlan, `scope ${view} ${JSON.stringify(scope)}`).not.toMatch(/TEMP B-TREE/);
      }
    }
  });
});

describe("migration v12: the quick filters' indexes", () => {
  it("every page filtered by attachments or starred walks its own index in order, without a temporary sort", async () => {
    const { listSql, scopeIdsSql } = await import("./queries");
    const dir = mkdtempSync(join(tmpdir(), "terno-mig12-"));
    dirs.push(dir);
    const db = new Db(nodeSqliteDriver, join(dir, "v12.db"));
    dbs.push(db);
    migrate(db);
    db.exec("ANALYZE");
    for (const [filter, byDate, byId] of [["attachments", "threads_attach", "threads_attach_id"], ["starred", "threads_starred_f", "threads_starred_f_id"]] as const) {
      for (const view of ["inbox", "starred", "sent", "archive", "spam", "trash", "all"] as const) {
        for (const scope of [{}, { accountId: 1 }, { categoryId: 1 }, { accountId: 1, categoryId: 1 }]) {
          // (Sent's pages walk Sent's own order, filtered or not: plan 391's test)
          if (view === "sent") continue;
          const q = listSql({ view, ...scope, filter, limit: 100, cursor: { lastDate: 1, id: 1 } });
          const plan = db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${q.sql}`, ...q.params).map((r) => r.detail).join(" | ");
          expect(plan, `${filter} ${view} ${JSON.stringify(scope)}`).toMatch(new RegExp(`USING (COVERING )?INDEX ${byDate}\\b`));
          expect(plan, `${filter} ${view} ${JSON.stringify(scope)}`).not.toMatch(/TEMP B-TREE/);
          const s = scopeIdsSql({ view, ...scope, filter, after: 0, limit: 500 });
          const scopePlan = db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${s.sql}`, ...s.params).map((r) => r.detail).join(" | ");
          expect(scopePlan, `scope ${filter} ${view} ${JSON.stringify(scope)}`).toMatch("categoryId" in scope ? /thread_categories_c/ : new RegExp(byId));
          expect(scopePlan, `scope ${filter} ${view} ${JSON.stringify(scope)}`).not.toMatch(/TEMP B-TREE/);
        }
      }
    }
  });
});

describe("migration v13: rich drafts", () => {
  it("every v12 draft stays exactly as it was, plain (no HTML), and saves keep working", async () => {
    const { saveDraft } = await import("./repos");
    const dir = mkdtempSync(join(tmpdir(), "terno-mig13-"));
    dirs.push(dir);
    const db = new Db(nodeSqliteDriver, join(dir, "v12.db"));
    dbs.push(db);
    for (const m of MIGRATIONS.filter((m) => m.version <= 12)) db.exec(m.sql);
    db.exec("PRAGMA user_version = 12");
    db.run("INSERT INTO accounts (id, kind, email, display_name, provider_config, created_at) VALUES (1, 'imap', 'yo@x.mx', '', '{}', 0)");
    const text = "Hola,\n\n> citado\n\ttab  y\u00a0nbsp\n";
    db.run("INSERT INTO drafts (id, account_id, format, mode, to_json, cc_json, subject, body_text, quoted_text, include_quote, updated_at) VALUES (1, 1, 2, 'new', '[]', '[]', 'Plano', ?, 'cita', 1, 5)", text);
    const before = db.get<Record<string, unknown>>("SELECT * FROM drafts WHERE id = 1")!;
    expect(migrate(db)).toEqual({ from: 12, to: SCHEMA_VERSION });
    expect(db.get<Record<string, unknown>>("SELECT * FROM drafts WHERE id = 1")).toEqual({ ...before, body_html: "", attachments_json: "[]", generation: "", show_source_context: 0, reply_context_json: null, handoff_json: null, signature_json: null, checks_json: null, send_as: null, forward_excluded_json: null });
    const saved = saveDraft(db, { id: 1, baseRevision: 1, accountId: 1, to: [], cc: [], subject: "Plano", bodyText: "Hola", bodyHtml: "<div><b>Hola</b></div>" }, 6)!;
    expect(saved).toMatchObject({ body_text: "Hola", body_html: "<div><b>Hola</b></div>", revision: 2 });
  });
});

describe("migration v14: people and waiting for your reply (plan 17)", () => {
  const planOf = (db: Db, sql: string, ...params: (number | string | null)[]) => db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, ...params).map((r) => r.detail).join(" | ");

  it("rewrites no row: the facts are NULL until the backfill, which starts from its first phase; an empty mailbox has nothing to do", () => {
    const { db } = legacyMail(13, { threads: 30, seed: 4 });
    const before = db.all<Record<string, unknown>>("SELECT * FROM threads ORDER BY id");
    expect(migrate(db)).toEqual({ from: 13, to: SCHEMA_VERSION });
    const after = db.all<Record<string, unknown>>("SELECT * FROM threads ORDER BY id");
    expect(after).toEqual(before.map((t) => ({ ...t, person: null, waiting_since: null, tab: 0, only_yours: 0, code: null, sent_date: null, newsletter: null, newsletter_from: null })));
    expect(db.get<{ c: number }>("SELECT count(*) AS c FROM messages WHERE is_bulk != 0")!.c).toBe(0);
    expect(db.get<{ c: number }>("SELECT count(*) AS c FROM correspondents")!.c).toBe(0);
    expect(JSON.parse(db.get<{ value_json: string }>("SELECT value_json FROM settings WHERE key = 'facts_backfill'")!.value_json)).toEqual({ phase: "senders", after: 0 });
    const empty = v2();
    migrate(empty);
    expect(JSON.parse(empty.get<{ value_json: string }>("SELECT value_json FROM settings WHERE key = 'facts_backfill'")!.value_json)).toEqual({ phase: "done" });
  });

  it("People and Waiting pages, counts and scopes, the queue, a failed send's lookup and a sender's messages all walk an index (no table scan, no sort of the mailbox)", async () => {
    const { listSql, scopeIdsSql, waitingSql } = await import("./queries");
    const { SENDER_SQL } = await import("./facts");
    const { db } = legacyMail(13, { threads: 200, seed: 5 });
    migrate(db);
    db.exec("ANALYZE");
    for (const filter of ["people", "waiting"] as const) {
      for (const p of [{ view: "inbox" as const }, { view: "all" as const, accountId: 1 }, { view: "trash" as const }]) {
        const page = listSql({ ...p, filter, now: Date.UTC(2026, 9, 22), limit: 100 });
        const plan = planOf(db, page.sql, ...(page.params as number[]));
        expect(plan, `${filter} ${JSON.stringify(p)} page`).toMatch(filter === "people" ? /threads_people\b/ : /threads_waiting\b/);
        expect(plan, `${filter} page`).not.toMatch(/TEMP B-TREE/);
        const scope = scopeIdsSql({ ...p, filter, now: Date.UTC(2026, 9, 22), limit: 500 });
        const scopePlan = planOf(db, scope.sql, ...(scope.params as number[]));
        // people: its id index in key order; waiting: the window's range of its date index (a sort of what waits, Codex R9)
        expect(scopePlan, `${filter} scope`).toMatch(filter === "people" ? /threads_people_id/ : /threads_waiting \(last_date>\?\)/);
        if (filter === "people") expect(scopePlan).not.toMatch(/TEMP B-TREE/);
      }
    }
    const w = waitingSql(Date.UTC(2026, 9, 22));
    expect(planOf(db, `SELECT t.account_id, count(*) FROM threads t INDEXED BY ${w.byDate} WHERE ${w.where} AND t.in_inbox = 1 GROUP BY t.account_id`, ...(w.params as number[]))).toMatch(/threads_waiting \(last_date>\?\)/);
    // the greeting's count: a covering range of the inbox's waiting threads
    expect(planOf(db, "SELECT account_id, count(*) AS c FROM threads INDEXED BY threads_waiting_inbox WHERE in_inbox = 1 AND waiting_since IS NOT NULL AND waiting_since >= ? GROUP BY account_id", 1)).toMatch(/SEARCH threads USING COVERING INDEX threads_waiting_inbox \(waiting_since>\?\)/);
    expect(planOf(db, "SELECT id FROM threads INDEXED BY threads_facts_pending WHERE person IS NULL ORDER BY last_date DESC, id DESC LIMIT 5")).toMatch(/threads_facts_pending/);
    // Codex review 1, #3: a local copy's failed send, without reading every op ever run
    expect(planOf(db, "SELECT 1 FROM ops WHERE kind = 'send' AND state = 'failed' AND json_extract(target_json, '$.messageIds[0]') = ? LIMIT 1", 7)).toMatch(/SEARCH ops USING INDEX ops_failed_sends/);
    // a sender's messages, and their +tagged forms, by ranges of messages_from
    expect(planOf(db, SENDER_SQL.address, "a@x", 0, 10)).toMatch(/messages_from \(from_email=\? AND rowid>\?\)/);
    // the +tagged forms: the cursor's address past its id (both in the seek, Codex review 2 #4), then the next addresses of the range
    expect(planOf(db, SENDER_SQL.address, "a+b@x", 9, 10)).toMatch(/messages_from \(from_email=\? AND rowid>\?\)/);
    expect(planOf(db, SENDER_SQL.range, "a+", "a,", 10)).toMatch(/messages_from \(from_email>\? AND from_email<\?\)/);
    expect(planOf(db, SENDER_SQL.range, "a+", "a,", 10)).not.toMatch(/TEMP B-TREE/);
    // "answered": message_refs probed per account, in one statement
    expect(planOf(db, "SELECT m.id FROM message_refs r JOIN messages m ON m.id = r.message_id WHERE r.account_id IN (SELECT id FROM accounts) AND r.ref = ?", "q@x")).toMatch(/SEARCH r USING PRIMARY KEY \(account_id=\? AND ref=\?\)/);
  });
});

describe("migration v14: what the code actually runs (Codex review 3, #2)", () => {
  it("the greeting's count and a sender job at a late +tagged cursor run statements that seek their indexes", async () => {
    const { waitingCounts } = await import("./queries");
    const { backfillSlice } = await import("./facts");
    const { db } = legacyMail(13, { threads: 200, seed: 6 });
    migrate(db);
    db.exec("ANALYZE");
    db.run("UPDATE settings SET value_json = '{\"phase\":\"done\"}' WHERE key = 'facts_backfill'");
    // plan 278: v83 stamps a mailbox with threads as computed with the older rules; these are current here
    db.run("DELETE FROM settings WHERE key = 'facts_rules'");
    db.run("UPDATE threads SET person = 0");
    // every statement the calls prepare, with dummy values for EXPLAIN
    const seen: string[] = [];
    const prepare = db.prepare.bind(db);
    db.prepare = (sql: string) => {
      seen.push(sql);
      return prepare(sql);
    };
    const planOfRun = (sql: string) => db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, ...Array.from(sql.matchAll(/\?/g), () => 0)).map((r) => r.detail).join(" | ");
    waitingCounts(db, Date.UTC(2026, 9, 22));
    const count = seen.find((s) => /count\(\*\)/.test(s) && /waiting_since/.test(s))!;
    expect(planOfRun(count)).toMatch(/SEARCH threads USING COVERING INDEX threads_waiting_inbox \(waiting_since>\?\)/);
    seen.length = 0;
    db.run("INSERT OR REPLACE INTO settings (key, value_json) VALUES ('facts_senders', ?)", JSON.stringify([{ email: "support@shop.com", stage: 1, from: "support+t1@shop.com", id: 5 }]));
    db.tx(() => backfillSlice(db, 10));
    const senders = seen.filter((s) => /FROM messages WHERE .*from_email [=<>]/.test(s));
    expect(senders.length).toBeGreaterThanOrEqual(2);
    // the cursor's own address is sought with its id in the seek (a row value would read that address's earlier mail)
    expect(senders.some((s) => /messages_from \(from_email=\? AND rowid>\?\)/.test(planOfRun(s)))).toBe(true);
    for (const s of senders) {
      const plan = planOfRun(s);
      expect(plan, s).toMatch(/SEARCH messages USING INDEX messages_from \((from_email=\? AND rowid>\?|from_email>\? AND from_email<\?)\)/);
      expect(plan, s).not.toMatch(/TEMP B-TREE/);
    }
  });
});

describe("scope pages walk an index in key order", () => {
  it("every view, account and category scope pages without a temporary sort", async () => {
    const { scopeIdsSql } = await import("./queries");
    const dir = mkdtempSync(join(tmpdir(), "terno-scopeplan-"));
    dirs.push(dir);
    const db = new Db(nodeSqliteDriver, join(dir, "plan.db"));
    dbs.push(db);
    migrate(db);
    db.exec("ANALYZE");
    for (const p of [
      { view: "all" as const },
      { view: "inbox" as const, accountId: 1 },
      { view: "archive" as const, accountId: 1 },
      { view: "all" as const, categoryId: 1 },
      { view: "inbox" as const, categoryId: 1, accountId: 1 },
    ]) {
      const q = scopeIdsSql({ ...p, after: 0, limit: 500 });
      const plan = db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${q.sql}`, ...q.params).map((r) => r.detail).join(" | ");
      expect(plan, JSON.stringify(p)).not.toMatch(/TEMP B-TREE/);
      if (p.accountId !== undefined && p.categoryId === undefined) expect(plan, JSON.stringify(p)).toMatch(/threads_account_id/);
    }
  });
});


it("migration v15 opens legacy messages with empty Reply-To and preserves their bodies", () => {
  const { db } = legacyMail(14, { threads: 3, seed: 27 });
  const before = db.get<{ id: number; thread_id: number }>("SELECT id, thread_id FROM messages ORDER BY id LIMIT 1")!;
  expect(migrate(db)).toEqual({ from: 14, to: SCHEMA_VERSION });
  const message = getThread(db, before.thread_id)!.messages.find((m) => m.id === before.id)!;
  expect(message.replyTo).toEqual([]);
  expect(message.bodyText).toBeTruthy();
  expect(migrate(db)).toEqual({ from: SCHEMA_VERSION, to: SCHEMA_VERSION });
});

describe("migration v23: durable draft source context", () => {
  it("defaults existing drafts without changing their content or identity and constrains new values", () => {
    const dir = mkdtempSync(join(tmpdir(), "terno-mig23-"));
    dirs.push(dir);
    const db = new Db(nodeSqliteDriver, join(dir, "v22.db"));
    dbs.push(db);
    for (const m of MIGRATIONS.filter((m) => m.version <= 22)) db.exec(m.sql);
    db.exec("PRAGMA user_version = 22");
    db.run("INSERT INTO accounts (id, kind, email, display_name, provider_config, created_at) VALUES (1, 'imap', 'synthetic@example.test', '', '{}', 0)");
    db.run("INSERT INTO drafts (id, generation, account_id, format, mode, to_json, cc_json, subject, body_text, body_html, updated_at) VALUES (1, 'generation', 1, 2, 'reply', '[]', '[]', 'subject', 'exact text', '<b>exact</b>', 5)");
    const before = db.get<Record<string, unknown>>("SELECT * FROM drafts WHERE id = 1")!;
    expect(migrate(db)).toEqual({ from: 22, to: SCHEMA_VERSION });
    expect(db.get("SELECT * FROM drafts WHERE id = 1")).toEqual({ ...before, show_source_context: 0, reply_context_json: null, handoff_json: null, signature_json: null, checks_json: null, send_as: null, forward_excluded_json: null });
    expect(() => db.run("UPDATE drafts SET show_source_context = 2 WHERE id = 1")).toThrow();
    db.run("UPDATE drafts SET show_source_context = 1 WHERE id = 1");
    expect(db.get("SELECT generation, body_text, body_html, show_source_context FROM drafts WHERE id = 1")).toEqual({ generation: "generation", body_text: "exact text", body_html: "<b>exact</b>", show_source_context: 1 });
    expect(migrate(db)).toEqual({ from: SCHEMA_VERSION, to: SCHEMA_VERSION });
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
    expect(() => migrate(db)).toThrow(/newer than this app/);
  });
});

describe("migration v24: an account's own folders (plan 68)", () => {
  it("adds the folder tables, and a Gmail mailbox from before is in its labels after the upgrade's slices (not trash, not spam, user labels only)", () => {
    const dir = mkdtempSync(join(tmpdir(), "terno-mig24-"));
    dirs.push(dir);
    const db = new Db(nodeSqliteDriver, join(dir, "v23.db"));
    dbs.push(db);
    for (const m of MIGRATIONS.filter((m) => m.version <= 23)) db.exec(m.sql);
    db.exec("PRAGMA user_version = 23");
    db.run("INSERT INTO accounts (id, kind, email, display_name, provider_config, created_at) VALUES (1, 'gmail', 'synthetic@example.test', '', '{}', 0)");
    db.run("INSERT INTO threads (id, account_id, last_date, unread_count) VALUES (1, 1, 50, 1), (2, 1, 40, 0), (3, 1, 30, 0)");
    const add = (id: number, thread: number, labels: string | null, trash = 0) =>
      db.run("INSERT INTO messages (id, account_id, thread_id, provider_msg_id, date, gmail_labels, is_trash) VALUES (?, 1, ?, ?, 0, ?, ?)", id, thread, `g${id}`, labels, trash);
    add(1, 1, JSON.stringify(["INBOX", "Label_1", "CATEGORY_UPDATES"]));
    add(2, 2, JSON.stringify(["Label_2"]), 1);
    add(3, 3, "not json");
    expect(migrate(db)).toEqual({ from: 23, to: SCHEMA_VERSION });
    // Codex R13, R14: nothing written in the migration; a message a slice (limit 5) until done, durable between slices
    expect(db.all("SELECT * FROM thread_folders")).toEqual([]);
    expect(rebuildFolders(db, 5)).toEqual({ more: true, touched: [1] });
    expect(db.all("SELECT after_message_id FROM folder_backfill")).toEqual([{ after_message_id: 1 }]);
    for (let r = rebuildFolders(db, 5); r.more; r = rebuildFolders(db, 5));
    expect(db.all("SELECT * FROM folder_backfill")).toEqual([]);
    expect(rebuildFolders(db, 5)).toEqual({ more: false, touched: [] });
    expect(db.all("SELECT thread_id, account_id, folder, last_date, unread FROM thread_folders ORDER BY thread_id")).toEqual([{ thread_id: 1, account_id: 1, folder: "Label_1", last_date: 50, unread: 1 }]);
    expect(db.all("SELECT * FROM folders")).toEqual([]);
  });

  it("Codex R13: a mailbox without Gmail labels has no backfill to run", () => {
    const db = new Db(nodeSqliteDriver, ":memory:");
    dbs.push(db);
    for (const m of MIGRATIONS.filter((m) => m.version <= 23)) db.exec(m.sql);
    db.exec("PRAGMA user_version = 23");
    migrate(db);
    expect(db.all("SELECT * FROM folder_backfill")).toEqual([]);
  });
});

it("upgrades v27 pending and accepted recipient receipts conservatively", () => {
  const db = new Db(nodeSqliteDriver, ":memory:"); dbs.push(db);
  for (const migration of MIGRATIONS.filter((entry) => entry.version <= 27)) db.exec(migration.sql);
  db.exec("PRAGMA user_version = 27"); account(db, { id: 1, kind: "imap", email: "synthetic@example.test", createdAt: 1 });
  for (const [id, state] of [["pending", "pending"], ["accepted", "accepted"]] as const) {
    db.run("INSERT INTO ops(id,seq,account_id,kind,target_json,payload_json,created_at,updated_at) VALUES(?,?,1,'send','{}','{}',1,1)", id, id === "pending" ? 1 : 2);
    db.run("INSERT INTO recipient_receipts(opId,accountId,createdAt,charge,count,parts,state,retired,childOpId,deleteAfter) VALUES(?,1,1,1024,1,1,?,0,NULL,0)", id, state);
  }
  expect(migrate(db)).toEqual({ from: 27, to: SCHEMA_VERSION });
  expect(db.all("SELECT opId,hasRejected FROM recipient_receipts ORDER BY opId")).toEqual([{ opId: "accepted", hasRejected: 1 }, { opId: "pending", hasRejected: 0 }]);
});

describe("migration v35: automatic filters (plan 90)", () => {
  it("marks only SimilarFilters' filters (manual with a learned key) as Terno's; a new one is the user's unless said", () => {
    const db = v2();
    // every step up to v34, then the filters an older app made
    for (const m of MIGRATIONS.filter((m) => m.version > 2 && m.version <= 34)) db.exec(m.sql);
    db.exec("PRAGMA user_version = 34");
    const rule = JSON.stringify({ match: "all", conditions: [{ field: "from", op: "equals", value: "a@b.com" }], actions: [{ type: "spam" }] });
    const insert = (name: string, source: string, key: string | null) => db.run("INSERT INTO filters (name, enabled, source, rule_json, learned_key, created_at) VALUES (?, 1, ?, ?, ?, 0)", name, source, rule, key);
    insert("spam sweep", "manual", "sender:a@b.com:spam");
    insert("mine", "manual", null);
    insert("learned", "learned", "sender:a@b.com:archive");
    expect(migrate(db)).toEqual({ from: 34, to: SCHEMA_VERSION });
    expect(db.all<{ name: string; auto: number }>("SELECT name, auto FROM filters ORDER BY id")).toEqual([
      { name: "spam sweep", auto: 1 },
      { name: "mine", auto: 0 },
      { name: "learned", auto: 0 },
    ]);
    expect(() => db.run("UPDATE filters SET auto = 2")).toThrow();
  });
});

describe("migration v37: Gmail tabs (plan 86)", () => {
  it("adds the columns without rewriting a row, and marks the backfill only for a mailbox with a Gmail account", () => {
    const { db } = legacyMail(36, { threads: 10, seed: 6 });
    const before = db.all<Record<string, unknown>>("SELECT * FROM threads ORDER BY id");
    expect(migrate(db)).toEqual({ from: 36, to: SCHEMA_VERSION });
    expect(db.all<Record<string, unknown>>("SELECT * FROM threads ORDER BY id")).toEqual(before.map((t) => ({ ...t, tab: 0, only_yours: 0, code: null, sent_date: null, newsletter: null, newsletter_from: null })));
    expect(db.get<{ c: number }>("SELECT count(*) AS c FROM messages WHERE category IS NOT NULL")!.c).toBe(0);
    expect(db.get("SELECT 1 FROM settings WHERE key = 'tabs_backfill'")).toBeUndefined();
    const gmail = legacyMail(36, { threads: 2, seed: 7 }).db;
    gmail.run("UPDATE accounts SET kind = 'gmail'");
    migrate(gmail);
    expect(JSON.parse(gmail.get<{ value_json: string }>("SELECT value_json FROM settings WHERE key = 'tabs_backfill'")!.value_json)).toEqual({ phase: "messages", after: 0 });
  });
});

describe("migration v57: an ask (plan 204, after the third panel round)", () => {
  it("admits `ask`, keeping every row with its id and revision, the indexes, and the ids' high mark (a pruned id isn't reused)", () => {
    const { db } = legacyMail(56, { threads: 3, seed: 8 });
    const thread = db.get<{ id: number }>("SELECT id FROM threads ORDER BY id LIMIT 1")!.id;
    const insert = (id: number | null, kind: string, revision = 0, state = "open") =>
      db.run(
        `INSERT INTO dated_items (id, thread_id, message_id, item, kind, text, quote, sender_key, due_day, due_at, timed, dated, act_at, deferred_until, arrived_at, state, closed_reason, closed_at, from_scan, revision, model, provider, prompt_version, created_at)
         VALUES (?, ?, ?, 0, ?, 'Pay', 'due', 'a@b.mx', '2026-11-20', 5, 0, 1, 4, NULL, 3, ?, NULL, NULL, 0, ?, 'm', 'p', 4, 2)`,
        id, thread, id ?? 100, kind, state, revision,
      );
    insert(1, "pay", 2);
    insert(2, "respond", 0, "done");
    insert(3, "event", 1);
    db.run("DELETE FROM dated_items WHERE id = 3");
    expect(() => insert(4, "ask")).toThrow(/CHECK/);
    const before = db.all<Record<string, unknown>>("SELECT * FROM dated_items ORDER BY id");
    expect(migrate(db)).toEqual({ from: 56, to: SCHEMA_VERSION });
    // v61's columns at their defaults (plan 210, iteration 2)
    expect(db.all<Record<string, unknown>>("SELECT * FROM dated_items ORDER BY id")).toEqual(before.map((r) => ({ ...r, early: 0, same_as: null, detail_of: null, lapses: 0, ...DATED_IT4 })));
    expect(db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'dated_items' AND sql IS NOT NULL ORDER BY name").map((r) => r.name)).toEqual(["dated_closed", "dated_decided", "dated_open", "dated_same", "dated_sender", "dated_thread"]);
    expect(db.get("SELECT name FROM sqlite_master WHERE name = 'dated_items_v57'")).toBeUndefined();
    // an ask now; the next id is past the pruned one, as before the upgrade
    insert(null, "ask");
    expect(db.get<{ id: number; kind: string }>("SELECT id, kind FROM dated_items WHERE message_id = 100")).toEqual({ id: 4, kind: "ask" });
    expect(() => insert(null, "chore")).toThrow(/CHECK/);
  });
});

describe("migration v58: a promise's Later (plan 204, the fifth panel round)", () => {
  it("adds a nullable deferral to follow-ups, every row kept as it was (no backfill)", () => {
    const { db } = legacyMail(57, { threads: 2, seed: 9 });
    const thread = db.get<{ id: number }>("SELECT id FROM threads ORDER BY id LIMIT 1")!.id;
    db.run(
      `INSERT INTO followups (thread_id, message_id, item, kind, text, sent_at, due_at, dated, state, revision, created_at)
       VALUES (?, 1, 0, 'promise', 'send the deck', 1, 5, 1, 'open', 3, 2)`,
      thread,
    );
    const before = db.all<Record<string, unknown>>("SELECT * FROM followups ORDER BY id");
    expect(before).toHaveLength(1);
    expect(migrate(db)).toEqual({ from: 57, to: SCHEMA_VERSION });
    expect(db.all<Record<string, unknown>>("SELECT * FROM followups ORDER BY id")).toEqual(before.map((r) => ({ ...r, deferred_until: null, same_as: null, broken_due_at: null, timed: 0, answers: null, ...FOLLOWUPS_IT4 })));
    expect(db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'followups' AND sql IS NOT NULL ORDER BY name").map((r) => r.name)).toEqual(["followups_active", "followups_answers", "followups_closed", "followups_decided", "followups_owed", "followups_same", "followups_thread", "followups_top"]);
  });
});

describe("migration v61: What matters' items (plan 210, iteration 2)", () => {
  it("adds duplicates, details, early, a broken promise's day and a promise's time at their defaults, every row kept, and drops v59's per-thread closing indexes (shape only)", () => {
    const { db } = legacyMail(60, { threads: 2, seed: 10 });
    const thread = db.get<{ id: number }>("SELECT id FROM threads ORDER BY id LIMIT 1")!.id;
    db.run(
      `INSERT INTO dated_items (thread_id, message_id, item, kind, text, quote, sender_key, due_day, due_at, timed, dated, act_at, arrived_at, state, revision, created_at)
       VALUES (?, 1, 0, 'respond', 'Send the form', 'send the form', 'a@b.mx', '2026-11-30', 5, 0, 1, 4, 3, 'open', 2, 2)`,
      thread,
    );
    db.run(
      `INSERT INTO followups (thread_id, message_id, item, kind, text, sent_at, due_at, dated, deferred_until, state, revision, created_at)
       VALUES (?, 2, 0, 'promise', 'call Marcus at 4:00 PM', 1, 5, 1, NULL, 'open', 3, 2)`,
      thread,
    );
    const dated = db.all<Record<string, unknown>>("SELECT * FROM dated_items ORDER BY id");
    const followups = db.all<Record<string, unknown>>("SELECT * FROM followups ORDER BY id");
    expect(migrate(db)).toEqual({ from: 60, to: SCHEMA_VERSION });
    expect(db.all<Record<string, unknown>>("SELECT * FROM dated_items ORDER BY id")).toEqual(dated.map((r) => ({ ...r, early: 0, same_as: null, detail_of: null, lapses: 0, ...DATED_IT4 })));
    expect(db.all<Record<string, unknown>>("SELECT * FROM followups ORDER BY id")).toEqual(followups.map((r) => ({ ...r, same_as: null, broken_due_at: null, timed: 0, answers: null, ...FOLLOWUPS_IT4 })));
    // `same_as` by index, only where it's set
    expect(db.get<{ sql: string }>("SELECT sql FROM sqlite_master WHERE name = 'dated_same'")!.sql).toMatch(/WHERE same_as IS NOT NULL/);
    expect(db.get<{ sql: string }>("SELECT sql FROM sqlite_master WHERE name = 'followups_same'")!.sql).toMatch(/WHERE same_as IS NOT NULL/);
    expect(db.all<{ detail: string }>("EXPLAIN QUERY PLAN SELECT id FROM dated_items WHERE same_as IN ('dated:1')").map((r) => r.detail).join(" ")).toMatch(/dated_same/);
    // a line per closed item now: no conversation's newest closing is read
    for (const name of ["dated_closed_thread", "followups_closed_thread"]) expect(db.get("SELECT 1 FROM sqlite_master WHERE name = ?", name)).toBeUndefined();
    for (const name of ["dated_closed", "followups_closed"]) expect(db.get("SELECT 1 FROM sqlite_master WHERE name = ?", name)).toBeDefined();
  });
});

describe("migration v62: a promise answers a request (plan 210, iteration 3)", () => {
  it("adds a promise's request and a confirmed send's mark at their defaults, every row kept (no backfill: an old send isn't an answer), and finds a request's promises by index", () => {
    const { db } = legacyMail(61, { threads: 2, seed: 11 });
    const m = db.get<{ id: number; thread_id: number }>("SELECT id, thread_id FROM messages ORDER BY id LIMIT 1")!;
    db.run(
      `INSERT INTO followups (thread_id, message_id, item, kind, text, sent_at, due_at, dated, state, revision, created_at)
       VALUES (?, 2, 0, 'promise', 'send the slip', 1, 5, 1, 'open', 3, 2)`,
      m.thread_id,
    );
    db.run("INSERT INTO ai_sent_mail (message_id, thread_id, sent_at, queued_at, source) VALUES (?, ?, 1, 2, 'live')", m.id, m.thread_id);
    const followups = db.all<Record<string, unknown>>("SELECT * FROM followups ORDER BY id");
    const marks = db.all<Record<string, unknown>>("SELECT * FROM ai_sent_mail ORDER BY message_id");
    expect(migrate(db)).toEqual({ from: 61, to: SCHEMA_VERSION });
    expect(db.all<Record<string, unknown>>("SELECT * FROM followups ORDER BY id")).toEqual(followups.map((r) => ({ ...r, answers: null, ...FOLLOWUPS_IT4 })));
    expect(db.all<Record<string, unknown>>("SELECT * FROM ai_sent_mail ORDER BY message_id")).toEqual(marks.map((r) => ({ ...r, confirmed: 0 })));
    expect(db.get<{ sql: string }>("SELECT sql FROM sqlite_master WHERE name = 'followups_answers'")!.sql).toMatch(/WHERE answers IS NOT NULL/);
    expect(db.all<{ detail: string }>("EXPLAIN QUERY PLAN SELECT id FROM followups WHERE answers = 7").map((r) => r.detail).join(" ")).toMatch(/followups_answers/);
  });
});

describe("migration v63: an item that lapses unless renewed (plan 210, iteration 3)", () => {
  it("adds the fact at its default, off, every row kept as it was (shape only, no backfill)", () => {
    const { db } = legacyMail(61, { threads: 2, seed: 11 });
    const thread = db.get<{ id: number }>("SELECT id FROM threads ORDER BY id LIMIT 1")!.id;
    db.run(
      `INSERT INTO dated_items (thread_id, message_id, item, kind, text, quote, sender_key, due_day, due_at, timed, dated, act_at, arrived_at, state, revision, created_at)
       VALUES (?, 1, 0, 'renew', 'Renew the domain', 'renew before it expires', 'a@b.mx', '2026-12-07', 5, 0, 1, 4, 3, 'open', 2, 2)`,
      thread,
    );
    const before = db.all<Record<string, unknown>>("SELECT * FROM dated_items ORDER BY id");
    expect(migrate(db)).toEqual({ from: 61, to: SCHEMA_VERSION });
    expect(db.all<Record<string, unknown>>("SELECT * FROM dated_items ORDER BY id")).toEqual(before.map((r) => ({ ...r, lapses: 0, ...DATED_IT4 })));
  });
});

describe("migration v64: a confirmed send stays yours for certain (plan 210, iteration 3, Codex code review)", () => {
  it("adds the fact at its default, not confirmed, every message kept as it was (shape only, no backfill)", () => {
    const { db } = legacyMail(63, { threads: 2, seed: 11 });
    const before = db.all<Record<string, unknown>>("SELECT * FROM messages ORDER BY id");
    expect(before.length).toBeGreaterThan(0);
    expect(migrate(db)).toEqual({ from: 63, to: SCHEMA_VERSION });
    // (and v79's code: a statement from before the migration read the old columns until plan 267 reset them)
    expect(db.all<Record<string, unknown>>("SELECT * FROM messages ORDER BY id")).toEqual(before.map((r) => ({ ...r, sent_confirmed: 0, code: null, from_email_norm: null })));
  });
});

describe("migration v68: Change… (plan 210, iteration 4)", () => {
  it("adds the user's schedule, its change and a mail's proposal, all null, every item and promise kept as it was (shape only)", () => {
    const { db } = legacyMail(67, { threads: 2, seed: 12 });
    const thread = db.get<{ id: number }>("SELECT id FROM threads ORDER BY id LIMIT 1")!.id;
    db.run(
      `INSERT INTO dated_items (thread_id, message_id, item, kind, text, quote, sender_key, due_day, due_at, timed, dated, act_at, arrived_at, state, revision, created_at)
       VALUES (?, 1, 0, 'pay', 'Pay the bill', 'due Friday', 'a@b.mx', '2026-12-04', 5, 0, 1, 4, 3, 'open', 2, 2)`,
      thread,
    );
    db.run(
      `INSERT INTO followups (thread_id, message_id, item, kind, text, sent_at, due_at, dated, state, inbox_state, revision, created_at)
       VALUES (?, 1, 0, 'promise', 'send the script', 1, 5, 1, 'open', 'none', 3, 1)`,
      thread,
    );
    const dated = db.all<Record<string, unknown>>("SELECT * FROM dated_items ORDER BY id");
    const followups = db.all<Record<string, unknown>>("SELECT * FROM followups ORDER BY id");
    expect(migrate(db)).toEqual({ from: 67, to: SCHEMA_VERSION });
    expect(db.all<Record<string, unknown>>("SELECT * FROM dated_items ORDER BY id")).toEqual(dated.map((r) => ({ ...r, ...addedSince(67, "dated") })));
    expect(db.all<Record<string, unknown>>("SELECT * FROM followups ORDER BY id")).toEqual(followups.map((r) => ({ ...r, ...addedSince(67, "followups") })));
  });
});

describe("migration v70: Hand to… (plan 210, iteration 4)", () => {
  it("adds a draft's hand-off and an item's recipient at none, every draft, item and promise kept as it was (shape only)", () => {
    const { db } = legacyMail(69, { threads: 2, seed: 12 });
    const thread = db.get<{ id: number }>("SELECT id FROM threads ORDER BY id LIMIT 1")!.id;
    db.run("INSERT INTO drafts (id, generation, account_id, thread_id, mode, to_json, cc_json, bcc_json, subject, body_text, body_html, attachments_json, quoted_text, include_quote, format, revision, updated_at) VALUES (1, 'g', 1, NULL, 'forward', '[]', '[]', '[]', 'Fwd', 'hi', '', '[]', '', 0, 2, 3, 4)");
    db.run(
      `INSERT INTO dated_items (thread_id, message_id, item, kind, text, quote, sender_key, due_day, due_at, timed, dated, act_at, arrived_at, state, revision, created_at)
       VALUES (?, 1, 0, 'respond', 'Sign the form', 'sign it', 'a@b.mx', '2026-12-07', 5, 0, 1, 4, 3, 'open', 2, 2)`,
      thread,
    );
    db.run(`INSERT INTO followups (thread_id, message_id, item, kind, text, sent_at, due_at, dated, state, revision, created_at) VALUES (?, 2, 0, 'promise', 'send the slip', 1, 5, 1, 'open', 3, 2)`, thread);
    const drafts = db.all<Record<string, unknown>>("SELECT * FROM drafts ORDER BY id");
    const dated = db.all<Record<string, unknown>>("SELECT * FROM dated_items ORDER BY id");
    const followups = db.all<Record<string, unknown>>("SELECT * FROM followups ORDER BY id");
    expect(migrate(db)).toEqual({ from: 69, to: SCHEMA_VERSION });
    expect(db.all<Record<string, unknown>>("SELECT * FROM drafts ORDER BY id")).toEqual(drafts.map((r) => ({ ...r, ...addedSince(69, "drafts") })));
    expect(db.all<Record<string, unknown>>("SELECT * FROM dated_items ORDER BY id")).toEqual(dated.map((r) => ({ ...r, ...addedSince(69, "dated") })));
    expect(db.all<Record<string, unknown>>("SELECT * FROM followups ORDER BY id")).toEqual(followups.map((r) => ({ ...r, ...addedSince(69, "followups") })));
  });
});

describe("migration v71: a part of the day (plan 210, iteration 5)", () => {
  it("adds the part at none, every item and promise kept as it was, for the whole day (shape only, no backfill)", () => {
    const { db } = legacyMail(70, { threads: 2, seed: 12 });
    const thread = db.get<{ id: number }>("SELECT id FROM threads ORDER BY id LIMIT 1")!.id;
    db.run(
      `INSERT INTO dated_items (thread_id, message_id, item, kind, text, quote, sender_key, due_day, due_at, timed, dated, act_at, arrived_at, state, revision, created_at)
       VALUES (?, 1, 0, 'respond', 'Send Kai notes', 'by saturday morning', 'a@b.mx', '2026-12-05', 5, 0, 1, 4, 3, 'open', 2, 2)`,
      thread,
    );
    db.run(`INSERT INTO followups (thread_id, message_id, item, kind, text, sent_at, due_at, dated, timed, state, revision, created_at) VALUES (?, 2, 0, 'promise', 'bring the cupcakes by 12:00 PM', 1, 5, 1, 1, 'open', 3, 2)`, thread);
    const dated = db.all<Record<string, unknown>>("SELECT * FROM dated_items ORDER BY id");
    const followups = db.all<Record<string, unknown>>("SELECT * FROM followups ORDER BY id");
    expect(migrate(db)).toEqual({ from: 70, to: SCHEMA_VERSION });
    expect(db.all<Record<string, unknown>>("SELECT * FROM dated_items ORDER BY id")).toEqual(dated.map((r) => ({ ...r, ...addedSince(70, "dated") })));
    expect(db.all<Record<string, unknown>>("SELECT * FROM followups ORDER BY id")).toEqual(followups.map((r) => ({ ...r, ...addedSince(70, "followups") })));
    expect(addedSince(70, "dated")).toEqual({ part_of_day: null, born_text: null, born_day: null });
  });
});

describe("migration v75: Remove on a conversation waiting on you (plan 216)", () => {
  it("rebuilds the table with v74's records as they were, takes a removed one, keeps its indexes and its cascade (shape only)", () => {
    const { db } = legacyMail(74, { threads: 3, seed: 19 });
    const [a, b, c] = db.all<{ id: number }>("SELECT id FROM messages ORDER BY id LIMIT 3").map((r) => r.id) as [number, number, number];
    db.run("INSERT INTO waiting_acts (message_id, state, until, at, rev, who, subject, wrote) VALUES (?, 'later', 9, 1, 2, 'Ana', 'Q3', 1)", a);
    db.run("INSERT INTO waiting_acts (message_id, state, until, at, rev, who, subject, wrote) VALUES (?, 'done', NULL, 3, 1, 'Bea', 'Offsite', 0)", b);
    expect(() => db.run("INSERT INTO waiting_acts (message_id, state, at, rev) VALUES (?, 'removed', 1, 1)", c)).toThrow();
    const before = db.all<Record<string, unknown>>("SELECT * FROM waiting_acts ORDER BY message_id");
    const threads = db.all<Record<string, unknown>>("SELECT * FROM threads ORDER BY id");
    expect(migrate(db)).toEqual({ from: 74, to: SCHEMA_VERSION });
    expect(db.all<Record<string, unknown>>("SELECT * FROM waiting_acts ORDER BY message_id")).toEqual(before);
    expect(db.all<Record<string, unknown>>("SELECT * FROM threads ORDER BY id")).toEqual(threads.map((t) => ({ ...t, only_yours: 0, code: null, sent_date: null, newsletter: null, newsletter_from: null })));
    expect(db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'waiting_acts' AND sql IS NOT NULL ORDER BY name").map((r) => r.name)).toEqual(["waiting_acts_done", "waiting_acts_later", "waiting_acts_removed"]);
    db.run("INSERT INTO waiting_acts (message_id, state, at, rev) VALUES (?, 'removed', 1, 1)", c);
    expect(() => db.run("UPDATE waiting_acts SET state = 'gone' WHERE message_id = ?", c)).toThrow();
    expect(db.get<{ n: number }>("SELECT count(*) AS n FROM waiting_acts INDEXED BY waiting_acts_removed WHERE state = 'removed'")!.n).toBe(1);
    db.run("DELETE FROM messages WHERE id = ?", c);
    expect(db.all<{ message_id: number }>("SELECT message_id FROM waiting_acts ORDER BY message_id").map((r) => r.message_id)).toEqual([a, b]);
  });
});

describe("migration v85: their promises to you (plan 280)", () => {
  it("rebuilds follow-ups without the kind's list: every row with its id and revision, every index by name, the ids' high mark; a promise of theirs goes in", () => {
    const { db } = legacyMail(84, { threads: 3, seed: 41 });
    const thread = db.get<{ id: number }>("SELECT id FROM threads ORDER BY id LIMIT 1")!.id;
    const insert = (id: number | null, kind: string, state = "open", revision = 0) =>
      db.run(
        `INSERT INTO followups (id, thread_id, message_id, item, kind, text, quote, person_name, person_email, sent_at, due_at, dated, state, inbox_state, revision, created_at, deferred_until, same_as, timed, answers, part_of_day)
         VALUES (?, ?, ?, 0, ?, 'send the deck', 'I''ll send it', 'Ana', 'ana@x.mx', 1, 5, 1, ?, 'onTop', ?, 2, 7, 'promise:9', 1, 4, 'morning')`,
        id, thread, id ?? 100, kind, state, revision,
      );
    insert(1, "promise", "due", 3);
    insert(2, "awaiting", "done", 1);
    insert(3, "promise");
    db.run("DELETE FROM followups WHERE id = 3");
    expect(() => insert(4, "theirs")).toThrow(/CHECK/);
    const before = db.all<Record<string, unknown>>("SELECT * FROM followups ORDER BY id");
    expect(migrate(db)).toEqual({ from: 84, to: SCHEMA_VERSION });
    expect(db.all<Record<string, unknown>>("SELECT * FROM followups ORDER BY id")).toEqual(before.map((r) => ({ ...r, ...addedSince(84, "followups") })));
    expect(db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'followups' AND sql IS NOT NULL ORDER BY name").map((r) => r.name))
      .toEqual(["followups_active", "followups_answers", "followups_closed", "followups_decided", "followups_owed", "followups_same", "followups_thread", "followups_top"]);
    expect(db.get("SELECT name FROM sqlite_master WHERE name = 'followups_v85'")).toBeUndefined();
    // a promise of theirs now; the next id is past the pruned one, as before the upgrade
    insert(null, "theirs");
    expect(db.get<{ id: number; kind: string; firm: number }>("SELECT id, kind, firm FROM followups WHERE message_id = 100")).toEqual({ id: 4, kind: "theirs", firm: 1 });
    // a state's list stays (it's behaviour)
    expect(() => insert(null, "theirs", "lost")).toThrow(/CHECK/);
    // the marker of received mail, and its cascade with the message
    const message = db.get<{ id: number }>("SELECT id FROM messages ORDER BY id LIMIT 1")!.id;
    db.run("INSERT INTO ai_owed_mail (message_id, thread_id, sender_key, arrived_at, queued_at, source) VALUES (?, ?, 'ana@x.mx', 1, 2, 'live')", message, thread);
    db.exec("PRAGMA foreign_keys = ON");
    db.run("DELETE FROM messages WHERE id = ?", message);
    expect(db.get("SELECT 1 FROM ai_owed_mail")).toBeUndefined();
  });
});

describe("migration v81: accounts and the owner take any provider (plan 259)", () => {
  it("rebuilds accounts and owner without their lists, every row and every reference to them kept; foreign keys are on again after", () => {
    const { db } = legacyMail(80, { threads: 4, seed: 29 });
    db.run("INSERT INTO accounts (id, kind, email, display_name, provider_config, created_at) VALUES (2, 'gmail', 'g@x.mx', 'G', '{\"googleSubject\":\"s\"}', 5)");
    db.run("INSERT OR REPLACE INTO owner (id, user_id, email, display_name, provider, verified_by, evidence_json, verified_at, account_id, created_at, updated_at) VALUES (1, 'u', 'g@x.mx', 'G', 'gmail', 'google_oauth', '{}', 1, 2, 1, 1)");
    expect(() => db.run("INSERT INTO accounts (id, kind, email, created_at) VALUES (3, 'outlook', 'o@x.mx', 0)")).toThrow();
    const children = db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND sql LIKE '%REFERENCES accounts%' ORDER BY name").map((r) => r.name);
    expect(children.length).toBeGreaterThan(20);
    const snapshot = () => ({
      accounts: db.all<Record<string, unknown>>("SELECT * FROM accounts ORDER BY id"),
      owner: db.all<Record<string, unknown>>("SELECT * FROM owner"),
      counts: children.map((t) => [t, db.get<{ n: number }>(`SELECT count(*) AS n FROM ${t}`)!.n]),
    });
    const before = snapshot();
    expect(before.counts.find(([t]) => t === "messages")![1]).toBeGreaterThan(0);
    db.exec("PRAGMA foreign_keys = ON");
    expect(migrate(db)).toEqual({ from: 80, to: SCHEMA_VERSION });
    expect(snapshot()).toEqual({ ...before, accounts: before.accounts.map((a) => ({ ...a, native_senders: null })) });
    expect(db.get<{ foreign_keys: number }>("PRAGMA foreign_keys")!.foreign_keys).toBe(1);
    expect(db.all("PRAGMA foreign_key_check")).toEqual([]);
    expect(db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'accounts' ORDER BY name").map((r) => r.name))
      .toEqual(["body_fact_accounts_delete", "body_fact_accounts_insert", "body_fact_accounts_update"]);
    // a third provider goes in, the owner can be of it, and the triggers and cascades still hold
    const epoch = () => db.get<{ epoch: string }>("SELECT epoch FROM body_protocol WHERE id = 1")?.epoch;
    const was = epoch();
    db.run("INSERT INTO accounts (id, kind, email, created_at) VALUES (3, 'outlook', 'o@x.mx', 0)");
    if (was !== undefined) expect(epoch()).not.toBe(was);
    db.run("UPDATE owner SET provider = 'outlook', verified_by = 'microsoft_oauth', account_id = 3");
    db.run("DELETE FROM accounts WHERE id = 3");
    expect(db.get<{ account_id: number | null }>("SELECT account_id FROM owner")!.account_id).toBeNull();
    db.run("DELETE FROM accounts WHERE id = 1");
    expect(db.get<{ n: number }>("SELECT count(*) AS n FROM messages")!.n).toBe(0);
    expect(db.get<{ n: number }>("SELECT count(*) AS n FROM threads")!.n).toBe(0);
  });

  it("review round 3: checks only the rebuilt tables' references: an old orphan elsewhere never stops it, an owner left without its account does", () => {
    const { db } = legacyMail(80, { threads: 2, seed: 31 });
    // an orphan in a table the step doesn't touch (written with the keys off, as an old bug might have)
    db.exec("PRAGMA foreign_keys = OFF");
    db.run("INSERT INTO message_refs (account_id, ref, message_id) VALUES (1, 'lost@x', 987654)");
    expect(db.all("PRAGMA foreign_key_check(message_refs)")).not.toEqual([]);
    db.exec("PRAGMA foreign_keys = ON");
    expect(migrate(db)).toEqual({ from: 80, to: SCHEMA_VERSION });
    const { db: other } = legacyMail(80, { threads: 2, seed: 37 });
    other.exec("PRAGMA foreign_keys = OFF");
    other.run("INSERT OR REPLACE INTO owner (id, user_id, email, display_name, provider, verified_by, evidence_json, verified_at, account_id, created_at, updated_at) VALUES (1, 'u', 'g@x.mx', 'G', 'gmail', 'google_oauth', '{}', 1, 42, 1, 1)");
    other.exec("PRAGMA foreign_keys = ON");
    expect(() => migrate(other)).toThrow(/v?81|owner/);
    expect(other.get<{ user_version: number }>("PRAGMA user_version")!.user_version).toBe(80);
  });
});

describe("migration v80: message repairs take any reason, and say which message (plan 267)", () => {
  it("copies every repair unchanged, keeps the usage counts, the cascades and the location triggers; a new reason goes in, an unknown state doesn't", () => {
    const { db } = legacyMail(79, { threads: 3, seed: 23 });
    db.run("INSERT INTO accounts (id, kind, email, display_name, provider_config, created_at) VALUES (2, 'gmail', 'g@x.mx', '', '{}', 0)");
    const [a, b, c] = db.all<{ id: number }>("SELECT id FROM messages ORDER BY id LIMIT 3").map((r) => r.id);
    for (const [m, uid] of [[a!, 7], [b!, 8], [c!, 9]] as const) db.run("INSERT INTO message_locations (message_id, account_id, mailbox, uidvalidity, uid) VALUES (?, 1, 'INBOX', 5, ?)", m, uid);
    const imap = (m: number, uid: number) => JSON.stringify(["imap", m, "INBOX", 5, uid]);
    const repair = (account: number, key: string, message: number | null, locator: string, reason: string, state: string, revision: number, bytes: number) =>
      db.run("INSERT INTO capture_repairs (account_id, key, message_id, locator, reason, state, revision, bytes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", account, key, message, locator, reason, state, revision, bytes);
    // written as v79 wrote them: its triggers count the usage
    repair(1, imap(a!, 7), a!, JSON.stringify({ kind: "imap", messageId: a, mailbox: "INBOX", uidvalidity: 5, uid: 7 }), "mime-depth", "blocked", 0, 120);
    repair(1, imap(b!, 8), b!, JSON.stringify({ kind: "imap", messageId: b, mailbox: "INBOX", uidvalidity: 5, uid: 8 }), "mime-parts", "pending", 3, 130);
    repair(1, imap(c!, 9), c!, JSON.stringify({ kind: "imap", messageId: c, mailbox: "INBOX", uidvalidity: 5, uid: 9 }), "mime-parts", "blocked", 1, 140);
    repair(2, JSON.stringify(["gmail", "g1"]), null, JSON.stringify({ kind: "gmail", providerId: "g1" }), "mime-parts", "blocked", 0, 90);
    expect(() => repair(2, JSON.stringify(["gmail", "g2"]), null, "{}", "mime-headers", "blocked", 0, 1)).toThrow();
    const rows = db.all<Record<string, unknown>>("SELECT * FROM capture_repairs ORDER BY account_id, key");
    const usage = () => db.all<Record<string, unknown>>("SELECT * FROM capture_repair_usage ORDER BY account_id");
    const counted = usage();
    expect(counted).toEqual([{ account_id: 1, count: 3, bytes: 390 }, { account_id: 2, count: 1, bytes: 90 }]);
    db.exec("PRAGMA foreign_keys = ON");
    expect(migrate(db)).toEqual({ from: 79, to: SCHEMA_VERSION });
    expect(db.all<Record<string, unknown>>("SELECT * FROM capture_repairs ORDER BY account_id, key")).toEqual(rows.map((r) => ({ ...r, detail: null })));
    expect(usage()).toEqual(counted);
    expect(db.all("PRAGMA foreign_key_check")).toEqual([]);
    expect(db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type IN ('index', 'trigger') AND sql LIKE '%capture_repairs%' ORDER BY name").map((r) => r.name))
      .toEqual(["capture_repair_added", "capture_repair_changed", "capture_repair_location_changed", "capture_repair_location_removed", "capture_repair_message", "capture_repair_removed", "capture_repair_state"]);
    // any reason now (the store checks them); the state's list stays
    repair(2, JSON.stringify(["gmail", "g2"]), null, JSON.stringify({ kind: "gmail", providerId: "g2" }), "mime-headers", "blocked", 0, 50);
    expect(() => repair(2, JSON.stringify(["gmail", "g3"]), null, "{}", "mime-parts", "gone", 0, 1)).toThrow();
    db.run("UPDATE capture_repairs SET bytes = 70, detail = '{\"subject\":\"Hi\"}' WHERE account_id = 2 AND key = ?", JSON.stringify(["gmail", "g2"]));
    expect(usage()).toEqual([{ account_id: 1, count: 3, bytes: 390 }, { account_id: 2, count: 2, bytes: 160 }]);
    // the location triggers: a uid change and a removed location take their repair; a removed message its own
    db.run("UPDATE message_locations SET uid = 70 WHERE message_id = ?", a!);
    db.run("DELETE FROM message_locations WHERE message_id = ?", b!);
    db.run("DELETE FROM messages WHERE id = ?", c!);
    expect(db.all("SELECT * FROM capture_repairs WHERE account_id = 1")).toEqual([]);
    expect(usage()).toEqual([{ account_id: 1, count: 0, bytes: 0 }, { account_id: 2, count: 2, bytes: 160 }]);
    db.run("DELETE FROM accounts WHERE id = 2");
    expect(db.all("SELECT * FROM capture_repairs")).toEqual([]);
    // both foreign keys as v36 had them (a message's own cascade, without a location trigger to stand in for it)
    expect(db.all<{ table: string; from: string; on_delete: string }>("SELECT \"table\", \"from\", on_delete FROM pragma_foreign_key_list('capture_repairs') ORDER BY \"from\""))
      .toEqual([{ table: "accounts", from: "account_id", on_delete: "CASCADE" }, { table: "messages", from: "message_id", on_delete: "CASCADE" }]);
    const d = db.get<{ id: number }>("SELECT id FROM messages ORDER BY id LIMIT 1")!.id;
    repair(1, JSON.stringify(["gmail-like", d]), d!, "{}", "mime-depth", "blocked", 0, 5);
    db.run("DELETE FROM messages WHERE id = ?", d!);
    expect(db.all("SELECT * FROM capture_repairs")).toEqual([]);
  });
});

describe("migration v77: What matters in your words (plan 249)", () => {
  it("adds three empty tables with their indexes, every thread, message, dated item and setting kept as it was; a mark goes with its message and an item with its thread", () => {
    const { db } = legacyMail(76, { threads: 3, seed: 19 });
    const [first, second] = db.all<{ id: number; thread_id: number; date: number }>("SELECT id, thread_id, date FROM messages ORDER BY id LIMIT 2");
    db.run("INSERT INTO settings (key, value_json) VALUES ('theme', '\"dark\"')");
    db.run("INSERT INTO dated_items (thread_id, message_id, item, kind, text, quote, sender_key, due_day, due_at, act_at, arrived_at, state, created_at) VALUES (?, ?, 0, 'pay', 'Pay', 'due', 'a@x.mx', '2026-11-30', 9, 8, 7, 'open', 6)", first!.thread_id, first!.id);
    const kept = () => ["threads", "messages", "dated_items", "settings"].map((t) => db.all<Record<string, unknown>>(`SELECT * FROM ${t} ORDER BY 1`));
    const before = kept();
    expect(migrate(db)).toEqual({ from: 76, to: SCHEMA_VERSION });
    // every row as it was, with the columns later steps add (v78's only_yours, v79's codes) at their defaults, and v83's stamp
    // of the rules a mailbox with threads was computed with (plan 278)
    const [threads, messages, items, settings] = before;
    const maxId = Math.max(...messages!.map((m) => Number(m.id)));
    const stamped = [...settings!, { key: "facts_rules", value_json: "1" }, { key: "plan546_legacy_max_id", value_json: String(maxId) }].sort((a, b) => (String(a.key) < String(b.key) ? -1 : 1));
    expect(kept()).toEqual([threads!.map((t) => ({ ...t, only_yours: 0, code: null, sent_date: null, newsletter: null, newsletter_from: null })), messages!.map((m) => ({ ...m, code: null, from_email_norm: null })), items!.map((r) => ({ ...r, ...addedSince(76, "dated") })), stamped]);
    for (const t of ["preference_verdicts", "wanted_items", "wanted_marks"]) expect(db.all(`SELECT * FROM ${t}`)).toEqual([]);
    expect(db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name IN ('preference_verdicts', 'wanted_items', 'wanted_marks') AND sql IS NOT NULL ORDER BY name").map((r) => r.name)).toEqual(["preference_verdicts_at", "wanted_decided", "wanted_marks_order", "wanted_message", "wanted_open", "wanted_thread"]);
    const item = (thread: number, message: number, state: string) =>
      db.run("INSERT INTO wanted_items (thread_id, message_id, kind, text, quote, sender_key, due_day, due_at, act_at, arrived_at, state, rules, created_at) VALUES (?, ?, 'renew', 'Renew', 'renews', 'a@x.mx', '2026-11-30', 9, 8, 7, ?, '[\"s1\"]', 6)", thread, message, state);
    item(first!.thread_id, first!.id, "open");
    item(second!.thread_id, second!.id, "done");
    // only the states and sources there are; an item needs its thread, a mark its message
    expect(() => item(first!.thread_id, first!.id, "settled")).toThrow();
    expect(() => item(999_999, first!.id, "open")).toThrow();
    db.run("INSERT INTO wanted_marks (message_id, thread_id, arrived_at, queued_at, source) VALUES (?, ?, 1, 2, 'look')", first!.id, first!.thread_id);
    expect(() => db.run("INSERT INTO wanted_marks (message_id, thread_id, arrived_at, queued_at, source) VALUES (?, ?, 1, 2, 'scan')", second!.id, second!.thread_id)).toThrow();
    expect(() => db.run("INSERT INTO wanted_marks (message_id, thread_id, arrived_at, queued_at, source) VALUES (999999, 1, 1, 2, 'live')")).toThrow();
    expect(db.get<{ n: number }>("SELECT count(*) AS n FROM wanted_items INDEXED BY wanted_open WHERE state = 'open'")!.n).toBe(1);
    expect(db.get("SELECT timed, dated, revision, from_look, deferred_until, orphaned_at FROM wanted_items WHERE state = 'open'")).toEqual({ timed: 0, dated: 1, revision: 0, from_look: 0, deferred_until: null, orphaned_at: null });
    db.run("INSERT INTO preference_verdicts (target, basis, at) VALUES ('d:1:0', 'b', 5)");
    expect(db.get("SELECT rules, failed FROM preference_verdicts")).toEqual({ rules: "[]", failed: 0 });
    db.run("DELETE FROM threads WHERE id = ?", first!.thread_id);
    expect(db.all<{ thread_id: number }>("SELECT thread_id FROM wanted_items").map((r) => r.thread_id)).toEqual([second!.thread_id]);
    expect(db.all("SELECT * FROM wanted_marks")).toEqual([]);
  });
});

describe("migration v74: Done and Later on a conversation waiting on you (plan 215)", () => {
  it("adds an empty table with its two partial indexes, every message and thread kept as it was; a record goes with its message", () => {
    const { db } = legacyMail(73, { threads: 3, seed: 17 });
    const threads = db.all<Record<string, unknown>>("SELECT * FROM threads ORDER BY id");
    const messages = db.all<Record<string, unknown>>("SELECT * FROM messages ORDER BY id");
    expect(migrate(db)).toEqual({ from: 73, to: SCHEMA_VERSION });
    expect(db.all<Record<string, unknown>>("SELECT * FROM threads ORDER BY id")).toEqual(threads.map((t) => ({ ...t, only_yours: 0, code: null, sent_date: null, newsletter: null, newsletter_from: null })));
    expect(db.all<Record<string, unknown>>("SELECT * FROM messages ORDER BY id")).toEqual(messages.map((m) => ({ ...m, code: null, from_email_norm: null })));
    expect(db.all("SELECT * FROM waiting_acts")).toEqual([]);
    expect(db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'waiting_acts' AND sql IS NOT NULL ORDER BY name").map((r) => r.name)).toEqual(expect.arrayContaining(["waiting_acts_done", "waiting_acts_later"]));
    const m = messages[0]!.id as number;
    db.run("INSERT INTO waiting_acts (message_id, state, until, at, rev) VALUES (?, 'later', 9, 1, 1)", m);
    expect(() => db.run("INSERT INTO waiting_acts (message_id, state, at, rev) VALUES (?, 'gone', 1, 1)", messages[1]!.id as number)).toThrow();
    db.run("DELETE FROM messages WHERE id = ?", m);
    expect(db.all("SELECT * FROM waiting_acts")).toEqual([]);
  });
});

describe("migration v73: the second look's claim (plan 210, iteration 5)", () => {
  it("adds the mark's claim at none, every mark kept as it was (shape only)", () => {
    // the version just before it, whichever of iteration 5's others came first
    const before = MIGRATIONS.filter((m) => m.version < 73).at(-1)!.version;
    const { db } = legacyMail(before, { threads: 2, seed: 13 });
    const [first, second] = db.all<{ id: number; thread_id: number; date: number }>("SELECT id, thread_id, date FROM messages ORDER BY id LIMIT 2");
    for (const [m, source] of [[first!, "live"], [second!, "scan"]] as const) db.run("INSERT INTO ai_dated_mail (message_id, thread_id, arrived_at, queued_at, source) VALUES (?, ?, ?, 7, ?)", m.id, m.thread_id, m.date, source);
    const marks = db.all<Record<string, unknown>>("SELECT * FROM ai_dated_mail ORDER BY message_id");
    expect(migrate(db)).toEqual({ from: before, to: SCHEMA_VERSION });
    expect(db.all<Record<string, unknown>>("SELECT * FROM ai_dated_mail ORDER BY message_id")).toEqual(marks.map((r) => ({ ...r, looked_at: null })));
  });
});

describe("migration v65: the mail that settled an item, and its date (plan 210, iteration 4, revision 7)", () => {
  it("adds both columns to both tables, empty, every row kept as it was (shape only, no backfill)", () => {
    const { db } = legacyMail(64, { threads: 2, seed: 11 });
    const thread = db.get<{ id: number }>("SELECT id FROM threads ORDER BY id LIMIT 1")!.id;
    db.run(
      `INSERT INTO dated_items (thread_id, message_id, item, kind, text, quote, sender_key, due_day, due_at, timed, dated, act_at, arrived_at, state, closed_reason, closed_at, revision, created_at)
       VALUES (?, 1, 0, 'pay', 'Pay the bill', 'due Friday', 'a@b.mx', '2026-12-07', 5, 0, 1, 4, 3, 'settled', 'settled', 9, 2, 2)`,
      thread,
    );
    db.run(
      `INSERT INTO followups (thread_id, message_id, item, kind, text, sent_at, due_at, dated, state, inbox_state, closed_reason, closed_at, revision, created_at)
       VALUES (?, 1, 0, 'promise', 'send the deck', 3, 5, 1, 'done', 'none', 'kept', 9, 2, 2)`,
      thread,
    );
    const dated = db.all<Record<string, unknown>>("SELECT * FROM dated_items ORDER BY id");
    const followups = db.all<Record<string, unknown>>("SELECT * FROM followups ORDER BY id");
    expect(migrate(db)).toEqual({ from: 64, to: SCHEMA_VERSION });
    expect(db.all<Record<string, unknown>>("SELECT * FROM dated_items ORDER BY id")).toEqual(dated.map((r) => ({ ...r, ...addedSince(64, "dated") })));
    expect(db.all<Record<string, unknown>>("SELECT * FROM followups ORDER BY id")).toEqual(followups.map((r) => ({ ...r, ...addedSince(64, "followups") })));
  });
});

describe("migration v67: before a day, a confirmation's event, the mail's own clock (plan 210, iteration 4)", () => {
  it("adds nullable columns, every item and promise kept as it was with none (shape only, nothing guessed)", () => {
    const { db } = legacyMail(66, { threads: 2, seed: 12 });
    const m = db.get<{ id: number; thread_id: number }>("SELECT id, thread_id FROM messages ORDER BY id LIMIT 1")!;
    db.run("INSERT INTO dated_items (thread_id, message_id, item, kind, text, quote, sender_key, due_day, due_at, timed, dated, act_at, arrived_at, state, from_scan, revision, created_at) VALUES (?, ?, 0, 'respond', 't', 'q', 'k', '2026-11-15', 1, 0, 1, 1, 1, 'open', 0, 0, 1)", m.thread_id, m.id);
    const dated = db.all<Record<string, unknown>>("SELECT * FROM dated_items ORDER BY id");
    const followups = db.all<Record<string, unknown>>("SELECT * FROM followups ORDER BY id");
    expect(migrate(db)).toEqual({ from: 66, to: SCHEMA_VERSION });
    expect(db.all<Record<string, unknown>>("SELECT * FROM dated_items ORDER BY id")).toEqual(dated.map((r) => ({ ...r, ...addedSince(66, "dated") })));
    expect(db.all<Record<string, unknown>>("SELECT * FROM followups ORDER BY id")).toEqual(followups.map((r) => ({ ...r, ...addedSince(66, "followups") })));
  });
});

describe("migration v66: a promise that holds a request (plan 210, iteration 4)", () => {
  it("adds the link at its default, none, every promise kept as it was (shape only, no backfill)", () => {
    const { db } = legacyMail(65, { threads: 2, seed: 11 });
    const thread = db.get<{ id: number }>("SELECT id FROM threads ORDER BY id LIMIT 1")!.id;
    db.run(
      `INSERT INTO followups (thread_id, message_id, item, kind, text, sent_at, due_at, dated, state, revision, created_at, answers)
       VALUES (?, 2, 0, 'promise', 'check your calendar and get back to Dolores', 1, 5, 0, 'open', 3, 2, NULL)`,
      thread,
    );
    const before = db.all<Record<string, unknown>>("SELECT * FROM followups ORDER BY id");
    expect(migrate(db)).toEqual({ from: 65, to: SCHEMA_VERSION });
    expect(db.all<Record<string, unknown>>("SELECT * FROM followups ORDER BY id")).toEqual(before.map((r) => ({ ...r, ...addedSince(65, "followups") })));
  });
});

describe("migration v60: what the dated reader read with nothing asked (plan 210, iteration 2)", () => {
  it("adds an empty table keyed by message and found by thread, every message kept; a row goes with its message", () => {
    const { db } = legacyMail(59, { threads: 2, seed: 10 });
    const before = db.all<Record<string, unknown>>("SELECT id, thread_id FROM messages ORDER BY id");
    expect(migrate(db)).toEqual({ from: 59, to: SCHEMA_VERSION });
    expect(db.get<{ n: number }>("SELECT count(*) AS n FROM dated_nothing_asked")!.n).toBe(0);
    expect(db.all<Record<string, unknown>>("SELECT id, thread_id FROM messages ORDER BY id")).toEqual(before);
    expect(db.all<{ name: string }>("SELECT name FROM pragma_table_info('dated_nothing_asked') ORDER BY cid").map((r) => r.name)).toEqual(["message_id", "thread_id", "arrived_at", "prompt_version"]);
    expect(db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'dated_nothing_asked' AND sql IS NOT NULL").map((r) => r.name)).toEqual(["dated_nothing_asked_thread"]);
    const m = before.at(-1) as { id: number; thread_id: number };
    db.run("INSERT INTO dated_nothing_asked (message_id, thread_id, arrived_at, prompt_version) VALUES (?, ?, 5, 12)", m.id, m.thread_id);
    db.exec("PRAGMA foreign_keys = ON");
    db.run("DELETE FROM messages WHERE id = ?", m.id);
    expect(db.get<{ n: number }>("SELECT count(*) AS n FROM dated_nothing_asked")!.n).toBe(0);
  });
});

describe("migration v69: muted senders and kinds (plan 210, iteration 4)", () => {
  it("adds an empty table keyed by what's muted, every message kept; a target outside sender and kind is refused", () => {
    const { db } = legacyMail(64, { threads: 2, seed: 12 });
    const before = db.all<Record<string, unknown>>("SELECT id, thread_id FROM messages ORDER BY id");
    expect(migrate(db)).toEqual({ from: 64, to: SCHEMA_VERSION });
    expect(db.get<{ n: number }>("SELECT count(*) AS n FROM dated_mutes")!.n).toBe(0);
    expect(db.all<Record<string, unknown>>("SELECT id, thread_id FROM messages ORDER BY id")).toEqual(before);
    expect(db.all<{ name: string }>("SELECT name FROM pragma_table_info('dated_mutes') ORDER BY cid").map((r) => r.name)).toEqual(["target", "key", "name", "created_at"]);
    db.run("INSERT INTO dated_mutes (target, key, created_at) VALUES ('kind', 'delivery', 1)");
    expect(() => db.run("INSERT INTO dated_mutes (target, key, created_at) VALUES ('kind', 'delivery', 2)")).toThrow();
    expect(() => db.run("INSERT INTO dated_mutes (target, key, created_at) VALUES ('thread', '5', 1)")).toThrow();
  });
});

describe("migration v72: a kind muted from one sender (plan 210, iteration 5)", () => {
  it("adds an empty companion table keyed by sender and kind, v69's table and every message kept as they were", () => {
    const { db } = legacyMail(70, { threads: 2, seed: 12 });
    db.run("INSERT INTO dated_mutes (target, key, name, created_at) VALUES ('sender', 'ana@people.test', 'Ana', 1)");
    const before = db.all<Record<string, unknown>>("SELECT id, thread_id FROM messages ORDER BY id");
    const mutes = db.all<Record<string, unknown>>("SELECT * FROM dated_mutes");
    const mutesSql = db.get<{ sql: string }>("SELECT sql FROM sqlite_master WHERE name = 'dated_mutes'")!.sql;
    expect(migrate(db)).toEqual({ from: 70, to: SCHEMA_VERSION });
    expect(db.get<{ n: number }>("SELECT count(*) AS n FROM dated_mute_pairs")!.n).toBe(0);
    expect(db.all<Record<string, unknown>>("SELECT id, thread_id FROM messages ORDER BY id")).toEqual(before);
    // v69's CHECK and key untouched: a pair is never a target there
    expect(db.get<{ sql: string }>("SELECT sql FROM sqlite_master WHERE name = 'dated_mutes'")!.sql).toBe(mutesSql);
    expect(db.all<Record<string, unknown>>("SELECT * FROM dated_mutes")).toEqual(mutes);
    expect(() => db.run("INSERT INTO dated_mutes (target, key, created_at) VALUES ('pair', 'delivery|a@b.test', 1)")).toThrow();
    expect(db.all<{ name: string }>("SELECT name FROM pragma_table_info('dated_mute_pairs') ORDER BY cid").map((r) => r.name)).toEqual(["sender_key", "kind", "name", "created_at"]);
    db.run("INSERT INTO dated_mute_pairs (sender_key, kind, created_at) VALUES ('track@parcelo.test', 'delivery', 1)");
    db.run("INSERT INTO dated_mute_pairs (sender_key, kind, created_at) VALUES ('track@parcelo.test', 'pay', 1)");
    expect(() => db.run("INSERT INTO dated_mute_pairs (sender_key, kind, created_at) VALUES ('track@parcelo.test', 'delivery', 2)")).toThrow();
  });
});

describe("migration v83: who is a person, corrected (plan 278)", () => {
  it("adds the rules' table and stamps a mailbox with threads; its facts' backfill then checks every thread once", async () => {
    const { backfillSlice, factsIdle } = await import("./facts");
    const { db } = legacyMail(82, { threads: 30, seed: 9 });
    // before plan 278, an app's receipt through Amazon SES was a person's
    const m = db.get<{ id: number; thread_id: number }>("SELECT id, thread_id FROM messages WHERE is_sent = 0 AND is_draft = 0 AND is_spam = 0 AND is_trash = 0 AND list_id IS NULL AND is_bulk = 0 ORDER BY date DESC, id DESC LIMIT 1")!;
    db.run("UPDATE messages SET rfc_message_id = '0100-a@email.amazonses.com' WHERE id = ?", m.id);
    db.run("UPDATE threads SET person = 1 WHERE id = ?", m.thread_id);
    const before = db.all<Record<string, unknown>>("SELECT id, thread_id, rfc_message_id FROM messages ORDER BY id");
    expect(migrate(db)).toEqual({ from: 82, to: SCHEMA_VERSION });
    expect(db.all<Record<string, unknown>>("SELECT id, thread_id, rfc_message_id FROM messages ORDER BY id")).toEqual(before);
    expect(db.get("SELECT value_json FROM settings WHERE key = 'facts_rules'")).toEqual({ value_json: "1" });
    expect(factsIdle(db)).toBe(false);
    let slices = 0;
    while (db.tx(() => backfillSlice(db, 7)).more) slices++;
    expect(slices).toBeGreaterThan(3);
    expect(factsIdle(db)).toBe(true);
    expect(db.get("SELECT person FROM threads WHERE id = ?", m.thread_id)).toEqual({ person: 0 });
    expect(db.get("SELECT value_json FROM settings WHERE key = 'facts_rules'")).toEqual({ value_json: "2" });
    expect(db.all<{ name: string }>("SELECT name FROM pragma_table_info('person_rules') ORDER BY cid").map((r) => r.name)).toEqual(["key", "id", "email", "name", "person", "created_at"]);
    expect(() => db.run("INSERT INTO person_rules (key, id, email, person, created_at) VALUES ('a@b.test', 'x', 'a@b.test', 2, 1)")).toThrow();
  });

  it("an empty mailbox starts with the current rules: no stamp, nothing to check", async () => {
    const { factsIdle } = await import("./facts");
    const dir = mkdtempSync(join(tmpdir(), "terno-mig83-"));
    dirs.push(dir);
    const db = openDatabase(join(dir, "fresh.db"));
    dbs.push(db);
    expect(db.get("SELECT 1 FROM settings WHERE key = 'facts_rules'")).toBeUndefined();
    expect(factsIdle(db)).toBe(true);
  });
});

describe("migration v89: the records sync's local store (plan 320)", () => {
  it("adds the mirror, its anchors' index, the push queue and state, shape only; the mail stays as it was", () => {
    const { db } = legacyMail(88, { threads: 20, seed: 11 });
    // (plan 391's v94 adds threads.sent_date, plan 419's v97 the newsletter fact, plan 546's v109 messages.from_email_norm & plan546_legacy_max_id)
    const laterThreads = new Set(["sent_date", "newsletter", "newsletter_from"]);
    const laterMessages = new Set(["from_email_norm"]);
    const mail = () => ["threads", "messages", "settings"].map((t) => db.all<Record<string, unknown>>(`SELECT * FROM ${t} ORDER BY 1`).filter((r) => !(t === "settings" && r.key === "plan546_legacy_max_id")).map((r) => (t === "threads" ? Object.fromEntries(Object.entries(r).filter(([k, v]) => !(laterThreads.has(k) && v === null))) : t === "messages" ? Object.fromEntries(Object.entries(r).filter(([k, v]) => !(laterMessages.has(k) && v === null))) : r)));
    const before = mail();
    expect(migrate(db)).toEqual({ from: 88, to: SCHEMA_VERSION });
    expect(mail()).toEqual(before);
    for (const t of ["sync_local", "sync_anchor", "sync_outbox", "sync_state"]) expect(db.all(`SELECT * FROM ${t}`)).toEqual([]);
    expect(db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type IN ('index', 'trigger') AND tbl_name LIKE 'sync\\_%' ESCAPE '\\' AND sql IS NOT NULL ORDER BY name").map((r) => r.name)).toEqual([
      "sync_anchor_record", "sync_local_acts_waiting", "sync_local_anchor_ad", "sync_local_anchor_ai", "sync_local_anchor_au", "sync_local_thread", "sync_local_waiting", "sync_outbox_order",
    ]);
    // the anchors follow the mirror: a waiting record's are indexed, a bound one's aren't, and a thread that goes makes it wait again
    const thread = db.get<{ id: number }>("SELECT id FROM threads ORDER BY id LIMIT 1")!.id;
    const anchors = () => db.all<{ msg_key: string }>("SELECT msg_key FROM sync_anchor ORDER BY msg_key").map((r) => r.msg_key);
    db.run("INSERT INTO sync_local (acct, kind, stable_key, hlc, value, anchors, updated_at) VALUES ('a', 'pin', 't', '1', '{}', '[\"m2\",\"m1\",\"m2\"]', 1)");
    expect(anchors()).toEqual(["m1", "m2"]);
    db.run("UPDATE sync_local SET thread_id = ?", thread);
    expect(anchors()).toEqual([]);
    db.run("DELETE FROM messages WHERE thread_id = ?", thread);
    db.run("DELETE FROM threads WHERE id = ?", thread);
    expect(db.get("SELECT thread_id FROM sync_local")).toEqual({ thread_id: null });
    expect(anchors()).toEqual(["m1", "m2"]);
    db.run("DELETE FROM sync_local");
    expect(anchors()).toEqual([]);
    expect(() => db.run("INSERT INTO sync_local (acct, kind, stable_key, hlc, deleted, value, updated_at) VALUES ('a', 'x', 'y', '1', 2, '{}', 1)")).toThrow();
  });
});

describe("migration v90: forward marks keep the server's receive time (plan 321)", () => {
  it("adds received_at to the marks, null on the ones there; shape only", () => {
    const { db } = legacyMail(89, { threads: 5, seed: 12 });
    const message = db.get<{ id: number }>("SELECT id FROM messages ORDER BY id LIMIT 1")!.id;
    db.run("INSERT INTO forward_eligible (message_id, arrived_at) VALUES (?, 5)", message);
    expect(migrate(db)).toEqual({ from: 89, to: SCHEMA_VERSION });
    expect(db.all("SELECT * FROM forward_eligible")).toEqual([{ message_id: message, arrived_at: 5, received_at: null }]);
  });
});

describe("migration v94: Sent ordered by your last sent message (plan 391)", () => {
  const planOf = (db: Db, sql: string, ...params: unknown[]) => db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, ...(params as number[])).map((r) => r.detail).join(" | ");
  const truth = (db: Db) =>
    new Map(
      db
        .all<{ id: number; d: number | null }>(
          `SELECT t.id, coalesce(
             (SELECT max(m.date) FROM messages m WHERE m.thread_id = t.id AND m.is_sent = 1 AND m.is_draft = 0 AND m.is_trash = 0 AND m.is_spam = 0),
             (SELECT max(m.date) FROM messages m WHERE m.thread_id = t.id AND m.is_sent = 1 AND m.is_draft = 1 AND m.is_trash = 0 AND m.is_spam = 0)) AS d
           FROM threads t WHERE t.has_sent = 1 AND t.in_trash = 0 AND t.in_spam = 0`,
        )
        .map((r) => [r.id, r.d]),
    );

  it("adds the column (none written), its index and the backfill's progress; nothing to fill when nothing is sent", () => {
    const { db } = legacyMail(93, { threads: 60, seed: 21 });
    const before = db.all<Record<string, unknown>>("SELECT * FROM threads ORDER BY id");
    expect(migrate(db)).toEqual({ from: 93, to: SCHEMA_VERSION });
    expect(db.all<Record<string, unknown>>("SELECT * FROM threads ORDER BY id")).toEqual(before.map((t) => ({ ...t, sent_date: null, newsletter: null, newsletter_from: null })));
    expect(db.get<{ sql: string }>("SELECT sql FROM sqlite_schema WHERE name = 'threads_sent_on'")!.sql).toMatch(/coalesce\(sent_date, last_date\) DESC, id DESC/);
    expect(truth(db).size).toBeGreaterThan(0);
    expect(db.all("SELECT after_id FROM sent_dates_backfill")).toEqual([{ after_id: 0 }]);
    const none = legacyMail(93, { threads: 5, seed: 22 }).db;
    none.run("UPDATE threads SET has_sent = 0");
    migrate(none);
    expect(none.all("SELECT * FROM sent_dates_backfill")).toEqual([]);
  });

  it("the slices fill every Sent thread with the last you sent (a sent draft only when it is all there is), keep what a recompute wrote, and name a thread once, at the end", () => {
    const { db } = legacyMail(93, { threads: 120, seed: 23 });
    migrate(db);
    const want = truth(db);
    // a server draft of yours, newer than anything sent, in a Sent thread with a message you sent: it doesn't count
    const first = [...want.keys()].find((id) => db.get<{ c: number }>("SELECT count(*) AS c FROM messages WHERE thread_id = ? AND is_sent = 1", id)!.c < db.get<{ c: number }>("SELECT count(*) AS c FROM messages WHERE thread_id = ?", id)!.c)!;
    db.run("UPDATE messages SET is_sent = 1, is_draft = 1, date = date + 86400000 WHERE id = (SELECT id FROM messages WHERE thread_id = ? AND is_sent = 0 ORDER BY date DESC LIMIT 1)", first);
    const wantNow = truth(db);
    expect(wantNow.get(first)).toBe(want.get(first));
    // and one whose only mail of yours is a sent draft sits at the draft's date
    const lone = [...want.keys()].find((id) => id !== first && db.get<{ c: number }>("SELECT count(*) AS c FROM messages WHERE thread_id = ? AND is_sent = 1", id)!.c === 1)!;
    db.run("UPDATE messages SET is_draft = 1 WHERE thread_id = ? AND is_sent = 1", lone);
    wantNow.set(lone, want.get(lone)!);
    // one a recompute already wrote stays as it was
    const written = [...want.keys()].find((id) => id !== first && id !== lone)!;
    db.run("UPDATE threads SET sent_date = 42 WHERE id = ?", written!);
    const named: number[][] = [];
    for (let guard = 0; guard < 100; guard++) {
      const r = rebuildFolders(db, 10);
      named.push(r.touched);
      if (!r.more) break;
    }
    expect(db.all("SELECT * FROM sent_dates_backfill")).toEqual([]);
    expect(named.slice(0, -1).every((t) => t.length === 0)).toBe(true);
    expect(named.at(-1)).toHaveLength(1);
    for (const [id, d] of wantNow) expect(db.get<{ sent_date: number | null }>("SELECT sent_date FROM threads WHERE id = ?", id)!.sent_date, `thread ${id}`).toBe(id === written ? 42 : d);
    expect(db.get<{ c: number }>("SELECT count(*) AS c FROM threads WHERE has_sent = 0 AND sent_date IS NOT NULL")!.c).toBe(0);
  });

  it("Sent's pages walk threads_sent_on without a sort: first and later pages, an account (a space's), a category, every quick filter; the kept rows by key", async () => {
    const { listSql } = await import("./queries");
    const { db } = legacyMail(93, { threads: 200, seed: 24 });
    migrate(db);
    db.exec("ANALYZE");
    for (const scope of [{}, { accountId: 1 }, { categoryId: 1 }, { accountId: 1, categoryId: 1 }]) {
      for (const filter of [undefined, "unread", "people", "waiting", "attachments", "starred"] as const) {
        for (const cursor of [undefined, { lastDate: Date.UTC(2026, 9, 1), id: 50 }]) {
          const q = listSql({ view: "sent", ...scope, filter, now: Date.UTC(2026, 9, 22), cursor, limit: 100 });
          const plan = planOf(db, q.sql, ...q.params);
          const label = `${JSON.stringify(scope)} ${filter} ${cursor ? "next" : "first"}`;
          // a category's Sent: the planner's choice, as every view's category page
          if ("categoryId" in scope) continue;
          const index = "accountId" in scope ? "threads_acct_sent_on" : "threads_sent_on";
          expect(plan, label).toMatch(new RegExp(cursor ? `SEARCH t USING INDEX ${index} \\(${"accountId" in scope ? "account_id=\\? AND " : ""}<expr><\\?\\)` : `USING INDEX ${index}\\b`));
          expect(plan, label).not.toMatch(/TEMP B-TREE/);
        }
      }
    }
    const kept = listSql({ view: "sent", limit: 3, cursor: { lastDate: 1, id: 1 } }, [1, 2, 3]);
    expect(planOf(db, kept.sql, ...kept.params)).toMatch(/SEARCH t USING INTEGER PRIMARY KEY/);
  });
});

describe("plan 399: a phone mailbox from before the rebase onto plan 391", () => {
  it.each([94, 95])("left at its old %i, it takes 391's step in place and goes on to today's schema", (old) => {
    const dir = mkdtempSync(join(tmpdir(), "terno-renumbered-"));
    dirs.push(dir);
    const db = new Db(nodeSqliteDriver, join(dir, "phone.db"));
    dbs.push(db);
    for (const m of MIGRATIONS.filter((m) => m.version <= 93)) db.exec(m.sql);
    // the old builds' 94 and 95 were today's 95 and 96
    for (const m of MIGRATIONS.filter((m) => m.version === 95 || (old === 95 && m.version === 96))) db.exec(m.sql);
    db.exec(`PRAGMA user_version = ${old}`);
    expect(migrate(db)).toEqual({ from: old, to: SCHEMA_VERSION });
    const columns = (table: string) => db.all<{ name: string }>(`PRAGMA table_info(${table})`).map((c) => c.name);
    expect(columns("threads")).toContain("sent_date");
    expect(columns("scheduled_sends")).toEqual(expect.arrayContaining(["sync_id", "sync_acct"]));
    expect(db.get<{ user_version: number }>("PRAGMA user_version")!.user_version).toBe(SCHEMA_VERSION);
  });

  it("a mailbox at today's 94 or 95 is left to the steps as numbered", () => {
    const dir = mkdtempSync(join(tmpdir(), "terno-renumbered-"));
    dirs.push(dir);
    const db = new Db(nodeSqliteDriver, join(dir, "today.db"));
    dbs.push(db);
    for (const m of MIGRATIONS.filter((m) => m.version <= 94)) db.exec(m.sql);
    db.exec("PRAGMA user_version = 94");
    expect(migrate(db)).toEqual({ from: 94, to: SCHEMA_VERSION });
  });
});

describe("migration v97: newsletters apart in the phone's Inbox (plan 419)", () => {
  it("adds the fact's columns (none written) and its partial indexes; the facts backfill fills them, Waiting untouched", async () => {
    const { factsIdle, factsReady } = await import("./facts");
    const { db } = legacyMail(96, { threads: 40, seed: 31 });
    const before = db.all<Record<string, unknown>>("SELECT * FROM threads ORDER BY id");
    const ready = factsReady(db);
    expect(migrate(db)).toEqual({ from: 96, to: SCHEMA_VERSION });
    expect(db.all<Record<string, unknown>>("SELECT * FROM threads ORDER BY id")).toEqual(before.map((t) => ({ ...t, newsletter: null, newsletter_from: null })));
    expect(db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'threads\\_news\\_%' ESCAPE '\\' ORDER BY name").map((r) => r.name)).toEqual(["threads_news_acct", "threads_news_date", "threads_news_id", "threads_news_pending"]);
    // the person facts' readiness is what it was; only the newsletter's is pending
    expect(factsReady(db)).toBe(ready);
    expect(factsIdle(db)).toBe(false);
  });
});

it("migration v104 keeps a populated v103 draft on the primary sender", () => {
  const { db } = legacyMail(103, { threads: 2, seed: 12 });
  db.run("INSERT INTO drafts (id, generation, account_id, thread_id, mode, to_json, cc_json, bcc_json, subject, body_text, body_html, attachments_json, quoted_text, include_quote, format, revision, updated_at) VALUES (1, 'g', 1, NULL, 'new', '[]', '[]', '[]', 'Subject', 'Still writing', '', '[]', '', 0, 2, 3, 4)");
  const before = db.get<Record<string, unknown>>("SELECT * FROM drafts WHERE id = 1");
  expect(migrate(db)).toEqual({ from: 103, to: SCHEMA_VERSION });
  expect(db.get("SELECT * FROM drafts WHERE id = 1")).toEqual({ ...before, ...addedSince(103, "drafts") });
});

it("migration v105 leaves existing accounts without native senders", () => {
  const { db } = legacyMail(104, { threads: 2, seed: 12 });
  const accounts = db.all<Record<string, unknown>>("SELECT * FROM accounts");
  expect(accounts.length).toBeGreaterThan(0);
  migrate(db);
  expect(db.all("SELECT * FROM accounts")).toEqual(accounts.map((a) => ({ ...a, native_senders: null })));
});

it("migration v106 preserves existing single-address SMTP records byte for byte", () => {
  const { db } = legacyMail(105, { threads: 2, seed: 12 });
  const saved = JSON.stringify([{ id: crypto.randomUUID(), name: "Desk", email: "desk@example.test" }]);
  db.run("UPDATE accounts SET native_senders = ?", saved);
  migrate(db);
  expect(db.get("SELECT native_senders FROM accounts LIMIT 1")).toEqual({ native_senders: saved });
});

describe("migration v109: preserve accented sender addresses (plan 546)", () => {
  it("adds from_email_norm and messages_from_norm expression index, keeps pre-existing stripped rows searchable via index, maintains FTS5 integrity, keeps IMAP twins index-ordered without conflating post-upgrade rows, and spares NFD correspondents", async () => {
    const { SqlProviderStore } = await import("./sql-provider-store");
    const { withoutCorrespondents, registerFunctions } = await import("./rules");
    const { db } = legacyMail(108, { threads: 10, seed: 23 });
    registerFunctions(db);
    const accountId = db.get<{ id: number }>("SELECT id FROM accounts LIMIT 1")!.id;
    const beforeCount = db.get<{ c: number }>("SELECT count(*) AS c FROM messages")!.c;
    // Seed a pre-upgrade accent-stripped message before running v109
    const preMax = db.get<{ m: number }>("SELECT max(id) AS m FROM messages")!.m;
    const preThread = db.get<{ id: number }>("SELECT id FROM threads LIMIT 1")!.id;
    db.run(
      "INSERT INTO messages (id, account_id, thread_id, provider_msg_id, rfc_message_id, in_reply_to, references_json, from_name, from_email, from_domain, from_name_norm, to_json, cc_json, bcc_json, recipients_text, recipients_norm, subject, subject_norm, date, snippet, body_tail_norm, body_state, list_id, is_read, is_starred, in_inbox, is_sent, is_draft, is_trash, is_spam, has_attachments, gmail_labels, size, created_at, is_bulk, reply_to_json, attachments_captured, category, unsubscribe, code) VALUES (?,?,?,?,?,NULL,'[]','José','jose@bucher.de','bucher.de','jose','[]','[]','[]','','','Pre-upgrade','pre-upgrade',1750000000000,'s','','full',NULL,0,0,1,0,0,0,0,0,NULL,120,1,0,'[]',0,NULL,NULL,NULL)",
      preMax + 1,
      accountId,
      preThread,
      "pre-v109-stripped",
      "pre-v109@test",
    );
    expect(migrate(db)).toEqual({ from: 108, to: SCHEMA_VERSION });
    expect(db.get<{ c: number }>("SELECT count(*) AS c FROM messages WHERE from_email_norm IS NOT NULL")!.c).toBe(0);
    expect(db.get<{ c: number }>("SELECT count(*) AS c FROM messages")!.c).toBe(beforeCount + 1);

    // Query plan must use SEARCH on messages_from_norm (never SCAN)
    const plan = db
      .all<{ detail: string }>(
        "EXPLAIN QUERY PLAN SELECT DISTINCT m.thread_id FROM messages m INDEXED BY messages_from_norm WHERE coalesce(m.from_email_norm, m.from_email) = ?",
        "jose@bucher.de",
      )
      .map((r) => r.detail)
      .join(" | ");
    expect(plan).toMatch(/SEARCH m USING INDEX messages_from_norm/);
    expect(plan).not.toMatch(/SCAN/);

    // Codex #3: IMAP twin queries stay index-ordered on messages_rfc without TEMP B-TREE
    const twinPlan = db
      .all<{ detail: string }>(
        "EXPLAIN QUERY PLAN SELECT id FROM messages INDEXED BY messages_rfc WHERE account_id = ? AND rfc_message_id = ? AND from_email = ? AND from_email_norm IS NULL AND date = ? AND size = ? AND subject = ? AND id > ? AND id <= ? ORDER BY id LIMIT ?",
        accountId,
        "pre-v109@test",
        "jose@bucher.de",
        1750000000000,
        120,
        "Pre-upgrade",
        0,
        preMax + 1,
        1,
      )
      .map((r) => r.detail)
      .join(" | ");
    expect(twinPlan).toMatch(/SEARCH messages USING INDEX messages_rfc/);
    expect(twinPlan).not.toMatch(/TEMP B-TREE/);

    // Insert accented Latin, Greek, Cyrillic, and NFKD ligature senders + post-v109 fresh ASCII row
    const base = {
      accountId,
      providerThreadId: null,
      inReplyTo: null,
      references: [],
      to: [{ name: "Me", email: "me@example.test" }],
      cc: [],
      bcc: [],
      date: 1_750_000_000_000,
      snippet: "hello",
      bodyText: "Initial body",
      bodyHtml: null,
      bodyState: "full" as const,
      listId: null,
      isRead: false,
      isStarred: false,
      inInbox: true,
      isSent: false,
      isDraft: false,
      isTrash: false,
      isSpam: false,
      hasAttachments: false,
      size: 120,
    };
    const r1 = ingestMessages(
      db,
      [
        { ...base, providerMsgId: "p-latin", rfcMessageId: "latin@test", from: { name: "José", email: "josé+sales@bücher.de" }, subject: "Latin" },
        { ...base, providerMsgId: "p-greek", rfcMessageId: "greek@test", from: { name: "Δοκιμή", email: "δοκιμή@ελλάδα.gr" }, subject: "Greek" },
        { ...base, providerMsgId: "p-cyr", rfcMessageId: "cyr@test", from: { name: "Иван", email: "й@домен.рф" }, subject: "Cyrillic" },
        { ...base, providerMsgId: "p-nfkd", rfcMessageId: "nfkd@test", from: { name: "Ligature", email: "ﬁle@example.test" }, subject: "NFKD" },
        // Post-v109 fresh ASCII row with identical metadata to test Codex #8 (must NOT match accented twin!)
        { ...base, providerMsgId: "p-fresh-ascii", rfcMessageId: "fresh-ascii@test", from: { name: "Jose", email: "jose@bucher.de" }, subject: "Fresh ASCII" },
      ],
      1,
    );
    expect(r1.inserted).toHaveLength(5);
    db.exec("INSERT INTO messages_fts(messages_fts, rank) VALUES('integrity-check', 1)");

    // Codex #8: pre-v109 stripped row matches accented twin & has legacySender=true; fresh post-v109 ASCII row does NOT
    const ps = new SqlProviderStore(db, accountId);
    expect(await ps.messageByProviderId("pre-v109-stripped")).toMatchObject({ id: preMax + 1, legacySender: true });
    expect(await ps.locations.twins({ subject: "Pre-upgrade", fromEmail: "josé@bücher.de", date: 1750000000000, size: 120, rfcMessageId: "pre-v109@test" }, 0, 10)).toEqual([preMax + 1]);
    expect((await ps.messageByProviderId("p-fresh-ascii"))?.legacySender).toBeUndefined();
    expect(await ps.locations.twins({ subject: "Fresh ASCII", fromEmail: "josé@bücher.de", date: 1750000000000, size: 120, rfcMessageId: "fresh-ascii@test" }, 0, 10)).toEqual([]);

    // Codex #12: pre-existing decomposed NFD correspondent key still protects NFC incoming mail under sparesCorrespondents
    db.run("INSERT OR REPLACE INTO correspondents (email, own, written) VALUES (?, 0, 1)", "jose\u0301@bu\u0308cher.de");
    expect(withoutCorrespondents(db, [r1.inserted[0]!])).toEqual([]);

    // FTS5 from_text indexes folded forms so Greek, Cyrillic, and NFKD ligature searches find them
    expect(db.all<{ rowid: number }>("SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?", 'from_text : "δοκιμη"').map((r) => r.rowid)).toContain(r1.inserted[1]);
    expect(db.all<{ rowid: number }>("SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?", 'from_text : "и"').map((r) => r.rowid)).toContain(r1.inserted[2]);
    expect(db.all<{ rowid: number }>("SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?", 'from_text : "file"').map((r) => r.rowid)).toContain(r1.inserted[3]);

    // Body update, body delete, authoritative from_email repair, and message delete keep FTS5 intact
    db.run("UPDATE message_bodies SET body_text = 'Updated body text' WHERE message_id = ?", r1.inserted[0]!);
    db.run("DELETE FROM message_bodies WHERE message_id = ?", r1.inserted[1]!);
    ingestMessages(db, [{ ...base, providerMsgId: "pre-v109-stripped", rfcMessageId: "pre-v109@test", from: { name: "José", email: "josé@bücher.de" }, subject: "Pre-upgrade" }], 2);
    expect(db.get<{ from_email: string; from_email_norm: string | null; from_domain: string }>("SELECT from_email, from_email_norm, from_domain FROM messages WHERE id = ?", preMax + 1)).toEqual({
      from_email: "josé@bücher.de",
      from_email_norm: "jose@bucher.de",
      from_domain: "bücher.de",
    });
    db.run("DELETE FROM messages WHERE id = ?", r1.inserted[2]!);
    db.exec("INSERT INTO messages_fts(messages_fts, rank) VALUES('integrity-check', 1)");
  });
});
