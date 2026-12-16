/**
 * Plan 484 (migration v103): mail stored before routes is read once by the backfill, a window of ids at a time from the
 * newest down, and learns what ingest would have; a close mid-way resumes from its progress. (IndexedDB's own:
 * packages/idb/src/routes-upgrade.test.ts.)
 */
import { ingest, msg, withAccounts } from "@terno/store/conformance";
import { ROUTE_WINDOW_MS } from "@terno/store";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, expect, it } from "vitest";
import { openDatabase } from "./index";
import { sqlDb, SqlMailStore } from "./sql-store";

const NOW = Date.UTC(2026, 11, 16, 12);
const dirs: string[] = [];
const opened: SqlMailStore[] = [];
afterEach(async () => {
  for (const s of opened.splice(0)) if (s.isOpen) await s.close();
});
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const open = (path: string) => {
  const s = new SqlMailStore(openDatabase(path));
  opened.push(s);
  return s;
};

it("mail from before routes learns them once, in slices that resume after a close", async () => {
  const dir = mkdtempSync(join(tmpdir(), "terno-routes-"));
  dirs.push(dir);
  const path = join(dir, "s.db");
  let store = open(path);
  const [a, b] = await withAccounts(store, 2);
  const to = [{ name: "", email: "help@pricely.com" }];
  const from = (d: string) => ({ name: "", email: `x@${d}` });
  await ingest(store, [
    ...["alpha.com", "beta.org", "gamma.co.uk"].map((d) => msg({ accountId: a!, from: from(d), to, date: NOW - 86_400_000 })),
    // the other account: two domains, and an old one past the window
    ...["delta.com", "epsilon.com"].map((d) => msg({ accountId: b!, from: from(d), to, date: NOW - 86_400_000 })),
    msg({ accountId: b!, from: from("zeta.com"), to, date: NOW - ROUTE_WINDOW_MS - 86_400_000 }),
  ]);
  // as a mailbox from before v103: nothing learned, the backfill queued from past the newest message
  const db = sqlDb(store);
  db.exec("DELETE FROM routes; DELETE FROM route_evidence; DELETE FROM route_repairs; DELETE FROM route_backfill; INSERT INTO route_backfill (before_id) SELECT max(id) + 1 FROM messages");
  expect(await store.routes.idle()).toBe(false);
  expect(await store.routes.backfill({ limit: 2, now: NOW })).toEqual({ processed: 2, more: true });
  await store.close();
  store = open(path);
  let more = true;
  while (more) ({ more } = await store.routes.backfill({ limit: 2, now: NOW }));
  expect(await store.routes.idle()).toBe(true);
  expect(await store.routes.of(a!)).toEqual(new Set(["help@pricely.com"]));
  expect(await store.routes.of(b!)).toEqual(new Set());
  expect(await store.routes.repairs.pending()).toEqual([{ accountId: a!, address: "help@pricely.com" }]);
  // done once: nothing more to read
  expect(await store.routes.backfill({ limit: 2, now: NOW })).toEqual({ processed: 0, more: false });
});

it("mail whose recipients were too many to keep is no evidence (the Codex code review, 8)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "terno-routes-"));
  dirs.push(dir);
  const store = open(join(dir, "s.db"));
  const [a] = await withAccounts(store, 1);
  // a colleague's group mail: you among hundreds in Cc, past what's kept of the list
  const cc = [{ name: "Me", email: "me0@example.com" }, ...Array.from({ length: 600 }, (_, i) => ({ name: `Person ${i}`, email: `person${i}@bigco.com` }))];
  await ingest(store, ["alpha.com", "beta.org", "gamma.co.uk"].map((d) => msg({ accountId: a!, from: { name: "", email: `x@${d}` }, to: [{ name: "", email: "boss@bigco.com" }], cc, date: NOW - 86_400_000 })));
  expect(await store.routes.of(a!)).toEqual(new Set());
  const db = sqlDb(store);
  db.exec("DELETE FROM route_backfill; INSERT INTO route_backfill (before_id) SELECT max(id) + 1 FROM messages");
  while ((await store.routes.backfill({ limit: 100, now: NOW })).more);
  expect(await store.routes.of(a!)).toEqual(new Set());
});

it("a new mailbox has nothing to backfill", async () => {
  const dir = mkdtempSync(join(tmpdir(), "terno-routes-"));
  dirs.push(dir);
  const store = open(join(dir, "s.db"));
  // v103 on an empty box queues nothing
  await store.routes.backfill({ limit: 100, now: NOW });
  expect(await store.routes.idle()).toBe(true);
});
