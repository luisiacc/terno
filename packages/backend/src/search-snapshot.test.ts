/** The desktop's instant index on disk (plan 545): the whole file is written again after an hour of small changes, not every few minutes. */
import { generateDataset } from "@terno/mock-data";
import { ingest, msg } from "@terno/store/conformance";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nodePlatform } from "@terno/db";
import { nodeStore, openNodeMailbox } from "./backend";

const NOW = Date.UTC(2026, 9, 22, 15, 30);
const MINUTE = 60_000;

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A desktop store on a clock the test moves, and every write of its index file. */
async function desktop() {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
  const dir = mkdtempSync(join(tmpdir(), "terno-search-snapshot-"));
  const writes: { minute: number; bytes: number }[] = [];
  const files = nodePlatform.files!;
  const path = join(dir, "terno.db");
  const db = await openNodeMailbox(path);
  const store = nodeStore(db, {
    platform: {
      ...nodePlatform,
      files: {
        ...files,
        replace: async (path, bytes) => {
          writes.push({ minute: (Date.now() - NOW) / MINUTE, bytes: bytes.length });
          await files.replace(path, bytes);
        },
      },
    },
  });
  cleanups.push(() => void vi.useRealTimers(), () => rmSync(dir, { recursive: true, force: true }), () => store.close());
  /** lets the index's slices and file writes, which take real time, finish between two steps of the clock */
  const rest = async () => {
    let done = false;
    void store.instant!.idle().then(() => (done = true));
    while (!done) {
      await vi.advanceTimersByTimeAsync(1);
      await new Promise((r) => setImmediate(r));
    }
  };
  const pass = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    await rest();
  };
  await store.dev.seed(generateDataset({ threads: 300, accounts: 1, seed: 9, now: NOW }), { now: NOW });
  await pass(6000);
  const account = (await store.accounts.list())[0]!.id;
  let n = 0;
  const mail = () => ingest(store, [msg({ accountId: account, subject: `Zanahoria ${n++}` })]);
  return { store, db, path, writes, pass, mail };
}

describe("the desktop's search index file", () => {
  it("an hour of steady mail writes it once, not every few minutes; a quit writes what is left", async () => {
    const { store, writes, pass, mail } = await desktop();
    // the build is saved at once: the next start restores it
    expect(writes).toHaveLength(1);
    await mail();
    for (let minute = 7; minute < 60; minute += 7) {
      await pass(7 * MINUTE);
      await mail();
    }
    await pass(3 * MINUTE);
    expect(writes.slice(1)).toEqual([]);
    await pass(2 * MINUTE);
    expect(writes).toHaveLength(2);
    await mail();
    await pass(MINUTE);
    expect(writes).toHaveLength(2);
    await store.close();
    expect(writes).toHaveLength(3);
  }, 60_000);

  it("a burst past 5,000 changes is still saved within the hour", async () => {
    const { store, writes, pass } = await desktop();
    const account = (await store.accounts.list())[0]!.id;
    // each is a message and its conversation
    await ingest(store, Array.from({ length: 2500 }, (_, i) => msg({ accountId: account, subject: `Ráfaga ${i}` })));
    await pass(MINUTE);
    expect(writes).toHaveLength(2);
  }, 60_000);

  it("a crash late in the hour: the next start replays everything since the old file and answers as FTS5 does", async () => {
    const { store, db, path, pass, mail } = await desktop();
    const saved = readFileSync(`${path}.search`);
    const from = (await store.feed.head()).seq;
    const search = async (s: typeof store, query: string) => {
      const page = await s.threads.searchText({ query, limit: 1000, now: NOW });
      return { ids: page.items.map((t) => t.id), strategy: page.strategy };
    };
    for (let i = 0; i < 40; i++) await mail();
    await pass(30 * MINUTE);
    const some = (await search(store, "factura")).ids.slice(0, 3);
    await store.threads.act({ threadIds: some, action: "trash", signal: null, now: NOW });
    for (const m of (await store.debug.snapshot()).messages.slice(0, 20)) await store.sync.setBody(m.id, `cuerpo renovado ${m.id}`, null, { now: NOW, classifier: null });
    await pass(25 * MINUTE);
    // what a crash leaves: everything committed, and the index file of 55 minutes ago
    const crashed = `${path}.crashed`;
    db.exec(`VACUUM INTO '${crashed}'`);
    copyFileSync(`${path}.search`, `${crashed}.search`);
    expect(readFileSync(`${crashed}.search`).equals(saved)).toBe(true);
    vi.useRealTimers();

    const queries = ["zanahoria", "renovado", "factura", "in:all factura", "in:trash factura"];
    const fts = nodeStore(await openNodeMailbox(crashed), { instantSearch: false });
    cleanups.push(() => fts.close());
    expect((await fts.feed.head()).seq - from).toBeGreaterThanOrEqual(61);
    const expected: number[][] = [];
    for (const q of queries) expected.push((await search(fts, q)).ids);
    expect(expected[0]).toHaveLength(40);
    expect(expected[4]!.length).toBeGreaterThanOrEqual(some.length);

    const again = nodeStore(await openNodeMailbox(crashed), {});
    cleanups.push(() => again.close());
    expect(await again.instant!.settled()).toBe(true);
    expect(again.instant!.report.restore).toBeDefined();
    expect(again.instant!.report.build).toBeUndefined();
    for (const [i, q] of queries.entries()) expect(await search(again, q), q).toEqual({ ids: expected[i], strategy: expect.stringMatching(/^instant/) });
  }, 60_000);

  it("stays off when the host turns instant search off", async () => {
    const store = nodeStore(await openNodeMailbox(":memory:"), { instantSearch: false });
    cleanups.push(() => store.close());
    expect(store.instant).toBeNull();
  });
});
