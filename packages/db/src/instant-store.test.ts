/**
 * SqlMailStore with instant search: revision-gated routing (RAM only when it
 * is exactly at the store's revision, FTS5 otherwise), the background build,
 * catch-up after commits, snapshots across restarts (missing, damaged,
 * foreign, behind a pruned log), memory caps and compaction.
 */
import { generateDataset } from "@terno/mock-data";
import { defineSearchConformance, ingest, msg, type SearchCorpus } from "@terno/store/conformance";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { nodePlatform, openDatabase } from "./index";
import { cleanNodeTempFiles } from "./node-driver";
import { SqlMailStore, type SqlMailStoreOptions } from "./sql-store";

const NOW = Date.UTC(2026, 9, 22, 15, 30);
const root = mkdtempSync(join(tmpdir(), "terno-instant-store-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
const freshPath = () => join(mkdtempSync(join(root, `s${n++}-`)), "terno.db");

function open(path: string, instant: SqlMailStoreOptions["instantSearch"] = true, dbOptions: Parameters<typeof openDatabase>[1] = {}) {
  return new SqlMailStore(openDatabase(path, dbOptions), { instantSearch: instant, platform: nodePlatform });
}

async function seeded(path: string, threads = 300, instant: SqlMailStoreOptions["instantSearch"] = true) {
  const store = open(path, instant);
  await store.dev.seed(generateDataset({ threads, accounts: 2, seed: 9, now: NOW }), { now: NOW });
  return store;
}

const ids = async (store: SqlMailStore, query: string, limit = 1000) => {
  const page = await store.threads.searchText({ query, limit, now: NOW });
  return { ids: page.items.map((t) => t.id), strategy: page.strategy };
};

describe("search conformance with instant search on", () => {
  let store: SqlMailStore;
  beforeAll(async () => {
    store = open(freshPath());
    await store.dev.seed(generateDataset({ threads: 2500, accounts: 4, seed: 11, now: NOW }), { now: NOW });
    expect(await store.instant!.settled()).toBe(true);
  }, 120_000);
  afterAll(async () => {
    await store.close();
  });

  defineSearchConformance("SqlMailStore (instant)", async () => ({
    now: NOW,
    corpus: async (): Promise<SearchCorpus> => {
      const s = await store.debug.snapshot();
      return { messages: s.search.messages, threads: s.search.threads, accounts: s.accounts, categories: s.categories };
    },
    search: async (query, scope, cursor, limit) => {
      const page = await store.threads.searchText({ query, ...scope, cursor, limit, now: NOW });
      return { threadIds: page.items.map((t) => t.id), nextCursor: page.nextCursor, strategy: page.strategy };
    },
  }));

  it("answered from RAM, exactly at the store's revision", async () => {
    const page = await store.threads.searchText({ query: "factura", limit: 10, now: NOW });
    expect(page.strategy).toMatch(/^instant:/);
    expect(page.revision).toEqual(await store.feed.head());
    expect(page.complete).toBe(true);
    expect(store.capabilities.search).toBe("instant+fts5");
  });
});

describe("routing", () => {
  it("FTS5 answers until the index is current, then RAM, with the same results", async () => {
    const store = await seeded(freshPath());
    const before = await ids(store, "factura");
    expect(before.strategy).not.toMatch(/^instant/);
    expect(await store.instant!.settled()).toBe(true);
    const after = await ids(store, "factura");
    expect(after.strategy).toMatch(/^instant/);
    expect(after.ids).toEqual(before.ids);
    await store.close();
  });

  it("a write is searchable at once: FTS5 answers while the index catches up after the commit", async () => {
    const store = await seeded(freshPath());
    await store.instant!.settled();
    const [account] = (await store.accounts.list()).map((a) => a.id);
    await ingest(store, [msg({ accountId: account!, subject: "Zanahoria morada" })]);
    const now = await ids(store, "zanahoria");
    expect(now.ids).toHaveLength(1);
    expect(now.strategy).not.toMatch(/^instant/);
    await store.instant!.settled();
    expect(await ids(store, "zanahoria")).toEqual({ ids: now.ids, strategy: expect.stringMatching(/^instant/) });
    // and a delete leaves All Mail the same way (plan 64: a search looks everywhere, Trash too)
    await store.threads.act({ threadIds: now.ids, action: "trash", signal: null, now: NOW });
    expect((await ids(store, "in:all zanahoria")).ids).toEqual([]);
    await store.instant!.settled();
    expect(await ids(store, "in:all zanahoria")).toEqual({ ids: [], strategy: expect.stringMatching(/^instant/) });
    expect((await ids(store, "in:trash zanahoria")).ids).toEqual(now.ids);
    expect(await ids(store, "zanahoria")).toEqual({ ids: now.ids, strategy: expect.stringMatching(/^instant/) });
    await store.close();
  });

  it("over its memory cap the index gives up and FTS5 keeps answering", async () => {
    const warnings: string[] = [];
    const store = new SqlMailStore(openDatabase(freshPath()), {
      instantSearch: { memory: { steadyBytes: 256 * 1024, peakBytes: 512 * 1024 } },
      platform: nodePlatform,
      log: (level, message) => void (level === "warn" && warnings.push(message)),
    });
    await store.dev.seed(generateDataset({ threads: 300, accounts: 2, seed: 9, now: NOW }), { now: NOW });
    expect(await store.instant!.settled()).toBe(false);
    expect(store.instant!.report).toMatchObject({ state: "disabled", disabled: expect.stringMatching(/cap/) });
    expect(warnings.some((w) => /disabled/.test(w))).toBe(true);
    const r = await ids(store, "factura");
    expect(r.strategy).not.toMatch(/^instant/);
    expect(r.ids.length).toBeGreaterThan(0);
    await store.close();
  });

  it("closing while the index builds stops it and releases its lease", async () => {
    const path = freshPath();
    const seed = await seeded(path, 600, false);
    await seed.close();
    const store = open(path);
    await new Promise((r) => setTimeout(r, 5));
    await store.close();
    const db = openDatabase(path);
    expect(db.get<{ c: number }>("SELECT count(*) AS c FROM search_leases")!.c).toBe(0);
    db.close();
  });

  it("compacts tombstones in the background and keeps answering the same", async () => {
    const store = await seeded(freshPath(), 600);
    await store.instant!.settled();
    const messages = (await store.debug.snapshot()).messages.slice(0, 2600);
    for (let i = 0; i < messages.length; i += 200) {
      for (const m of messages.slice(i, i + 200)) await store.sync.setBody(m.id, `cuerpo renovado ${m.id} factura`, null, { now: NOW, classifier: null });
    }
    await store.instant!.settled();
    const fts = await ids(store, "renovado");
    for (let i = 0; i < 400 && store.instant!.report.compactions === 0; i++) await new Promise((r) => setTimeout(r, 10));
    expect(store.instant!.report.compactions).toBeGreaterThan(0);
    await store.instant!.settled();
    const ram = await ids(store, "renovado");
    expect(ram.strategy).toMatch(/^instant/);
    expect(ram.ids).toEqual(fts.ids);
    await store.close();
  }, 60_000);
});

describe("snapshots", () => {
  it("close writes one atomically; the next start restores it and replays writes made meanwhile before answering", async () => {
    const path = freshPath();
    let store = await seeded(path);
    await store.instant!.settled();
    await store.close();
    expect(existsSync(`${path}.search`)).toBe(true);
    expect(readdirSync(join(path, "..")).filter((f) => f.endsWith(".tmp"))).toEqual([]);
    // a write while the index isn't running (another process, an older version)
    store = open(path, false);
    const [account] = (await store.accounts.list()).map((a) => a.id);
    await ingest(store, [msg({ accountId: account!, subject: "Escrito sin índice" })]);
    await store.close();

    store = open(path);
    expect(await store.instant!.settled()).toBe(true);
    expect(store.instant!.report.restore).toBeDefined();
    expect(store.instant!.report.build).toBeUndefined();
    const r = await ids(store, "indice escrito");
    expect(r.strategy).toMatch(/^instant/);
    expect(r.ids).toHaveLength(1);
    await store.close();
  });

  it("a missing, truncated, bit-flipped or foreign snapshot is never trusted: the index rebuilds", async () => {
    const path = freshPath();
    let store = await seeded(path);
    await store.instant!.settled();
    const expected = await ids(store, "factura");
    await store.close();
    const good = readFileSync(`${path}.search`);
    const other = freshPath();
    const o = await seeded(other, 50);
    await o.instant!.settled();
    await o.close();
    const flipped = Buffer.from(good);
    flipped[flipped.length >> 1]! ^= 1;
    const cases: [string, (() => void)][] = [
      ["missing", () => rmSync(`${path}.search`)],
      ["truncated", () => writeFileSync(`${path}.search`, good.subarray(0, good.length >> 1))],
      ["bit-flipped", () => writeFileSync(`${path}.search`, flipped)],
      ["garbage", () => writeFileSync(`${path}.search`, "hola")],
      ["another database's", () => copyFileSync(`${other}.search`, `${path}.search`)],
    ];
    for (const [label, damage] of cases) {
      damage();
      store = open(path);
      expect(await store.instant!.settled(), label).toBe(true);
      expect(store.instant!.report.restore, label).toBeUndefined();
      expect(store.instant!.report.build, label).toBeDefined();
      expect(await ids(store, "factura"), label).toEqual({ ids: expected.ids, strategy: expect.stringMatching(/^instant/) });
      await store.close();
    }
  }, 60_000);

  it("a snapshot that can't be written leaves the index serving (retried later)", async () => {
    const warnings: string[] = [];
    const store = new SqlMailStore(openDatabase(freshPath()), {
      instantSearch: true,
      platform: { ...nodePlatform, files: { ...nodePlatform.files!, replace: async () => Promise.reject(new Error("disk full")) } },
      log: (level, message) => void (level === "warn" && warnings.push(message)),
    });
    await store.dev.seed(generateDataset({ threads: 200, accounts: 2, seed: 9, now: NOW }), { now: NOW });
    expect(await store.instant!.settled()).toBe(true);
    for (let i = 0; i < 200 && !warnings.length; i++) await new Promise((r) => setTimeout(r, 10));
    expect(warnings).toContain("could not write the search snapshot");
    expect((await ids(store, "factura")).strategy).toMatch(/^instant/);
    expect(store.instant!.report).toMatchObject({ state: "ready", rebuilds: 0 });
    await store.close();
  });

  it("a snapshot behind a pruned log is discarded and rebuilt", async () => {
    const path = freshPath();
    let store = await seeded(path);
    await store.instant!.settled();
    await store.close();
    // a tiny log: these writes prune past the snapshot's revision
    store = new SqlMailStore(openDatabase(path, { searchLogBytes: 64 }));
    const [account] = (await store.accounts.list()).map((a) => a.id);
    for (let i = 0; i < 20; i++) await ingest(store, [msg({ accountId: account!, subject: `Podado ${i}` })]);
    await store.close();
    store = open(path);
    expect(await store.instant!.settled()).toBe(true);
    expect(store.instant!.report.build).toBeDefined();
    expect((await ids(store, "podado")).ids).toHaveLength(20);
    await store.close();
  });

  it("plan 557: removes dead-PID orphaned temp files left by crashed snapshot writes after restore", async () => {
    const path = freshPath();
    let store = await seeded(path);
    await store.instant!.settled();
    await store.close();

    const dir = dirname(path);
    const snap = `${path}.search`;
    const base = basename(snap);
    const chunk = Buffer.alloc(1024 * 1024, 0x5a);
    const deadPids = [999997, 999998, 999999].map((p) => (p === process.pid ? p + 10 : p));
    const deadSet = new Set(deadPids);
    const orphans = [
      `${base}.${deadPids[0]}.deadbeef.tmp`,
      `${base}.${deadPids[1]}.cafebabe.tmp`,
      `${base}.${deadPids[2]}.01234567.tmp`,
    ];
    for (const name of orphans) writeFileSync(join(dir, name), chunk);

    const realKill = process.kill.bind(process);
    const killSpy = vi.spyOn(process, "kill").mockImplementation(((pid: number, signal?: string | number) => {
      if (signal === 0 && deadSet.has(pid)) throw Object.assign(new Error("ESRCH"), { code: "ESRCH" });
      return realKill(pid, signal as never);
    }) as typeof process.kill);
    try {
      store = open(path);
      expect(await store.instant!.settled()).toBe(true);
      await store.instant!.idle();
      expect(store.instant!.report.restore).toBeDefined();
      expect(store.instant!.report.build).toBeUndefined();

      const remaining = readdirSync(dir).filter((f) => f.endsWith(".tmp"));
      const remainingBytes = remaining.reduce((sum, f) => sum + statSync(join(dir, f)).size, 0);
      await store.close();
      expect({ count: remaining.length, bytes: remainingBytes }).toEqual({ count: 0, bytes: 0 });
    } finally {
      killSpy.mockRestore();
    }
  });

  it("plan 557: keeps live-PID fresh temps (including EPERM) and own-PID temps even when stale, while removing stale other-PID temps", async () => {
    const dir = mkdtempSync(join(root, "clean-liveness-"));
    const snap = join(dir, "terno.db.search");
    const base = basename(snap);
    const now = Date.now();
    const twoHoursAgo = new Date(now - 2 * 60 * 60_000);
    const fiveMinAgo = new Date(now - 5 * 60_000);

    const ownFresh = join(dir, `${base}.${process.pid}.11111111.tmp`);
    const ownStale = join(dir, `${base}.${process.pid}.22222222.tmp`);
    const otherLivePid = process.ppid > 0 && process.ppid !== process.pid ? process.ppid : process.pid + 1;
    const otherFresh = join(dir, `${base}.${otherLivePid}.33333333.tmp`);
    const otherStale = join(dir, `${base}.${otherLivePid}.44444444.tmp`);
    const epermPid = [777777, 777778, 777779].find((p) => p !== process.pid && p !== otherLivePid)!;
    const epermFresh = join(dir, `${base}.${epermPid}.55555555.tmp`);
    const epermStale = join(dir, `${base}.${epermPid}.66666666.tmp`);

    for (const f of [ownFresh, ownStale, otherFresh, otherStale, epermFresh, epermStale]) writeFileSync(f, "tmp");
    utimesSync(ownFresh, fiveMinAgo, fiveMinAgo);
    utimesSync(ownStale, twoHoursAgo, twoHoursAgo);
    utimesSync(otherFresh, fiveMinAgo, fiveMinAgo);
    utimesSync(otherStale, twoHoursAgo, twoHoursAgo);
    utimesSync(epermFresh, fiveMinAgo, fiveMinAgo);
    utimesSync(epermStale, twoHoursAgo, twoHoursAgo);

    const realKill = process.kill.bind(process);
    const killSpy = vi.spyOn(process, "kill").mockImplementation(((pid: number, signal?: string | number) => {
      if (signal === 0 && pid === epermPid) throw Object.assign(new Error("EPERM"), { code: "EPERM" });
      if (signal === 0 && pid === otherLivePid) return true;
      return realKill(pid, signal as never);
    }) as typeof process.kill);
    try {
      await nodePlatform.files!.clean!(snap);
    } finally {
      killSpy.mockRestore();
    }

    expect(existsSync(ownFresh)).toBe(true);
    expect(existsSync(ownStale)).toBe(true);
    expect(existsSync(otherFresh)).toBe(true);
    expect(existsSync(otherStale)).toBe(false);
    expect(existsSync(epermFresh)).toBe(true);
    expect(existsSync(epermStale)).toBe(false);
  });

  it("plan 557: never deletes directories or unrelated files, handles missing dirs and special basenames, and preserves symlinked parents", async () => {
    const dir = mkdtempSync(join(root, "clean-safety-"));
    const snap = join(dir, "my (mail)+[1].db.search");
    const base = basename(snap);

    const fakeDir = join(dir, `${base}.999998.cafebabe.tmp`);
    mkdirSync(fakeDir);

    const keepFiles = [
      snap,
      join(dir, "other.tmp"),
      join(dir, `${base}.tmp`),
      join(dir, `${base}.bak`),
      join(dir, `${base}.0.deadbeef.tmp`),
      join(dir, `${base}.999999.nothex88.tmp`),
      join(dir, `${base}.999999.deadbee.tmp`),
      join(dir, `${base}.999999.deadbeef0.tmp`),
      join(dir, `${base}.999999.deadbeef.tmp.keep`),
      join(dir, `my XmailX+X1X.db.search.999999.deadbeef.tmp`),
    ];
    for (const f of keepFiles) writeFileSync(f, "keep");

    const deadFile = join(dir, `${base}.999997.abcd1234.tmp`);
    writeFileSync(deadFile, "orphan");

    let link: string | null = null;
    const target = join(dir, "keep-target.txt");
    writeFileSync(target, "important");
    try {
      link = join(dir, `${base}.999999.deadbeef.tmp`);
      symlinkSync(target, link);
    } catch (error) {
      if (process.platform !== "win32" || (error as NodeJS.ErrnoException).code !== "EPERM") throw error;
      link = null;
    }

    await cleanNodeTempFiles(snap, { isPidAlive: () => false });

    expect(existsSync(deadFile)).toBe(false);
    expect(existsSync(fakeDir)).toBe(true);
    for (const f of keepFiles) expect(existsSync(f), basename(f)).toBe(true);
    if (link) {
      expect(existsSync(link)).toBe(true);
      expect(readFileSync(target, "utf8")).toBe("important");
    }

    // symlinked ".." parent: cleanup must target the writer's resolved directory, never the lexically collapsed parent
    if (process.platform !== "win32") {
      const parentCase = mkdtempSync(join(root, "clean-symlink-parent-"));
      const realParent = join(parentCase, "real");
      const realNested = join(realParent, "nested");
      const container = join(parentCase, "container");
      mkdirSync(realNested, { recursive: true });
      mkdirSync(container, { recursive: true });
      symlinkSync(realNested, join(container, "link"));

      const realOrphan = join(realParent, "terno.db.search.999997.deadbeef.tmp");
      const lexicalTwin = join(container, "terno.db.search.999997.deadbeef.tmp");
      writeFileSync(realOrphan, "real-orphan");
      writeFileSync(lexicalTwin, "wrong-dir");

      await cleanNodeTempFiles(`${container}/link/../terno.db.search`, { isPidAlive: () => false });
      expect(existsSync(realOrphan)).toBe(false);
      expect(existsSync(lexicalTwin)).toBe(true);
    }

    // missing directory returns cleanly
    await expect(cleanNodeTempFiles(join(dir, "missing-subdir", "terno.db.search"))).resolves.toBeUndefined();
  });
});
