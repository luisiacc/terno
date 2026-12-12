import { backfillFacts, ingest, msg, withAccounts } from "@terno/store/conformance";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import { openDatabase } from "./index";
import { copyMigrated } from "./test/helpers";
import { sqlDb, SqlMailStore } from "./sql-store";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const NOW = Date.UTC(2026, 11, 11, 12);
const DAY = 86_400_000;

// Plan 412, revision 7: v97 leaves every conversation's newsletter fact NULL. Its backfill is its own: Waiting stays known
// while it runs, it fills in slices, and what it writes marks nothing for search (search has no newsletter field).
it("the newsletter backfill after v97: Waiting known meanwhile, filled in slices, nothing marked for search", async () => {
  const d = mkdtempSync(join(tmpdir(), "terno-news-"));
  dirs.push(d);
  const store = new SqlMailStore(openDatabase(copyMigrated(join(d, "s.db"))));
  const [a] = await withAccounts(store, 1);
  const mail = Array.from({ length: 9 }, (_, i) => msg({ accountId: a!, from: { name: "", email: i % 3 ? `news${i}@shop.com` : `ana${i}@friends.com` }, listId: i % 3 ? "<weekly.shop.com>" : null, date: NOW - (i + 1) * DAY }));
  await ingest(store, mail, NOW);
  await backfillFacts(store);
  const db = sqlDb(store);
  const facts = () => db.all<{ id: number; newsletter: number | null; newsletter_from: string | null }>("SELECT id, newsletter, newsletter_from FROM threads ORDER BY id");
  const computed = facts();
  expect(computed.filter((t) => t.newsletter === 1)).toHaveLength(6);
  const waiting = (await store.threads.counts(NOW)).inboxWaiting;
  expect(waiting).not.toBeNull();
  // the migration's state
  db.run("UPDATE threads SET newsletter = NULL, newsletter_from = NULL");
  db.run("DELETE FROM search_dirty");
  expect(await store.facts.idle()).toBe(false);
  expect((await store.threads.counts(NOW)).inboxWaiting).toBe(waiting);
  expect((await store.threads.list({ view: "inbox", part: "newsletters", now: NOW, limit: 20 })).items).toEqual([]);
  let slices = 0;
  for (;;) {
    const r = await store.facts.backfill({ limit: 2 });
    slices++;
    expect((await store.threads.counts(NOW)).inboxWaiting).toBe(waiting);
    if (!r.more) break;
  }
  expect(slices).toBeGreaterThanOrEqual(5);
  expect(await store.facts.idle()).toBe(true);
  expect(facts()).toEqual(computed);
  expect(db.get<{ c: number }>("SELECT count(*) AS c FROM search_dirty")!.c).toBe(0);
  await store.close();
});
