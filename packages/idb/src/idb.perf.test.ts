import "fake-indexeddb/auto";
import { REMINDERS_MAX } from "@terno/core";
import { generateDataset } from "@terno/mock-data";
import { markOrder, type FolderCountCursor, type FolderExportCursor, type Platform } from "@terno/store";
import { msg } from "@terno/store/conformance";
import { afterAll, beforeAll, expect, it } from "vitest";
import { machineBusy, sampleAsync, sampleSync, settle, watchLoop, type Sample } from "../../db/src/test/timing";
import { confirmRebuilt, countFolderMessages, rebuildFolders, refreshFolders } from "./folders";
import { exportIds, pendingAfter, stretch } from "./folder-export";
import { T, type Ctx } from "./mail";
import { IdbMailStore } from "./store";

/**
 * IndexedDB adapter gates at ~50k messages (fake-indexeddb in Node: the
 * adapter's own CPU and event-loop stalls; browser timings are web-perf's).
 * On a quiet machine every timing is wall clock and every count, walk and
 * bulk change is timed once, as ever. On a busy one (timing.ts) pages the
 * OS held count at their CPU time while that is rare in a walk; a single
 * timing leaves out the time the loop was busy with the thread off a CPU
 * (this store has no synchronous waits to hide: a browser's main thread
 * can't block, and fake-indexeddb is JS on this thread); warm reads are the
 * median of three, the dense/empty case runs three times, and rare stalls
 * the OS held are excused.
 */
const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const MULT = Number(env.PERF_BUDGET_MULTIPLIER ?? "1");
const FRAME = 16;
const NOW = Date.UTC(2026, 9, 22, 15, 30);
const platform: Pick<Platform, "uuid" | "yield"> = { uuid: () => crypto.randomUUID(), yield: () => new Promise((r) => setTimeout(r, 0)) };
const name = `perf-${Date.now()}`;
let messages = 0;

/** the longest the event loop was busy without running a 1 ms timer while `fn` ran (the OS's own holds excused while rare) */
async function stalls<T>(budgetMs: number, fn: () => Promise<T>): Promise<{ result: T; maxStall: number; ms: number; descheduled: number }> {
  const loop = watchLoop(budgetMs);
  const started = performance.now();
  let stopped = false;
  try {
    const result = await fn();
    const r = loop.stop();
    stopped = true;
    return { result, maxStall: r.stall, ms: performance.now() - started, descheduled: r.descheduled.length };
  } finally {
    if (!stopped) loop.stop();
  }
}

/** how long `fn` took (on a busy machine, less the time the OS held the thread while it ran) */
async function timed<T>(fn: () => Promise<T>): Promise<{ result: T; ms: number }> {
  const s = await sampleAsync(fn);
  return { result: s.result, ms: machineBusy() ? s.cpu : s.wall };
}

/** a read timed once; on a busy machine three times, at the median (what it costs every time, not a moment the machine was busy) */
async function warm<T>(fn: () => Promise<T>): Promise<{ result: T; ms: number; first: number }> {
  const first = await timed(fn);
  if (!machineBusy()) return { ...first, first: first.ms };
  const ms = [first.ms, (await timed(fn)).ms, (await timed(fn)).ms].sort((a, b) => a - b)[1]!;
  return { result: first.result, ms, first: first.ms };
}

/** the best of a few runs: a stall from our code repeats every time, preemption by other processes doesn't */
async function bestOf<T>(n: number, fn: () => Promise<{ maxStall: number } & T>): Promise<{ maxStall: number } & T> {
  let best: ({ maxStall: number } & T) | null = null;
  for (let i = 0; i < n; i++) {
    const r = await fn();
    if (!best || r.maxStall < best.maxStall) best = r;
    if (best.maxStall <= FRAME * MULT) break;
  }
  return best!;
}

let store: IdbMailStore;
/** the dataset's busiest sender, and a thread of theirs */
let busiest: { email: string; threadId: number };
/** the rows as seeded (a snapshot of the whole store is a second at this size, and the tests put back what they change) */
let seeded: Awaited<ReturnType<IdbMailStore["debug"]["snapshot"]>>;
beforeAll(async () => {
  const data = generateDataset({ threads: 28_400, accounts: 8, seed: 42, now: NOW, bodyScale: 2 });
  store = await IdbMailStore.open({ name, factory: indexedDB, platform, instantSearch: false });
  messages = (await store.dev.seed(data, { now: NOW })).messageCount;
  seeded = await store.debug.snapshot();
  const counts = new Map<string, number>();
  for (const m of data.messages) if (!m.isSent) counts.set(m.from.email.toLowerCase(), (counts.get(m.from.email.toLowerCase()) ?? 0) + 1);
  const email = [...counts].sort((a, b) => b[1] - a[1])[0]![0];
  const page = await store.threads.searchText({ query: `from:${email}`, limit: 1, now: NOW });
  busiest = { email, threadId: page.items[0]!.id };
}, 900_000);
afterAll(async () => store?.close());

type MirrorTable = { rows: Map<unknown, Record<string, unknown>>; all(): Iterable<Record<string, unknown>>; get(...id: unknown[]): Record<string, unknown> | undefined; allocateId(): number; load(row: Record<string, unknown>): void; put(row: Record<string, unknown>): unknown; update(row: Record<string, unknown>, patch: Record<string, unknown>): unknown; delete(...id: unknown[]): unknown; deleteRow(row: Record<string, unknown>): void };
type Mirror = { tx<T>(fn: () => T): T; table(name: string): MirrorTable; takeCommit(): unknown; confirm(): void };
const mirrorOf = (s: IdbMailStore) => (s as unknown as { db: Mirror }).db;
/**
 * Rows written straight into the memory tables, for what's read next. Nothing persists them: fake-indexeddb's writes are
 * no part of any gate, and left pending the next command pays for all of them (a test's 300,000-member folders cost the
 * next test 466 s). The orders and indexes follow row changes either way. A store reopened reads what was persisted.
 */
function direct<T>(fn: (table: Mirror["table"]) => T, s = store): T {
  const db = mirrorOf(s);
  const result = db.tx(() => fn((n) => db.table(n)));
  db.takeCommit();
  db.confirm();
  return result;
}
const threadRewrite = (fn: (t: Record<string, unknown>) => Record<string, unknown>) => direct((table) => {
  const threads = table("threads");
  for (const t of threads.all()) threads.update(t, fn(t));
});

/** the median of a few warm runs: wall clock, the busy machine's holds excused as in the rest of this file */
async function medianOfRuns(fn: () => Promise<unknown>): Promise<number> {
  await fn();
  const samples: Sample[] = [];
  for (let i = 0; i < 5; i++) samples.push(await sampleAsync(fn));
  const { ms } = settle(samples);
  return [...ms].sort((a, b) => a - b)[Math.floor(ms.length / 2)]!;
}

// plan 239 (the Codex code review): days of new mail while a provider was down: the reader reads the queue a chunk at a time
// and orders it in one linear step, each within a frame
it("plan 239: a queue of 12,000 marks (a third live): a chunk of 1,000 read, and the whole ordered, each within a frame", async () => {
  const c = (store as unknown as { c: Ctx }).c;
  const marks = T(c, "ai_dated_mail");
  const received = [...T(c, "messages").all()].filter((m) => !m.is_sent && !m.is_draft).slice(0, 12_000);
  c.db.tx(() => {
    for (const m of received) marks.insert({ message_id: m.id, thread_id: m.thread_id, arrived_at: m.date, queued_at: NOW, source: (m.id as number) % 3 === 0 ? "live" : "scan" });
  });
  try {
    const raw = await store.dated.marks.raw(null, Infinity);
    expect(raw).toHaveLength(received.length);
    const mid = raw[Math.floor(raw.length / 2)]!;
    const checks: [string, () => Promise<unknown>][] = [
      ["a chunk of 1,000", () => store.dated.marks.raw({ arrivedAt: mid.arrivedAt, messageId: mid.messageId }, 1000)],
      ["the whole in reading order", async () => markOrder(raw)],
    ];
    for (const [label, fn] of checks) {
      const ms = await medianOfRuns(fn);
      expect(ms, `${label}: ${ms.toFixed(2)}ms`).toBeLessThanOrEqual(FRAME * MULT);
    }
  } finally {
    c.db.tx(() => {
      for (const m of received) marks.delete(m.id);
    });
  }
}, 900_000);

it("plan 87: 1,000 reminders on the longest conversations: the list, a slice of the answered check and the summaries within a frame", async () => {
  const ids = [...seeded.threads].sort((a, b) => b.messageCount - a.messageCount || a.id - b.id).slice(0, REMINDERS_MAX).map((t) => t.id);
  // set before every message: each one's answered check reads the whole conversation
  expect((await store.reminders.put(ids.map((threadId) => ({ threadId, dueAt: NOW + 86_400_000, kind: "noReply" as const, setAt: 0 })), REMINDERS_MAX)).ok).toBe(true);
  const list = await store.reminders.list();
  expect(list).toHaveLength(REMINDERS_MAX);
  const checks: [string, number, () => Promise<unknown>][] = [
    ["list", FRAME, () => store.reminders.list()],
    ["answered, 64", 8, () => store.reminders.answered(list.slice(0, 64))],
    ["summaries", FRAME, () => store.threads.summaries(list.map((r) => r.threadId))],
  ];
  for (const [label, budget, fn] of checks) {
    const ms = await medianOfRuns(fn);
    expect(ms, `${label}: ${ms.toFixed(2)}ms`).toBeLessThanOrEqual(budget * MULT);
  }
  await store.reminders.delete(ids);
}, 900_000);

it("plan 63: offers for the busiest sender within a frame, for every action; a sweep's page within one too", async () => {
  for (const action of ["archive", "trash", "spam"] as const) {
    const ms = await medianOfRuns(() => store.similar.offers([busiest.threadId], action));
    expect(ms, `offers ${action}: ${ms.toFixed(2)}ms`).toBeLessThanOrEqual(FRAME * MULT);
  }
  const ms = await medianOfRuns(() => store.similar.resolvePage({ kind: "sender", email: busiest.email }, "spam", [], null, 2000));
  expect(ms, `resolve page: ${ms.toFixed(2)}ms`).toBeLessThanOrEqual(FRAME * MULT);
  // plan 80: the Review list's Always offers
  const cat = (await store.categories.create(`Perf ${Date.now()}`, "amber")).id;
  const busy = await medianOfRuns(async () => {
    const { scopes } = await store.similar.scopes([busiest.threadId]);
    for (const scope of scopes) if (scope.kind === "subject" || scope.kind === "sender") await store.categorize.countScope(cat, scope, NOW);
  });
  expect(busy, `always offers, busiest sender: ${busy.toFixed(2)}ms`).toBeLessThanOrEqual(FRAME * MULT);
  await store.categories.delete(cat);
}, 900_000);

it("plan 63: one sender sent everything: offers, a sweep's pages, Always offers and numbered subjects (plans 80, 89) within a frame", async () => {
  const bot = "bot@notify.example";
  // every received message from one sender, and one domain and list (a second seed of this mailbox is 10 s; the buckets follow row changes)
  const before = new Map<unknown, Record<string, unknown>>();
  direct((table) => {
    const rows = table("messages");
    for (const m of rows.all()) {
      if (m.is_sent) continue;
      before.set(m.id, { from_email: m.from_email, from_domain: m.from_domain, list_id: m.list_id });
      rows.update(m, { from_email: bot, from_domain: "notify.example", list_id: "all.notify.example" });
    }
  });
  expect(before.size).toBeGreaterThan(40_000);
  try {
    const thread = (await store.threads.searchText({ query: `from:${bot}`, limit: 1, now: NOW })).items[0]!.id;
    for (const action of ["archive", "spam"] as const) {
      const ms = await medianOfRuns(() => store.similar.offers([thread], action));
      expect(ms, `dominant offers ${action}: ${ms.toFixed(2)}ms`).toBeLessThanOrEqual(FRAME * MULT);
    }
    const rareScope = { kind: "subject", email: bot, subject: "nothing has this subject" } as const;
    const rare = await medianOfRuns(() => store.similar.resolvePage(rareScope, "spam", [], null, 2000));
    expect(rare, `rare subject page: ${rare.toFixed(2)}ms`).toBeLessThanOrEqual(FRAME * MULT);
    const page = await medianOfRuns(() => store.similar.resolvePage({ kind: "sender", email: bot }, "spam", [], null, 2000));
    expect(page, `dominant page: ${page.toFixed(2)}ms`).toBeLessThanOrEqual(FRAME * MULT);
    // every page of the whole sweep: a later one reads on from the last (no reread of the bucket), the last ones as quick as the first
    const pages: number[] = [];
    for (let cursor: number | null = null; ; ) {
      const from: number | null = cursor;
      const s: Sample & { result: Awaited<ReturnType<typeof store.similar.resolvePage>> } = await sampleAsync(() => store.similar.resolvePage({ kind: "sender", email: bot }, "spam", [], from, 2000));
      pages.push(s.cpu);
      if (s.result.next === null) break;
      cursor = s.result.next;
    }
    expect(pages.length).toBeGreaterThan(15);
    const late = pages.slice(-5).sort((a, b) => a - b);
    expect(late[2]!, `late pages ${pages.slice(-5).map((ms) => ms.toFixed(2)).join(", ")}`).toBeLessThanOrEqual(FRAME * MULT);
    // plan 80: a count stops at the cap: a dominant sender (the snackbar's "All from" chip too) costs what its first matches do
    const cat = (await store.categories.create(`Perf ${Date.now()}`, "amber")).id;
    const all = await medianOfRuns(async () => {
      const { scopes } = await store.similar.scopes([thread]);
      for (const scope of scopes) if (scope.kind === "subject" || scope.kind === "sender") await store.categorize.countScope(cat, scope, NOW);
    });
    expect(all, `always offers, one sender: ${all.toFixed(2)}ms`).toBeLessThanOrEqual(FRAME * MULT);
    const rareCount = await medianOfRuns(() => store.categorize.countScope(cat, rareScope, NOW));
    expect(rareCount, `rare subject count, one sender: ${rareCount.toFixed(2)}ms`).toBeLessThanOrEqual(FRAME * MULT);
    // plan 89: a subject with numbers nothing has: every message of the sender is tested (the text around the numbers first)
    const numbered = { kind: "subject", email: bot, subject: "Factura 1 vencida hoy" } as const;
    const count = await medianOfRuns(() => store.categorize.countScope(cat, numbered, NOW));
    expect(count, `rare numbered subject count: ${count.toFixed(2)}ms`).toBeLessThanOrEqual(FRAME * MULT);
    const numberedPage = await medianOfRuns(() => store.similar.resolvePage(numbered, "spam", [], null, 2000));
    expect(numberedPage, `rare numbered subject page: ${numberedPage.toFixed(2)}ms`).toBeLessThanOrEqual(FRAME * MULT);
    // one the mailbox is full of: "Tu pedido N …"
    const hit = await medianOfRuns(() => store.categorize.countScope(cat, { kind: "subject", email: bot, subject: "Tu pedido 1 está en camino" }, NOW));
    expect(hit, `numbered subject count: ${hit.toFixed(2)}ms`).toBeLessThanOrEqual(FRAME * MULT);
    await store.categories.delete(cat);
  } finally {
    direct((table) => {
      const rows = table("messages");
      for (const [id, was] of before) rows.update(rows.get(id)!, was);
    });
  }
}, 900_000);

it("the exact scan never stalls the event loop and lets commands through (field-only and body searches)", async () => {
  expect(messages).toBeGreaterThan(48_000);
  // plan 140: an address decides on the row, without a body; a group is still one pass
  for (const query of ["subject:zzqxjv", "from:nadie-de-aqui", "presupuesto zzqxjv", "nadie@nowhere.example ", "nadie@nowhere.example,otra@nowhere.example ", "zzqxjv,yyqxjv "]) {
    const r = await bestOf(3, async () => {
      let commandMs = Infinity;
      const run = await stalls(FRAME * MULT, async () => {
        const search = store.threads.searchText({ query, limit: 100, now: NOW });
        // a command issued while the scan runs answers without waiting for all of it
        commandMs = (await timed(() => store.settings.set("probe", performance.now()))).ms;
        return search;
      });
      return { ...run, commandMs };
    });
    console.log(`scan ${query}: ${Math.round(r.ms)} ms, max stall ${r.maxStall.toFixed(1)} ms, concurrent command ${r.commandMs.toFixed(1)} ms`);
    expect(r.result.items).toEqual([]);
    expect(r.result.strategy).toBe("scan");
    expect(r.maxStall, `${query}: max stall`).toBeLessThanOrEqual(FRAME * MULT);
    expect(r.commandMs, `${query}: a command during the scan`).toBeLessThanOrEqual(50 * MULT);
  }
}, 900_000);

it("an index rebuild reads the store once in order: bounded CPU, no stall", async () => {
  await store.close();
  const cpuUsage = (globalThis as unknown as { process: { cpuUsage(prev?: { user: number; system: number }): { user: number; system: number } } }).process.cpuUsage;
  // opening: memory is built in slices (fake-indexeddb's own getAll clones synchronously; Chromium does it off the main thread)
  const opened = await stalls(FRAME * 2 * MULT, async () => {
    store = await IdbMailStore.open({ name, factory: indexedDB, platform, instantSearch: { sliceMs: 4 } });
    await store.whenLoaded();
  });
  const cpu = cpuUsage();
  const r = await stalls(FRAME * 2 * MULT, async () => expect(await store.instant!.settled(900_000)).toBe(true));
  const used = cpuUsage(cpu);
  const cpuMs = (used.user + used.system) / 1000;
  console.log(`open at ${messages} messages: ${Math.round(opened.ms)} ms, max stall ${opened.maxStall.toFixed(1)} ms; rebuild: ${Math.round(r.ms)} ms wall, ${Math.round(cpuMs)} ms CPU, max stall ${r.maxStall.toFixed(1)} ms (${r.descheduled} descheduled)`);
  expect(r.maxStall, "rebuild max stall").toBeLessThanOrEqual(FRAME * 2 * MULT);
  // linear in the mailbox: one ordered enumeration, ~0.05 ms of CPU per message measured (the per-page key sort made it quadratic)
  expect(cpuMs / messages, "rebuild CPU per message").toBeLessThanOrEqual(0.1 * MULT);
}, 900_000);

it("select all N pages seek, never rescan: a 28,000-thread view, account and category page in bounded time", async () => {
  const all = seeded.threads;
  const account = all[0]!.accountId;
  const cat = (await store.categories.create("Todo", "rose")).id;
  const members = all.map((t) => ({ thread_id: t.id, category_id: cat, added_by: "filter", added_at: NOW, batch_id: null }));
  direct((table) => members.forEach((m) => table("thread_categories").put(m)));
  for (const [label, scope] of [
    ["all", { view: "all" as const }],
    ["account", { view: "all" as const, accountId: account }],
    ["category", { view: "all" as const, categoryId: cat }],
  ] as const) {
    for (const limit of [500, 100]) {
      const samples: Sample[] = [];
      const seen: number[] = [];
      for (let after = 0; ; ) {
        const s = await sampleAsync(() => store.threads.scopeIds({ ...scope, after, limit }));
        samples.push(s);
        seen.push(...s.result);
        if (s.result.length < limit) break;
        after = s.result[s.result.length - 1]!;
      }
      const pages = settle(samples).ms;
      const sorted = [...pages].sort((a, b) => a - b);
      const total = pages.reduce((a, b) => a + b, 0);
      console.log(`scope ${label}, pages of ${limit}: ${seen.length} ids in ${pages.length} pages, ${total.toFixed(1)} ms in all, max ${sorted.at(-1)!.toFixed(2)} ms`);
      expect(seen.length).toBe(await store.threads.scopeCount({ ...scope, limit: 1_000_000 }));
      // a page is a seek and at most a page of rows (plus the ones the view filters out), never the whole mailbox:
      // walking all of it costs about one pass, whatever the page size (rescanning per page cost ~130 ms in pages of 100)
      expect(total, `${label} / ${limit}: all pages`).toBeLessThanOrEqual(25 * MULT);
      expect(sorted.at(-1)!, `${label} / ${limit}: one page`).toBeLessThanOrEqual(FRAME * MULT);
    }
  }
  direct((table) => members.forEach((m) => table("thread_categories").deleteRow(table("thread_categories").get(m.thread_id, cat)!)));
  await store.categories.delete(cat);
}, 900_000);

it("plan 107: an .mbox export's id stretches seek, never rescan: an account and a 28,000-thread folder (members in reverse) in bounded time (Codex code review #9)", async () => {
  const all = seeded.threads;
  const account = all[0]!.accountId;
  // every thread a member, written newest id first (the index's order is the reverse of the ids')
  const rows = [...all].sort((a, b) => b.id - a.id).map((t) => ({ thread_id: t.id, account_id: account, folder: "Export", last_date: 0, unread: 0 }));
  direct((table) => rows.forEach((r) => table("thread_folders").put(r)));
  try {
    // a stretch's limit bounds threads visited and messages looked at together (Codex code review round 2 #6)
    const perThread = new Map<number, number>();
    for (const m of seeded.messages) perThread.set(m.threadId, (perThread.get(m.threadId) ?? 0) + 1);
    const work = (threads: readonly { id: number }[]) => threads.reduce((n, t) => n + Math.max(1, perThread.get(t.id) ?? 0), 0);
    for (const [label, target, expected] of [
      ["folder", { accountId: account, folder: "Export" }, work(all)],
      ["account", { accountId: account, view: "archive" as const }, work(all.filter((t) => t.accountId === account))],
    ] as const) {
      for (const limit of [200, 5000]) {
        const samples: Sample[] = [];
        let reading = 0;
        for (let after: FolderExportCursor | null = null; ; ) {
          const s = await sampleAsync(() => store.folderExport.ids(target, after, limit));
          samples.push(s);
          if (s.result.next === null) break;
          if (s.result.next.thread < 0) reading++;
          after = s.result.next;
        }
        const pages = settle(samples).ms;
        const sorted = [...pages].sort((a, b) => a - b);
        const total = pages.reduce((a, b) => a + b, 0);
        console.log(`export ${label}, stretches of ${limit}: ${pages.length} stretches, ${total.toFixed(1)} ms in all, max ${sorted.at(-1)!.toFixed(2)} ms`);
        // a call that only read on in members whose order was still being built moves no stretch (Codex code review round 8 #5)
        expect(pages.length - reading).toBe(Math.floor(expected / limit) + 1);
        // rescanning every member per stretch cost ~12.5 million visits in stretches of 200 at 50,000
        expect(total, `${label} / ${limit}: all stretches`).toBeLessThanOrEqual(60 * MULT);
        expect(sorted.at(-1)!, `${label} / ${limit}: one stretch`).toBeLessThanOrEqual(FRAME * MULT);
      }
    }
  } finally {
    direct((table) => rows.forEach((r) => table("thread_folders").deleteRow(r)));
  }
}, 900_000);

it("plan 107: while 300,000-member folders' orders are still being built, an export and a count read their members a bounded run a call, each once and in order (Codex code review round 8 #5)", async () => {
  // a store of its own: over a million writes that aren't this gate's, and nothing else here needs these rows
  const own = await IdbMailStore.open({ name: `${name}-members`, factory: indexedDB, platform, instantSearch: false });
  await own.whenLoaded();
  const c = (own as unknown as { c: Ctx }).c;
  const account = (await own.accounts.create({ kind: "gmail", email: "members@example.com", displayName: "Members", color: "brown", now: 0 })).account.id;
  const N = 300_000;
  // empty threads (nothing to read in them): what's timed is the walk of the members, written in reverse
  const threads = Array.from({ length: N }, (_, i) => ({ id: 50_000_000 + N - i, account_id: account, last_date: 0, message_count: 0, unread_count: 0 }));
  // a folder each, so neither finds the other's order built
  const rows = ["Big", "Big2"].flatMap((folder) => threads.map((t) => ({ thread_id: t.id, account_id: account, folder, last_date: 0, unread: 0 })));
  direct((table) => {
    threads.forEach((t) => table("threads").put(t));
    rows.forEach((r) => table("thread_folders").put(r));
  }, own);
  try {
    for (const run of ["export", "count"] as const) {
      const samples: Sample[] = [];
      const seen: number[] = [];
      let pending = 0;
      if (run === "export") {
        // the stretches back to back, no turn between: the order's build gets no background time
        for (let after = 0; ; ) {
          let top: number[] | null = null;
          samples.push(sampleSync(() => (top = stretch(c, { accountId: account, folder: "Big" }, after, 200))));
          if (top === null) { pending++; after = pendingAfter(after); continue; }
          const got: number[] = top;
          seen.push(...got);
          if (got.length < 200) break;
          after = got.at(-1)!;
        }
        expect(seen.length).toBe(N);
        for (let i = 1; i < seen.length; i++) if (seen[i]! <= seen[i - 1]!) throw new Error(`out of order at ${i}`);
      } else {
        for (let at: FolderCountCursor | null = null; ; ) {
          let r!: { messages: number; next: FolderCountCursor | null };
          samples.push(sampleSync(() => (r = countFolderMessages(c, account, ["Big2"], at, 2000))));
          if (r.next && r.next.after[0]! < 0) pending++;
          if (!r.next) break;
          at = r.next;
        }
      }
      const ms = settle(samples).ms.sort((a, b) => a - b);
      console.log(`${run} while the order builds: ${samples.length} calls (${pending} reading members), max ${ms.at(-1)!.toFixed(2)} ms`);
      // before: the first call walked and sorted every member at once
      expect(ms.at(-1)!, `${run}: one call`).toBeLessThanOrEqual(FRAME * MULT);
      expect(pending, `${run}: read while the order was being built`).toBeGreaterThan(0);
    }
  } finally {
    await own.close();
  }
}, 900_000);

/** The biggest account's every thread (out of Trash and Spam) a member of `folder`, written as the store's membership rows. */
function fileBiggestAccount(folder: string, all: readonly { id: number; accountId: number; inTrash: boolean; inSpam: boolean; lastDate?: number }[]): { account: number; size: number } {
  const byAccount = new Map<number, number>();
  for (const t of all) if (!t.inTrash && !t.inSpam) byAccount.set(t.accountId, (byAccount.get(t.accountId) ?? 0) + 1);
  const [account, size] = [...byAccount].sort((a, b) => b[1] - a[1])[0]!;
  direct((table) => {
    const threads = table("threads");
    for (const t of all) {
      if (t.accountId !== account || t.inTrash || t.inSpam) continue;
      const row = threads.get(t.id)!;
      table("thread_folders").put({ thread_id: t.id, account_id: account, folder, last_date: row.last_date, unread: (row.unread_count as number) > 0 ? 1 : 0 });
    }
  });
  return { account, size };
}

it("an account's own folders (plan 68) page from their members: big, sparse, empty, deep, filtered, select all and counts within a frame", async () => {
  const all = seeded.threads;
  // the biggest account's every thread in one folder: its memberships, what these reads page from
  const { account, size } = fileBiggestAccount("Label_everything", all);
  const listedBeforeFolder = (await store.folders.list()).filter((f) => f.accountId === account).map(({ key, path, selectable }) => ({ key, path, selectable }));
  await store.folders.replace(account, [...listedBeforeFolder, { key: "Label_everything", path: ["Everything"], selectable: true }]);
  const folder = { view: "all" as const, accountId: account, folder: "Label_everything" };
  const first = await store.threads.list({ ...folder, limit: 100, now: NOW });
  expect(first.items.length).toBe(100);
  const pages: Sample[] = [];
  let cursor = first.nextCursor;
  let seen = first.items.length;
  while (cursor) {
    const s = await sampleAsync(() => store.threads.list({ ...folder, cursor: cursor!, limit: 100, now: NOW }));
    pages.push(s);
    seen += s.result.items.length;
    cursor = s.result.nextCursor;
  }
  const pageMs = settle(pages).ms.sort((a, b) => a - b);
  console.log(`folder of ${size}: ${pages.length + 1} pages, max ${pageMs.at(-1)!.toFixed(2)} ms`);
  expect(pageMs.at(-1)!, "a folder page").toBeLessThanOrEqual(FRAME * MULT);
  for (const [label, read] of [
    ["first page (warm)", () => store.threads.list({ ...folder, limit: 100, now: NOW })],
    ["unread only", () => store.threads.list({ ...folder, filter: "unread", limit: 100, now: NOW })],
    ["sparse folder", async () => store.threads.list({ view: "all", accountId: account, folder: (await store.folders.list()).find((f) => f.accountId === account && f.key !== "Label_everything")?.key ?? "Label_nothing", limit: 100, now: NOW })],
    ["empty folder", () => store.threads.list({ view: "all", accountId: account, folder: "Label_nothing", limit: 100, now: NOW })],
    ["count", () => store.threads.scopeCount({ ...folder, limit: 100_001 })],
    ["counts (sidebar)", () => store.threads.counts(NOW)],
  ] as const) {
    const r = await warm(read as () => Promise<unknown>);
    console.log(`folder ${label}: ${r.ms.toFixed(2)} ms`);
    expect(r.ms, `folder ${label}`).toBeLessThanOrEqual(FRAME * MULT);
  }
  // Codex R26: "Waiting" in a folder older than its window stops at once
  const expired = await warm(() => store.threads.list({ ...folder, filter: "waiting", limit: 100, now: NOW + 400 * 86_400_000 }));
  console.log(`folder waiting, all of it older than the window: ${expired.ms.toFixed(2)} ms`);
  expect(expired.result.items).toHaveLength(0);
  expect(expired.ms, "folder waiting, all of it older than the window").toBeLessThanOrEqual(0.25 * MULT);
  // Codex R11: "Unread" in a folder where everything is read walks only its (no) unread memberships, never the folder
  const tables = (store as unknown as { c: { db: { tx<T>(fn: () => T): T; table(name: string): { rows: Map<unknown, Record<string, unknown>>; put(row: Record<string, unknown>): unknown } } } }).c.db;
  const memberships = [...tables.table("thread_folders").rows.values()].filter((r) => r.account_id === account);
  const unreadThreads = [...tables.table("threads").rows.values()].filter((t) => t.account_id === account && (t.unread_count as number) > 0);
  direct(() => {
    memberships.forEach((r) => tables.table("thread_folders").put({ ...r, unread: 0 }));
    unreadThreads.forEach((t) => tables.table("threads").put({ ...t, unread_count: 0 }));
  });
  const allRead = await warm(() => store.threads.list({ ...folder, filter: "unread", limit: 100, now: NOW }));
  console.log(`folder unread only, all of it read: ${allRead.ms.toFixed(2)} ms`);
  expect(allRead.ms, "folder unread only, all of it read").toBeLessThanOrEqual(0.25 * MULT);
  // Codex R12: and where all of it is unread, every page after the first reads the kept order (never a sort per page);
  // (the account's threads as they are now, all read: put back first, then the unread ones as they were)
  const accountThreads = [...tables.table("threads").rows.values()].filter((t) => t.account_id === account);
  direct(() => {
    memberships.forEach((r) => tables.table("thread_folders").put({ ...r, unread: 1 }));
    accountThreads.forEach((t) => tables.table("threads").put({ ...t, unread_count: 1 }));
  });
  try {
    // the first page starts its order's build (in the background, Codex R49): the pages after it read the kept order
    const firstDense = await store.threads.list({ ...folder, filter: "unread", limit: 100, now: NOW });
    await new Promise((resolve) => setTimeout(resolve, 200));
    let denseMs: number[] = [];
    let denseSeen = 0;
    // a walk of pages over budget is walked again, as elsewhere: a page that sorts is slow every time
    for (let pass = 0; pass < 3 && !(denseMs.length && denseMs.at(-1)! <= 1 * MULT); pass++) {
      const dense: Sample[] = [];
      denseSeen = 0;
      for (let at = firstDense; at.nextCursor; ) {
        const s = await sampleAsync(() => store.threads.list({ ...folder, filter: "unread", limit: 100, cursor: at.nextCursor!, now: NOW }));
        dense.push(s);
        denseSeen += s.result.items.length;
        at = s.result;
      }
      denseMs = settle(dense).ms.sort((a, b) => a - b);
      console.log(`folder unread only, all of it unread: ${dense.length + 1} pages, worst after the first ${denseMs.at(-1)!.toFixed(2)} ms`);
    }
    expect(denseSeen + 100).toBe(seen);
    expect(denseMs.at(-1)!, "folder unread only, all of it unread: a page").toBeLessThanOrEqual(1 * MULT);
  } finally {
    direct(() => {
      memberships.forEach((r) => tables.table("thread_folders").put(r));
      accountThreads.forEach((t) => tables.table("threads").put(t));
      unreadThreads.forEach((t) => tables.table("threads").put(t));
    });
  }
  // (orders the reads above asked for finish building in the background before anything else is timed)
  await new Promise((resolve) => setTimeout(resolve, 300));
  // Codex R14: a catalog of 10,000 folders 20 levels deep, one renamed: the differences written, never the catalog
  const listedBefore = (await store.folders.list()).filter((f) => f.accountId === account).map(({ key, path, selectable }) => ({ key, path, selectable }));
  const catalog = [...listedBefore, ...Array.from({ length: 10_000 }, (_, i) => ({ key: `Cat${i}`, path: Array.from({ length: 20 }, (_, j) => `Nivel ${j} de la carpeta ${i}`), selectable: true }))];
  await store.folders.replace(account, catalog);
  const renames: Sample[] = [];
  for (let i = 0; i < 5; i++) {
    const renamed = catalog.map((f) => (f.key === "Cat5000" ? { ...f, path: [...f.path.slice(0, -1), `Renombrada ${i}`] } : f));
    renames.push(await sampleAsync(() => store.folders.replace(account, renamed)));
  }
  const renameMs = settle(renames).ms.sort((a, b) => a - b);
  console.log(`rename one folder of 10,000: median ${renameMs[2]!.toFixed(2)} ms`);
  expect(renameMs[2]!, "rename one folder of 10,000").toBeLessThanOrEqual(FRAME * MULT);
  await store.folders.replace(account, listedBefore);
  // select all walks the folder's cached members: every page a seek
  const scope: Sample[] = [];
  const ids: number[] = [];
  for (let after = 0; ; ) {
    const s = await sampleAsync(() => store.threads.scopeIds({ ...folder, after, limit: 500 }));
    scope.push(s);
    ids.push(...s.result);
    if (s.result.length < 500) break;
    after = s.result.at(-1)!;
  }
  const scopeMs = settle(scope).ms;
  expect(ids.length).toBe(seen);
  expect(scopeMs.reduce((a, b) => a + b, 0), "select all: every page").toBeLessThanOrEqual(25 * MULT);
  // what was filed goes
  await store.folders.replace(account, listedBeforeFolder);
  direct((table) => {
    const rows = table("thread_folders");
    for (const r of rows.all()) if (r.folder === "Label_everything") rows.deleteRow(r);
  });
}, 900_000);

it("relisting a populated IMAP folder (plan 68, Codex R6): every rebuild slice within a frame, the folder's order sorted once", async () => {
  const account = (await store.accounts.list()).find((a) => a.kind === "imap")!.id;
  const mine = seeded.messages.filter((m) => m.accountId === account);
  // the folder's locations, written straight into the in-memory tables (setting them up isn't what's measured)
  const c = (store as unknown as { c: { db: { tx<T>(fn: () => T): T; table(name: string): { put(row: Record<string, unknown>): unknown } } } }).c;
  c.db.tx(() => mine.forEach((m, i) => c.db.table("message_locations").put({ message_id: m.id, account_id: account, mailbox: "Big", uidvalidity: 1, uid: i + 1, flags: "[]" })));
  // rows a past listing left (Codex R8): the rebuild's first phase has them all to delete, a slice at a time
  const threadsOf = [...new Set(mine.map((m) => m.threadId))];
  c.db.tx(() => threadsOf.forEach((t) => c.db.table("thread_folders").put({ thread_id: t, account_id: account, folder: "Big", last_date: 0, unread: 0 })));
  const listed = (await store.folders.list()).filter((f) => f.accountId === account).map(({ key, path, selectable }) => ({ key, path, selectable }));
  await store.folders.replace(account, listed.filter((f) => f.key !== "Big"));
  await store.folders.replace(account, [...listed.filter((f) => f.key !== "Big"), { key: "Big", path: ["Big"], selectable: true }]);
  // the store's own work a slice, gated; fake-indexeddb's persistence of each slice (on this thread in Node, off it in
  // a browser) grows with what the tests before wrote, so it's reported, not gated
  const slices: Sample[] = [];
  const mem = c as unknown as Parameters<typeof rebuildFolders>[0];
  for (let more = true; more; ) {
    let r = { more: false };
    slices.push(sampleSync(() => (r = c.db.tx(() => rebuildFolders(mem, 250)))));
    confirmRebuilt(mem);
    more = r.more;
  }
  // what the slices wrote, persisted once (a command with nothing left to rebuild)
  const p0 = performance.now();
  await store.folders.rebuild(250);
  console.log(`rebuild persisted at once: ${(performance.now() - p0).toFixed(0)} ms`);
  const ms = settle(slices).ms.sort((a, b) => a - b);
  console.log(`rebuild of ${mine.length} locations: ${slices.length} slices, max ${ms.at(-1)!.toFixed(2)} ms, total ${ms.reduce((a, b) => a + b, 0).toFixed(1)} ms`);
  expect(ms.at(-1)!, "a rebuild slice").toBeLessThanOrEqual(FRAME * MULT);
  expect((await store.threads.list({ view: "all", accountId: account, folder: "Big", limit: 10, now: NOW })).items.length).toBeGreaterThan(0);
}, 900_000);

it("plan 326: a space of the two smallest accounts pages, filters, scopes and counts within a frame", async () => {
  const sizes = new Map<number, number>();
  for (const t of seeded.threads) sizes.set(t.accountId, (sizes.get(t.accountId) ?? 0) + 1);
  const accounts = [...sizes].sort((x, y) => x[1] - y[1]).slice(0, 2).map(([id]) => id);
  console.log(`space: ${accounts.map((id) => sizes.get(id)).join(" + ")} of ${seeded.threads.length} threads`);
  for (const [label, p] of [
    ["inbox", { view: "inbox" as const }],
    ["all mail", { view: "all" as const }],
    ["archive", { view: "archive" as const }],
    ["unread inbox", { view: "inbox" as const, filter: "unread" as const }],
    ["starred", { view: "all" as const, filter: "starred" as const }],
    ["waiting", { view: "inbox" as const, filter: "waiting" as const }],
  ] as const) {
    const samples: Sample[] = [];
    let cursor: { lastDate: number; id: number } | undefined;
    for (let i = 0; i < 5; i++) {
      const r = await sampleAsync(() => store.threads.list({ ...p, accounts, now: NOW, limit: 100, cursor }));
      samples.push(r);
      if (!r.result.nextCursor) break;
      cursor = r.result.nextCursor;
    }
    const worst = Math.max(...settle(samples).ms);
    console.log(`space ${label}: worst page ${worst.toFixed(2)} ms`);
    expect(worst, `space ${label}: one page`).toBeLessThanOrEqual(FRAME * MULT);
  }
  const scope = await warm(() => store.threads.scopeIds({ view: "all", accounts, limit: 500 }));
  expect(scope.ms, "space: a select-all page").toBeLessThanOrEqual(FRAME * MULT);
  const counts = await warm(() => store.threads.counts(NOW, accounts));
  console.log(`space: select-all page ${scope.ms.toFixed(2)} ms, counts ${counts.ms.toFixed(2)} ms`);
  // as the whole mailbox's counts are held (a third of a frame)
  expect(counts.ms, "space: counts").toBeLessThanOrEqual(5 * MULT);
}, 900_000);

// plan 419, revisions 8 and 9: the phone's pills in a mailbox 40% newsletters, one nearly all (Main sparse) and one with none;
// Newsletters walks its own order (cold, then pages), the tab across accounts merges the accounts' walks; 500 senders named out
it("plan 419: Inbox, Newsletters, All and Promotions across accounts, mixed and skewed: cold, pages, scopes and counts within a frame", async () => {
  const inbox = seeded.threads.filter((t) => t.inInbox);
  const accounts = [...new Set(seeded.threads.map((t) => t.accountId))];
  const keys = Array.from({ length: 500 }, (_, i) => `sender${i}@nowhere.test`);
  const tabbed = new Set(inbox.filter((_, i) => i % 5 === 4).map((t) => t.id));
  const at = new Map(inbox.map((t, i) => [t.id, i]));
  try {
    for (const [label, news] of [
      ["40%", (i: number) => i % 5 < 2],
      ["98%", (i: number) => i % 50 !== 0],
      ["none", () => false],
    ] as const) {
      threadRewrite((t) => {
        const i = at.get(t.id as number);
        const on = i !== undefined && news(i);
        return { newsletter: on ? 1 : 0, newsletter_from: on ? t.last_from_email : null, tab: tabbed.has(t.id as number) ? 1 : 0 };
      });
      const cold = await timed(() => store.threads.list({ view: "inbox", part: "newsletters", notNewsletters: keys, now: NOW, limit: 100 }));
      console.log(`parts ${label}: Newsletters, cold first page ${cold.ms.toFixed(2)} ms`);
      expect(cold.ms, `parts ${label}: Newsletters, cold`).toBeLessThanOrEqual(FRAME * MULT);
      for (const part of ["main", "newsletters", "all"] as const) {
        for (const [what, over] of [
          ["pages", {}],
          ["unread", { filter: "unread" as const }],
          ["one account", { accountId: accounts[0]! }],
        ] as const) {
          const samples: Sample[] = [];
          let cursor: { lastDate: number; id: number } | undefined;
          for (let i = 0; i < 5; i++) {
            const r = await sampleAsync(() => store.threads.list({ view: "inbox", part, notNewsletters: keys, now: NOW, limit: 100, cursor, ...over }));
            samples.push(r);
            if (!r.result.nextCursor) break;
            cursor = r.result.nextCursor;
          }
          const worst = Math.max(...settle(samples).ms);
          console.log(`parts ${label}: ${part} ${what}, worst page ${worst.toFixed(2)} ms`);
          expect(worst, `parts ${label}: ${part} ${what}`).toBeLessThanOrEqual(FRAME * MULT);
        }
        const scope = await warm(() => store.threads.scopeCount({ view: "inbox", part, notNewsletters: keys, now: NOW, limit: 100_000 }));
        console.log(`parts ${label}: select all in ${part} (count) ${scope.ms.toFixed(2)} ms`);
        expect(scope.ms, `parts ${label}: select all in ${part}`).toBeLessThanOrEqual(FRAME * MULT);
      }
      const promo = await warm(() => store.threads.list({ view: "inbox", tab: "promotions", accounts, limit: 100 }));
      // plan 439: the Promotions pill, the tab less its newsletters (sparse at 98%), its page and select-all
      const pill = { view: "inbox" as const, tab: "promotions" as const, accounts, part: "main" as const, notNewsletters: keys, now: NOW };
      const pillPage = await warm(() => store.threads.list({ ...pill, limit: 100 }));
      const pillScope = await warm(() => store.threads.scopeCount({ ...pill, limit: 100_000 }));
      console.log(`parts ${label}: the Promotions pill ${pillPage.ms.toFixed(2)} ms, its select-all ${pillScope.ms.toFixed(2)} ms`);
      expect(pillPage.ms, `parts ${label}: the Promotions pill`).toBeLessThanOrEqual(FRAME * MULT);
      expect(pillScope.ms, `parts ${label}: the Promotions pill's select-all`).toBeLessThanOrEqual(FRAME * MULT);
      const counts = await warm(() => store.threads.inboxPartCounts({ tabAccounts: accounts, notNewsletters: keys }));
      const one = await warm(() => store.threads.inboxPartCounts({ accountId: accounts[0]!, tabAccounts: [accounts[0]!], notNewsletters: keys }));
      console.log(`parts ${label}: Promotions across accounts ${promo.ms.toFixed(2)} ms, counts ${counts.ms.toFixed(2)} ms, one account's ${one.ms.toFixed(2)} ms`);
      expect(promo.ms, `parts ${label}: Promotions across accounts`).toBeLessThanOrEqual(FRAME * MULT);
      expect(counts.ms, `parts ${label}: counts`).toBeLessThanOrEqual(FRAME * MULT);
      expect(one.ms, `parts ${label}: one account's counts`).toBeLessThanOrEqual(FRAME * MULT);
    }
  } finally {
    threadRewrite(() => ({ newsletter: null, newsletter_from: null, tab: 0 }));
  }
}, 900_000);

it("the unread filter pages from its own order: a cold build, every page, and 5,000 reads at once each within a frame", async () => {
  const all = seeded.threads;
  const unread = all.filter((t) => t.unreadCount > 0);
  console.log(`unread filter: ${unread.length} unread of ${all.length} threads`);
  // the first filtered page builds the order (a pass over the threads and a sort of the unread ones)
  const cold = await timed(() => store.threads.list({ view: "inbox", unreadOnly: true, limit: 100 }));
  console.log(`unread order, cold first page: ${cold.ms.toFixed(2)} ms`);
  expect(cold.ms, "cold first page").toBeLessThanOrEqual(FRAME * MULT);
  for (const [label, p] of [
    ["inbox", { view: "inbox" as const }],
    ["archive", { view: "archive" as const }],
    ["trash", { view: "trash" as const }],
    ["account", { view: "all" as const, accountId: all[0]!.accountId }],
  ] as const) {
    const samples: Sample[] = [];
    let seen = 0;
    let cursor: { lastDate: number; id: number } | undefined;
    do {
      const r = await sampleAsync(() => store.threads.list({ ...p, unreadOnly: true, limit: 100, cursor }));
      samples.push(r);
      seen += r.result.items.length;
      cursor = r.result.nextCursor ?? undefined;
    } while (cursor);
    const worst = Math.max(...settle(samples).ms);
    console.log(`unread ${label}: ${seen} threads, worst page ${worst.toFixed(2)} ms`);
    expect(worst, `unread ${label}: one page`).toBeLessThanOrEqual(FRAME * MULT);
  }
  // 5,000 threads read at once re-sort the order once; the next page pays it
  const inbox = all.filter((t) => t.inInbox).slice(0, 5000).map((t) => t.id);
  await store.threads.act({ threadIds: inbox, action: "markRead", signal: null, now: NOW });
  const after = await timed(() => store.threads.list({ view: "all", unreadOnly: true, limit: 100 }));
  console.log(`unread page after 5,000 reads: ${after.ms.toFixed(2)} ms`);
  expect(after.ms, "page after a bulk read").toBeLessThanOrEqual(FRAME * MULT);
  expect(after.result.items.every((t) => t.unread && !inbox.includes(t.id))).toBe(true);
  await store.threads.act({ threadIds: inbox, action: "markUnread", signal: null, now: NOW });
}, 900_000);

it("the unread filter's counts and select-all walks read the unread threads only: none in the view, a few, or a read crossing at a time", async () => {
  const count = (view: "inbox" | "archive" | "trash" | "all") => timed(() => store.threads.scopeCount({ view, unreadOnly: true, limit: 100_001 }));
  // first use builds the ascending unread ids once
  const cold = await count("trash");
  console.log(`unread scope, cold count (trash): ${cold.ms.toFixed(2)} ms`);
  expect(cold.ms, "cold count").toBeLessThanOrEqual(FRAME * MULT);
  // against the walk of every thread id (what an unread count of an empty view did before it had its own ids)
  const best = async (fn: () => Promise<unknown>) => {
    let min = Infinity;
    for (let i = 0; i < 7; i++) min = Math.min(min, (await timed(fn)).ms);
    return min;
  };
  const whole = await best(() => store.threads.scopeCount({ view: "trash", limit: 100_001 }));
  const filtered = await best(() => store.threads.scopeCount({ view: "trash", unreadOnly: true, limit: 100_001 }));
  console.log(`trash count: every id ${whole.toFixed(2)} ms, the unread ids ${filtered.toFixed(2)} ms`);
  expect(filtered, "an empty unread count walks the unread ids, not the mailbox").toBeLessThanOrEqual(whole / 2);
  for (const view of ["trash", "archive", "inbox", "all"] as const) {
    // warm: the cold count built the ids above
    const r = await warm(() => store.threads.scopeCount({ view, unreadOnly: true, limit: 100_001 }));
    const walk = await warm(async () => {
      let walked = 0;
      for (let after = 0; ; ) {
        const page = await store.threads.scopeIds({ view, unreadOnly: true, after, limit: 500 });
        walked += page.length;
        if (page.length < 500) return walked;
        after = page[page.length - 1]!;
      }
    });
    const walked = walk.result;
    console.log(`unread scope ${view}: ${r.result} counted in ${r.ms.toFixed(2)} ms, walked in ${walk.ms.toFixed(2)} ms`);
    expect(walked).toBe(r.result);
    // a pass over the unread threads, not the 28,400 of the mailbox (that was ~3 ms per count)
    expect(r.ms, `${view}: count`).toBeLessThanOrEqual(1.5 * MULT);
    expect(walk.ms, `${view}: whole walk`).toBeLessThanOrEqual(FRAME * MULT);
  }
  // reads one at a time (the dwell) keep the ids by binary search: the next count stays cheap
  const unread = (await store.threads.scopeIds({ view: "all", unreadOnly: true, limit: 20 }));
  const worst: number[] = [];
  for (const id of unread) {
    await store.threads.act({ threadIds: [id], action: "markRead", signal: null, now: NOW });
    worst.push((await count("all")).ms);
  }
  console.log(`unread scope count after a single read: worst ${Math.max(...worst).toFixed(2)} ms`);
  expect(Math.max(...worst), "count after a read").toBeLessThanOrEqual(1.5 * MULT);
  await store.threads.act({ threadIds: unread, action: "markUnread", signal: null, now: NOW });
}, 900_000);

it("plan 106: an account's Mark all as read walks its Inbox's unread within a frame when every other thread is unread and it has none or ten", async () => {
  const all = (await store.debug.snapshot()).threads;
  const sparse = all[0]!.accountId;
  // Codex R4: the scope walks the unread ids testing account and place: the worst case is every other thread unread
  const wereUnread = all.filter((t) => t.accountId === sparse && t.unreadCount > 0).map((t) => t.id);
  const unreadBefore = new Map(all.map((t) => [t.id, t.unreadCount]));
  threadRewrite((t) => ({ unread_count: t.account_id === sparse ? 0 : Math.max(t.unread_count as number, 1) }));
  const scope = { view: "inbox" as const, accountId: sparse, filter: "unread" as const };
  const walk = async () => {
    const ids: number[] = [];
    for (let after = 0; ; ) {
      const page = await store.threads.scopeIds({ ...scope, after, limit: 500 });
      ids.push(...page);
      if (page.length < 500) return ids;
      after = page[page.length - 1]!;
    }
  };
  const ten = all.filter((t) => t.accountId === sparse && t.inInbox).slice(0, 10).map((t) => t.id);
  try {
    const none = await warm(walk);
    const count = await warm(() => store.threads.scopeCount({ ...scope, limit: 100_001 }));
    expect(none.result).toEqual([]);
    expect(count.result).toBe(0);
    threadRewrite((t) => (ten.includes(t.id as number) ? { unread_count: 1 } : {}));
    const some = await warm(walk);
    expect(some.result.length).toBeGreaterThan(0);
    expect(some.result.length).toBeLessThanOrEqual(10);
    console.log(`mark all read of a sparse account (${all.length - wereUnread.length} unread elsewhere): none ${none.ms.toFixed(2)} ms, count ${count.ms.toFixed(2)} ms, ten ${some.ms.toFixed(2)} ms`);
    expect(none.ms, "none unread: whole walk").toBeLessThanOrEqual(FRAME * MULT);
    expect(count.ms, "none unread: count").toBeLessThanOrEqual(FRAME * MULT);
    expect(some.ms, "ten unread: whole walk").toBeLessThanOrEqual(FRAME * MULT);
  } finally {
    threadRewrite((t) => ({ unread_count: unreadBefore.get(t.id as number) }));
  }
}, 900_000);

it("the quick filters (plan 15) page from their own orders: with attachments and starred, cold, every page, counts and walks within a frame; 5,000 stars at once", async () => {
  const all = seeded.threads;
  for (const filter of ["attachments", "starred"] as const) {
    const keeps = all.filter((t) => (filter === "attachments" ? t.hasAttachments : t.isStarred)).length;
    // the first filtered page builds the filter's order (a pass over the threads and a sort of the ones it keeps)
    const cold = await timed(() => store.threads.list({ view: "inbox", filter, limit: 100 }));
    console.log(`${filter}: ${keeps} of ${all.length} threads; cold first page ${cold.ms.toFixed(2)} ms`);
    expect(cold.ms, `${filter}: cold first page`).toBeLessThanOrEqual(FRAME * MULT);
    for (const [label, p] of [
      ["inbox", { view: "inbox" as const }],
      ["archive", { view: "archive" as const }],
      ["trash", { view: "trash" as const }],
      ["account", { view: "all" as const, accountId: all[0]!.accountId }],
    ] as const) {
      const samples: Sample[] = [];
      let cursor: { lastDate: number; id: number } | undefined;
      do {
        const r = await sampleAsync(() => store.threads.list({ ...p, filter, limit: 100, cursor }));
        samples.push(r);
        cursor = r.result.nextCursor ?? undefined;
      } while (cursor);
      const worst = Math.max(...settle(samples).ms);
      expect(worst, `${filter} ${label}: one page`).toBeLessThanOrEqual(FRAME * MULT);
      const count = await warm(() => store.threads.scopeCount({ ...p, filter, limit: 100_001 }));
      const walk = await warm(async () => {
        let walked = 0;
        for (let after = 0; ; ) {
          const page = await store.threads.scopeIds({ ...p, filter, after, limit: 500 });
          walked += page.length;
          if (page.length < 500) return walked;
          after = page[page.length - 1]!;
        }
      });
      expect(walk.result).toBe(count.result);
      // a count walks the filter's own ascending ids (a few thousand at most here), never the whole mailbox; the first
      // one of a filter (inbox) builds those ids, and is held to the same budget on its own
      if (label === "inbox") expect(count.first, `${filter}: first count (builds the ids)`).toBeLessThanOrEqual(3 * MULT);
      expect(count.ms, `${filter} ${label}: count`).toBeLessThanOrEqual(3 * MULT);
      expect(walk.ms, `${filter} ${label}: whole walk`).toBeLessThanOrEqual(FRAME * MULT);
    }
  }
  // a search narrowed to conversations with attachments: the instant index keeps them before paging (codex review, plan 15)
  expect(await store.instant!.settled(120_000)).toBe(true);
  for (const query of ["hola", "factura", "in:all"]) {
    const first = await timed(() => store.threads.searchText({ query, threadAttachments: true, limit: 100, now: NOW }));
    expect(first.result.strategy).not.toBe("scan");
    expect(first.result.items.every((t) => t.hasAttachments)).toBe(true);
    expect(first.ms, `search "${query}" with attachments: first page`).toBeLessThanOrEqual(25 * MULT);
    if (first.result.nextCursor) {
      const next = await timed(() => store.threads.searchText({ query, threadAttachments: true, limit: 100, now: NOW, cursor: first.result.nextCursor! }));
      expect(next.ms, `search "${query}" with attachments: next page`).toBeLessThanOrEqual(25 * MULT);
    }
  }
  // dense and empty: every thread starred, then none; on a busy machine three times over, each measure at its median
  // (each is the first read after a bulk change, so it can only be repeated with the change; the change as the rows it
  // leaves: starring 28,400 through the command is 15 s of fake-indexeddb, and the orders follow the rows)
  const starredRows = new Map(all.map((t) => [t.id, t.isStarred ? 1 : 0]));
  const runs: { dense: number; denseCount: number; empty: number; emptyCount: number }[] = [];
  for (let k = 0, n = machineBusy() ? 3 : 1; k < n; k++) {
    threadRewrite(() => ({ is_starred: 1 }));
    const dense = await timed(() => store.threads.list({ view: "all", filter: "starred", limit: 100 }));
    const denseCount = await timed(() => store.threads.scopeCount({ view: "all", filter: "starred", limit: 100_001 }));
    threadRewrite(() => ({ is_starred: 0 }));
    const empty = await timed(() => store.threads.list({ view: "all", filter: "starred", limit: 100 }));
    const emptyCount = await timed(() => store.threads.scopeCount({ view: "all", filter: "starred", limit: 100_001 }));
    expect(empty.result.items).toEqual([]);
    runs.push({ dense: dense.ms, denseCount: denseCount.ms, empty: empty.ms, emptyCount: emptyCount.ms });
  }
  const mid = (k: keyof (typeof runs)[number]) => runs.map((r) => r[k]).sort((a, b) => a - b)[(runs.length - 1) >> 1]!;
  // the first page after starring all 28,400 at once pays one re-sort of the whole order
  expect(mid("dense"), "every thread starred: first page").toBeLessThanOrEqual(2 * FRAME * MULT);
  expect(mid("denseCount"), "every thread starred: count").toBeLessThanOrEqual(FRAME * MULT);
  expect(mid("empty"), "nothing starred: first page").toBeLessThanOrEqual(FRAME * MULT);
  expect(mid("emptyCount"), "nothing starred: count").toBeLessThanOrEqual(1.5 * MULT);
  threadRewrite((t) => ({ is_starred: starredRows.get(t.id as number) }));
  // 5,000 threads starred at once re-sort the starred order once: a dense starred mailbox, the next page pays it
  const ids = all.filter((t) => !t.isStarred).slice(0, 5000).map((t) => t.id);
  await store.threads.act({ threadIds: ids, action: "star", signal: null, now: NOW });
  const after = await timed(() => store.threads.list({ view: "all", filter: "starred", limit: 100 }));
  expect(after.ms, "page after a bulk star").toBeLessThanOrEqual(FRAME * MULT);
  expect(after.result.items.every((t) => t.starred)).toBe(true);
  await store.threads.act({ threadIds: ids, action: "unstar", signal: null, now: NOW });
}, 900_000);

it("People and Waiting (plan 17) page from their own orders: every page, counts and walks within a frame; dense, empty, every waiting date expired but twenty", async () => {
  const walkAll = async (p: { view: "inbox" | "archive" | "all" | "trash"; accountId?: number; filter: "people" | "waiting" }, label: string, dense = false) => {
    const samples: Sample[] = [];
    let cursor: { lastDate: number; id: number } | undefined;
    let n = 0;
    do {
      const r = await sampleAsync(() => store.threads.list({ ...p, now: NOW, limit: 100, cursor }));
      samples.push(r);
      n += r.result.items.length;
      cursor = r.result.nextCursor ?? undefined;
    } while (cursor);
    const ms = settle(samples).ms;
    // after a bulk change to every row the first page pays one re-sort of the filter's order (plan 15's dense starred case)
    expect(ms[0]!, `${label}: first page`).toBeLessThanOrEqual(2 * FRAME * MULT);
    const worst = Math.max(0, ...ms.slice(1));
    expect(worst, `${label}: one page`).toBeLessThanOrEqual(FRAME * MULT);
    const count = await warm(() => store.threads.scopeCount({ ...p, now: NOW, limit: 100_001 }));
    expect(count.result, `${label}: count`).toBe(n);
    // a mailbox where nearly every thread matches counts them all (plan 15's dense starred case: within a frame)
    expect(count.ms, `${label}: count`).toBeLessThanOrEqual((dense ? FRAME : 3) * MULT);
    const walk = await warm(async () => {
      let walked = 0;
      for (let after = 0; ; ) {
        const page = await store.threads.scopeIds({ ...p, now: NOW, after, limit: 500 });
        walked += page.length;
        if (page.length < 500) return walked;
        after = page[page.length - 1]!;
      }
    });
    expect(walk.result, `${label}: walk`).toBe(n);
    expect(walk.ms, `${label}: whole walk`).toBeLessThanOrEqual(FRAME * MULT);
    return { n, worst };
  };
  const all = seeded.threads;
  for (const filter of ["people", "waiting"] as const) {
    const cold = await timed(() => store.threads.list({ view: "inbox", filter, now: NOW, limit: 100 }));
    expect(cold.ms, `${filter}: cold first page`).toBeLessThanOrEqual(FRAME * MULT);
    for (const [label, p] of [
      ["inbox", { view: "inbox" as const }],
      ["archive", { view: "archive" as const }],
      ["trash", { view: "trash" as const }],
      ["account", { view: "all" as const, accountId: all[0]!.accountId }],
    ] as const) {
      const r = await walkAll({ ...p, filter }, `${filter} ${label}`);
      console.log(`${filter} ${label}: ${r.n} threads, slowest page ${r.worst.toFixed(2)} ms`);
    }
  }
  const counts = await warm(() => store.threads.counts(NOW));
  expect(counts.result.inboxWaiting).toEqual(expect.any(Number));
  // every count of the sidebar, the waiting one with them: within a third of a frame (Codex review 1, #9)
  expect(counts.ms, "counts with waiting").toBeLessThanOrEqual(5 * MULT);
  // a search narrowed to People or Waiting: the instant index keeps those threads before paging
  expect(await store.instant!.settled(900_000)).toBe(true);
  for (const threadFilter of ["people", "waiting"] as const) {
    for (const query of ["hola", "factura", "in:all"]) {
      const first = await timed(() => store.threads.searchText({ query, threadFilter, limit: 100, now: NOW }));
      expect(first.result.strategy, `${threadFilter} "${query}"`).not.toBe("scan");
      expect(first.result.items.every((t) => (threadFilter === "people" ? t.person : t.waitingSince != null))).toBe(true);
      expect(first.ms, `search "${query}" from ${threadFilter}: first page`).toBeLessThanOrEqual(25 * MULT);
      if (first.result.nextCursor) {
        const next = await timed(() => store.threads.searchText({ query, threadFilter, limit: 100, now: NOW, cursor: first.result.nextCursor! }));
        expect(next.ms, `search "${query}" from ${threadFilter}: next page`).toBeLessThanOrEqual(25 * MULT);
      }
    }
  }
  // the rows themselves, as a bulk change would leave them (the orders follow row changes)
  const db = (store as unknown as { db: { tx(fn: () => void): void; takeCommit(): unknown; confirm(): void; table(n: string): { all(): Iterable<Record<string, unknown>>; update(r: Record<string, unknown>, p: Record<string, unknown>): void } } }).db;
  const keep = new Map(all.map((t) => [t.id, [t.person === null ? null : +t.person, t.waitingSince] as const]));
  const rewrite = (fn: (t: Record<string, unknown>) => Record<string, unknown>) => {
    db.tx(() => {
      const threads = db.table("threads");
      for (const t of threads.all()) threads.update(t, fn(t));
    });
    db.takeCommit();
    db.confirm();
  };
  rewrite((t) => ({ person: 1, waiting_since: t.last_date }));
  await walkAll({ view: "all", filter: "people" }, "people dense", true);
  await walkAll({ view: "all", filter: "waiting" }, "waiting dense", true);
  rewrite(() => ({ person: 0, waiting_since: null }));
  await walkAll({ view: "all", filter: "people" }, "people empty");
  await walkAll({ view: "all", filter: "waiting" }, "waiting empty");
  let current = 0;
  rewrite((t) => ({ waiting_since: (t.last_date as number) >= NOW - 10 * 86_400_000 && current++ < 20 ? t.last_date : NOW - 400 * 86_400_000 }));
  const sparse = await walkAll({ view: "all", filter: "waiting" }, "waiting expired but 20");
  expect(sparse.n).toBeLessThanOrEqual(20);
  rewrite((t) => ({ person: keep.get(t.id as number)![0], waiting_since: keep.get(t.id as number)![1] }));
}, 900_000);

it("cached refresh keyset traversal at 50k never stalls a frame", async () => {
  const accounts = await store.accounts.list();
  let count = 0;
  const result = await bestOf(3, () => {
    count = 0;
    return stalls(FRAME, async () => {
      for (const account of accounts) {
        let after: string | undefined;
        while (true) {
          const page = await store.providerStore(account.id).syncedMessagePage(after);
          expect(page.items.length).toBeLessThanOrEqual(50);
          count += page.items.length;
          if (!page.next) break;
          after = page.next;
        }
      }
    });
  });
  expect(count).toBeGreaterThanOrEqual(50_000);
  expect(result.maxStall).toBeLessThanOrEqual(FRAME * MULT);
});

it("plan 83: a category hidden from the Inbox holding 95% of it: Inbox pages, unread, select all and counts within a frame, a membership change after too", async () => {
  const inbox = await store.threads.scopeIds({ view: "inbox", limit: 1_000_000 });
  const hide = inbox.filter((_, i) => i % 20 !== 0);
  const big = (await store.categories.create("Hidden big", "slate")).id;
  const small = (await store.categories.create("Hidden small", "rose")).id;
  await store.categories.add({ categoryId: big, threadIds: hide, addedBy: "filter", now: NOW });
  await store.categories.add({ categoryId: small, threadIds: inbox.filter((_, i) => i % 7 === 0), addedBy: "filter", now: NOW });
  await store.categories.update(big, { showInInbox: false });
  await store.categories.update(small, { showInInbox: false });
  try {
    const reads: Record<string, () => Promise<unknown>> = {
      "inbox page": () => store.threads.list({ view: "inbox", limit: 100 }),
      "unread page": () => store.threads.list({ view: "inbox", filter: "unread", limit: 100 }),
      counts: () => store.threads.counts(NOW),
      "select all": () => store.threads.scopeCount({ view: "inbox", limit: 1_000_000 }),
    };
    for (const [label, read] of Object.entries(reads)) {
      const r = await warm(read);
      // a membership changes (Codex review: it used to make the next read rebuild a hidden category's member list)
      await store.categories.add({ categoryId: big, threadIds: [inbox[0]!], addedBy: "filter", now: NOW });
      await store.categories.remove({ categoryId: big, threadIds: [inbox[0]!], reason: "undo", now: NOW });
      const after = await timed(read);
      console.log(`hidden 95%: ${label} ${r.ms.toFixed(1)} ms, after a membership change ${after.ms.toFixed(1)} ms`);
      expect(r.ms, label).toBeLessThanOrEqual(FRAME * MULT);
      expect(after.ms, `${label} after a membership change`).toBeLessThanOrEqual(FRAME * MULT);
    }
  } finally {
    await store.categories.delete(big);
    await store.categories.delete(small);
  }
}, 900_000);

it("plan 356: an account out of the all-accounts Inbox holding the newest 95% of Sent, or every account out: Sent's pages and select all within a frame", async () => {
  const db = (store as unknown as { db: { tx(fn: () => void): void; takeCommit(): unknown; confirm(): void; table(n: string): { all(): Iterable<Record<string, unknown>>; update(r: Record<string, unknown>, p: Record<string, unknown>): void } } }).db;
  const accounts = (await store.accounts.list()).map((a) => a.id);
  const out = accounts[0]!;
  const sent = [...db.table("threads").all()].filter((t) => t.has_sent === 1 && t.in_trash === 0 && t.in_spam === 0).sort((x, y) => (y.last_date as number) - (x.last_date as number) || (y.id as number) - (x.id as number));
  const top = new Set(sent.slice(0, Math.floor(sent.length * 0.95)).map((t) => t.id as number));
  const was = new Map(sent.map((t) => [t.id as number, t.account_id as number]));
  const rewrite = (to: (t: Record<string, unknown>) => number) => {
    db.tx(() => {
      const threads = db.table("threads");
      for (const t of threads.all()) if (was.has(t.id as number)) threads.update(t, { account_id: to(t) });
    });
    db.takeCommit();
    db.confirm();
  };
  rewrite((t) => (top.has(t.id as number) ? out : was.get(t.id as number) === out ? accounts[1]! : was.get(t.id as number)!));
  try {
    await store.accounts.update(out, { unified: false });
    const page = await store.threads.list({ view: "sent", limit: 100 });
    expect(page.items.length).toBeGreaterThan(0);
    expect(page.items.every((t) => t.accountId !== out)).toBe(true);
    const reads: Record<string, () => Promise<unknown>> = {
      "sent page": () => store.threads.list({ view: "sent", limit: 100 }),
      "next page": () => store.threads.list({ view: "sent", limit: 100, cursor: page.nextCursor ?? undefined }),
      "select all": () => store.threads.scopeCount({ view: "sent", limit: 1_000_000 }),
      "select all (ids)": () => store.threads.scopeIds({ view: "sent", limit: 500 }),
      "its own Sent": () => store.threads.list({ view: "sent", accountId: out, limit: 100 }),
    };
    for (const [label, read] of Object.entries(reads)) {
      const r = await warm(read);
      console.log(`account out of Sent 95%: ${label} ${r.ms.toFixed(1)} ms`);
      expect(r.ms, label).toBeLessThanOrEqual(FRAME * MULT);
    }
    for (const id of accounts) await store.accounts.update(id, { unified: false });
    for (const label of ["sent page", "select all", "select all (ids)"]) {
      const r = await warm(reads[label]!);
      console.log(`every account out: ${label} ${r.ms.toFixed(1)} ms`);
      expect(r.ms, `every account out: ${label}`).toBeLessThanOrEqual(FRAME * MULT);
    }
  } finally {
    for (const id of accounts) await store.accounts.update(id, { unified: true });
    rewrite((t) => was.get(t.id as number)!);
  }
});

it("plan 238: an account out of the all-accounts Inbox holding its newest 95%, or every account out: Inbox pages, unread, select all and counts within a frame", async () => {
  const db = (store as unknown as { db: { tx(fn: () => void): void; takeCommit(): unknown; confirm(): void; table(n: string): { all(): Iterable<Record<string, unknown>>; update(r: Record<string, unknown>, p: Record<string, unknown>): void } } }).db;
  const accounts = (await store.accounts.list()).map((a) => a.id);
  const out = accounts[0]!;
  // the worst case for a page: everything newest is the hidden account's, so the walk passes all of it first
  const inbox = [...db.table("threads").all()].filter((t) => t.in_inbox === 1).sort((x, y) => (y.last_date as number) - (x.last_date as number) || (y.id as number) - (x.id as number));
  const top = new Set(inbox.slice(0, Math.floor(inbox.length * 0.95)).map((t) => t.id as number));
  const was = new Map(inbox.map((t) => [t.id as number, t.account_id as number]));
  const rewrite = (to: (t: Record<string, unknown>) => number) => {
    db.tx(() => {
      const threads = db.table("threads");
      for (const t of threads.all()) if (was.has(t.id as number)) threads.update(t, { account_id: to(t) });
    });
    db.takeCommit();
    db.confirm();
  };
  rewrite((t) => (top.has(t.id as number) ? out : was.get(t.id as number) === out ? accounts[1]! : was.get(t.id as number)!));
  try {
    await store.accounts.update(out, { unified: false });
    const reads: Record<string, () => Promise<unknown>> = {
      "inbox page": () => store.threads.list({ view: "inbox", limit: 100 }),
      "unread page": () => store.threads.list({ view: "inbox", filter: "unread", limit: 100 }),
      counts: () => store.threads.counts(NOW),
      "select all": () => store.threads.scopeCount({ view: "inbox", limit: 1_000_000 }),
      "its own Inbox": () => store.threads.list({ view: "inbox", accountId: out, limit: 100 }),
    };
    const page = await store.threads.list({ view: "inbox", limit: 100 });
    const first = page.items;
    expect(first.length).toBeGreaterThan(0);
    expect(first.every((t) => t.accountId !== out)).toBe(true);
    reads["next page"] = () => store.threads.list({ view: "inbox", limit: 100, cursor: page.nextCursor ?? undefined });
    reads["select all (ids)"] = () => store.threads.scopeIds({ view: "inbox", limit: 500 });
    for (const [label, read] of Object.entries(reads)) {
      const r = await warm(read);
      console.log(`account out 95%: ${label} ${r.ms.toFixed(1)} ms`);
      expect(r.ms, label).toBeLessThanOrEqual(FRAME * MULT);
    }
    for (const id of accounts) await store.accounts.update(id, { unified: false });
    for (const label of ["inbox page", "unread page", "select all", "select all (ids)"]) {
      const r = await warm(reads[label]!);
      console.log(`every account out: ${label} ${r.ms.toFixed(1)} ms`);
      expect(r.ms, `every account out: ${label}`).toBeLessThanOrEqual(FRAME * MULT);
    }
  } finally {
    for (const id of accounts) await store.accounts.update(id, { unified: true });
    rewrite((t) => was.get(t.id as number)!);
  }
}, 900_000);

it("plan 107: a renamed folder's threads carried to its new key a slice at a time: every slice within a frame, the whole folder once (Codex code review round 3 #5)", async () => {
  const all = seeded.threads;
  const { account, size } = fileBiggestAccount("Label_carry", all);
  await store.folders.replace(account, [...(await store.folders.list()).filter((f) => f.accountId === account).map(({ key, path, selectable }) => ({ key, path, selectable })), { key: "Label_carry", path: ["Carry"], selectable: true }]);
  const slices: Sample[] = [];
  for (let after: number | null = 0; after !== null; ) {
    const from: number = after;
    const s = await sampleAsync(() => store.folders.carry(account, "Label_carry", "Label_carried", from, 300));
    slices.push(s);
    after = s.result.next;
  }
  const ms = settle(slices).ms;
  const total = ms.reduce((a, b) => a + b, 0);
  console.log(`carry of ${size} threads: ${slices.length} slices, ${total.toFixed(1)} ms in all, max ${Math.max(...ms).toFixed(2)} ms`);
  expect(slices.length).toBe(Math.floor(size / 300) + 1);
  expect(Math.max(...ms), "one slice").toBeLessThanOrEqual(FRAME * MULT);
  // one pass over the folder in all, linear in its threads (a full scan and sort per slice grew with the folder)
  expect(total / size, "per thread").toBeLessThanOrEqual(0.03 * MULT);
  // what it left under the carried key cleared before another rename's carry, a slice at a time (Codex code review round 14 #2)
  const cleared: Sample[] = [];
  for (let more = true; more; ) {
    const s = await sampleAsync(() => store.folders.clear(account, "Label_carried", 300));
    cleared.push(s);
    more = s.result.more;
  }
  const clearMs = settle(cleared).ms;
  console.log(`clear of ${size} rows: ${cleared.length} slices, max ${Math.max(...clearMs).toFixed(2)} ms`);
  expect(cleared.length).toBe(Math.floor(size / 300) + 1);
  expect(Math.max(...clearMs), "one clear slice").toBeLessThanOrEqual(FRAME * MULT);
  direct((table) => {
    const rows = table("thread_folders");
    for (const r of rows.all()) if (r.folder === "Label_carry") rows.deleteRow(r);
  });
}, 900_000);

it("plan 107: a delete's count over 100 overlapping sublabels on one 50,000-message conversation: each slice within a frame, each message looked at once (Codex code review round 4 #3)", async () => {
  type Table = { all(): Iterable<Record<string, unknown>>; get(id: unknown): Record<string, unknown> | undefined; allocateId(): number; put(row: Record<string, unknown>): unknown; deleteRow(row: Record<string, unknown>): void };
  const c = (store as unknown as { c: { db: { tx<T>(fn: () => T): T; table(name: string): Table } } }).c;
  const [messagesT, threadsT, membershipsT] = [c.db.table("messages"), c.db.table("threads"), c.db.table("thread_folders")];
  const keys = Array.from({ length: 100 }, (_, i) => `Label_p107_${i}`);
  const seed = [...messagesT.all()].find((m) => !m.is_trash && !m.is_spam)!;
  // a copy of its thread, then 50,000 copies of the message in it, every one in all 100 (ingesting a 50,000-message
  // reply chain is minutes)
  const n = 50_000;
  const thread = { ...threadsT.get(seed.thread_id)!, id: threadsT.allocateId(), provider_thread_id: "p107-count" };
  const copies = Array.from({ length: n }, (_, i) => ({ ...seed, id: messagesT.allocateId(), thread_id: thread.id, provider_msg_id: `p107-count-${i}`, rfc_message_id: null, gmail_labels: JSON.stringify(keys) }));
  const rows = keys.map((folder) => ({ thread_id: thread.id, account_id: seed.account_id, folder, last_date: 0, unread: 0 }));
  direct(() => { threadsT.put(thread); copies.forEach((m) => messagesT.put(m)); rows.forEach((r) => membershipsT.put(r)); });
  try {
    const limit = 1000;
    type Counted = Awaited<ReturnType<typeof store.folders.count>>;
    let slices: (Sample & { result: Counted })[] = [];
    let counted = 0;
    let ms: number[] = [];
    // a slow slice of ours is slow in every pass; measured again when over, as bestOf
    for (let pass = 0; pass < 3 && !(ms.length && Math.max(...ms) <= FRAME * MULT); pass++) {
      slices = [];
      counted = 0;
      for (let after: Parameters<typeof store.folders.count>[2] = null; ; ) {
        const from = after;
        const s: Sample & { result: Counted } = await sampleAsync(() => store.folders.count(seed.account_id as number, keys, from, limit));
        slices.push(s);
        counted += s.result.messages;
        if (!s.result.next) break;
        after = s.result.next;
      }
      ms = settle(slices).ms;
    }
    const total = ms.reduce((a, b) => a + b, 0);
    console.log(`count over 100 sublabels of ${n}: ${slices.length} slices, ${total.toFixed(1)} ms in all, max ${Math.max(...ms).toFixed(2)} ms`);
    expect(Math.max(...ms), `one slice (${slices.length} slices, ${total.toFixed(1)} ms in all)`).toBeLessThanOrEqual(FRAME * MULT);
    expect(counted).toBe(n);
    // the conversation once (100 reads of it were five million visits), a slice of rows at a time
    expect(slices.length).toBeLessThanOrEqual(Math.ceil((n + 2 * keys.length) / limit) + keys.length + 2);
  } finally {
    direct(() => { rows.forEach((r) => membershipsT.deleteRow(r)); copies.forEach((m) => messagesT.deleteRow(m)); threadsT.deleteRow(thread); });
  }
}, 900_000);

it("plan 107: a delete's count over a 50,000-location mailbox walks it once across its slices, never again each slice (Codex code review round 5 #4)", async () => {
  type Table = { all(): Iterable<Record<string, unknown>>; get(id: unknown): Record<string, unknown> | undefined; allocateId(): number; put(row: Record<string, unknown>): unknown; deleteRow(row: Record<string, unknown>): void };
  const c = (store as unknown as { c: { db: { tx<T>(fn: () => T): T; table(name: string): Table } } }).c;
  const mem = c as unknown as Parameters<typeof countFolderMessages>[0];
  const [messagesT, threadsT, locationsT] = [c.db.table("messages"), c.db.table("threads"), c.db.table("message_locations")];
  const seed = [...messagesT.all()].find((m) => !m.is_trash && !m.is_spam)!;
  const account = seed.account_id as number;
  // 50,000 messages (copies, in a thread of their own) each placed in the mailbox, written straight into the tables
  const n = 50_000;
  const thread = { ...threadsT.get(seed.thread_id)!, id: threadsT.allocateId(), provider_thread_id: "p107-places" };
  const copies = Array.from({ length: n }, (_, i) => ({ ...seed, id: messagesT.allocateId(), thread_id: thread.id, provider_msg_id: `p107-places-${i}`, rfc_message_id: null }));
  const rows = copies.map((m, i) => ({ message_id: m.id, account_id: account, mailbox: "P107Places", uidvalidity: 1, uid: i + 1, flags: "[]" }));
  direct(() => { threadsT.put(thread); copies.forEach((m) => messagesT.put(m)); rows.forEach((r) => locationsT.put(r)); });
  try {
    const slices: Sample[] = [];
    let counted = 0;
    for (let after: Parameters<typeof countFolderMessages>[3] = null; ; ) {
      const from = after;
      let r!: ReturnType<typeof countFolderMessages>;
      slices.push(sampleSync(() => (r = countFolderMessages(mem, account, ["P107Places"], from, 100))));
      counted += r.messages;
      if (!r.next) break;
      after = r.next;
    }
    const ms = settle(slices).ms;
    const total = ms.reduce((a, b) => a + b, 0);
    console.log(`count of ${n} places: ${slices.length} slices, ${total.toFixed(1)} ms in all, max ${Math.max(...ms).toFixed(2)} ms`);
    expect(counted).toBe(n);
    expect(slices.length).toBeLessThanOrEqual(Math.ceil(n / 100) + 2);
    // the mailbox once in all (each slice walking and sorting all of it was 50,000 visits a slice)
    expect(total / n, `per place (${total.toFixed(1)} ms in all)`).toBeLessThanOrEqual(0.005 * MULT);
  } finally {
    direct(() => { rows.forEach((r) => locationsT.deleteRow(r)); copies.forEach((m) => messagesT.deleteRow(m)); threadsT.deleteRow(thread); });
  }
}, 900_000);

it("plan 259: an Outlook account's 50,000 messages each in one of 250 folders, 25,000 in one: membership written, its pages, triage beside it, a delta read, and its count and export a bounded stretch a call", async () => {
  const o = (await store.accounts.create({ kind: "outlook", email: "me@outlook.example", displayName: "Outlook", color: "brown", now: NOW })).account.id;
  type Table = { all(): Iterable<Record<string, unknown>>; get(id: unknown): Record<string, unknown> | undefined; allocateId(): number; put(row: Record<string, unknown>): unknown; deleteRow(row: Record<string, unknown>): void };
  const c = (store as unknown as { c: { db: { tx<T>(fn: () => T): T; table(name: string): Table } } }).c;
  const mem = c as unknown as Ctx;
  const [messagesT, threadsT, placedT] = [c.db.table("messages"), c.db.table("threads"), c.db.table("message_folders")];
  // (the shared store holds little by this test: its rows are its own) a message as ingest writes it, the copies' model,
  // and another account's unread conversation beside them
  const beside = (await store.accounts.create({ kind: "gmail", email: "beside@example.com", displayName: "Beside", color: "brown", now: NOW })).account.id;
  await store.sync.ingest([msg({ accountId: o, providerMsgId: "o259-model", rfcMessageId: "o259-model@perf.test", inInbox: false, folder: "Big" }), msg({ accountId: beside, providerMsgId: "o259-beside", rfcMessageId: "o259-beside@perf.test", gmailLabels: ["INBOX", "UNREAD"] })], { applyFilters: false, now: NOW, classifier: null });
  const seed = [...messagesT.all()].find((m) => m.provider_msg_id === "o259-model")!;
  const other = [...messagesT.all()].find((m) => m.provider_msg_id === "o259-beside")!.thread_id as number;
  const seedThread = threadsT.get(seed.thread_id)!;
  // 10,000 conversations of 5 (copies, written straight into the tables): the first 5,000's in "Big", the rest over 250 folders
  const THREADS = 10_000;
  const PER = 5;
  const threads = Array.from({ length: THREADS }, (_, i) => ({ ...seedThread, id: threadsT.allocateId(), account_id: o, provider_thread_id: `o259-${i}`, in_inbox: 0 }));
  // above every message there is: ingest numbers its own past the table's (a high-water mark), so the table's next id
  // can be one it gave already
  const firstId = [...messagesT.all()].reduce((top, m) => Math.max(top, m.id as number), 0) + 1;
  const copies = Array.from({ length: THREADS * PER }, (_, i) => ({ ...seed, id: firstId + i, account_id: o, thread_id: threads[Math.floor(i / PER)]!.id, provider_msg_id: `o259-${i}`, rfc_message_id: null, gmail_labels: null, in_inbox: 0, is_read: i % 3 === 0 ? 1 : 0, date: (seed.date as number) + i * 1000 }));
  const placed = copies.map((m, i) => ({ message_id: m.id, account_id: o, folder: i < (THREADS / 2) * PER ? "Big" : `F${i % 250}` }));
  // the model's own row goes: the folder is the copies'
  await store.sync.remove([seed.id as number]);
  direct(() => { threads.forEach((t) => threadsT.put(t)); copies.forEach((m) => messagesT.put(m)); placed.forEach((r) => placedT.put(r)); });
  try {
    // their membership, as ingest's recompute writes it (500 conversations a slice)
    const recompute: Sample[] = [];
    for (let i = 0; i < THREADS; i += 500) {
      const chunk = threads.slice(i, i + 500).map((t) => t.id as number);
      recompute.push(sampleSync(() => direct(() => refreshFolders(mem, chunk))));
    }
    const recomputeMs = settle(recompute).ms.sort((a, b) => a - b);
    console.log(`Outlook membership of 500 conversations (2,500 messages): max ${recomputeMs.at(-1)!.toFixed(2)} ms`);
    expect(recomputeMs.at(-1)!, "Outlook membership of 500 conversations").toBeLessThanOrEqual(FRAME * MULT);
    await store.folders.replace(o, [{ key: "Big", path: ["Big"], selectable: true }, ...Array.from({ length: 250 }, (_, i) => ({ key: `F${i}`, path: [`F${i}`], selectable: true }))]);
    const folder = { view: "all" as const, accountId: o, folder: "Big", now: NOW };
    expect((await store.threads.list({ ...folder, limit: 100 })).items).toHaveLength(100);
    // (its order builds in the background, as any folder's first read starts it)
    await new Promise((resolve) => setTimeout(resolve, 300));
    // (the sidebar's counts read memberships alone, whoever wrote them: the own-folders case above gates them)
    const page = await warm(() => store.threads.list({ ...folder, limit: 100 }));
    console.log(`Outlook folder first page: ${page.ms.toFixed(2)} ms`);
    expect(page.ms, "Outlook folder first page").toBeLessThanOrEqual(FRAME * MULT);
    // triage beside it: another account's conversation (membership reads Outlook's folders too) and one in the folder
    for (const [label, threadId] of [["another account's", other], ["one in the folder", threads[0]!.id as number]] as const) {
      // every sample changes the thread (read, unread, …), and is checked to: never a no-op timed (Codex code review #7)
      const ms: number[] = [];
      for (const action of ["markRead", "markUnread", "markRead", "markUnread"] as const) {
        ms.push((await timed(() => store.threads.act({ threadIds: [threadId], action, signal: null, now: NOW }))).ms);
        expect((await store.threads.summaries([threadId]))[0]!.unread, `Outlook: ${action}, ${label}: it changed the thread`).toBe(action === "markUnread");
      }
      const median = ms.sort((a, b) => a - b)[2]!;
      console.log(`Outlook: mark read or unread, ${label}: median ${median.toFixed(2)} ms`);
      expect(median, `Outlook: mark read or unread, ${label}`).toBeLessThanOrEqual(FRAME * MULT);
    }
    // a delta read that saw 200 move out of Big, as ingest's slice
    const moved = copies.slice(1000, 1200).map((m) => msg({ accountId: o, providerMsgId: m.provider_msg_id as string, inInbox: false, isRead: true, folder: "F7" }));
    const delta = await timed(() => store.sync.ingest(moved, { applyFilters: false, now: NOW, classifier: null }));
    console.log(`Outlook: a delta read moving 200 messages: ${delta.ms.toFixed(1)} ms`);
    expect(delta.ms, "Outlook: a delta read moving 200 messages").toBeLessThanOrEqual(200 * MULT);
    const big = [...placedT.all()].filter((r) => r.account_id === o && r.folder === "Big").length;
    expect(big).toBe((THREADS / 2) * PER - 200);
    // a delete's count, then its export: every call within a frame, the folder walked once across them
    const counts: Sample[] = [];
    let counted = 0;
    for (let at: FolderCountCursor | null = null; ; ) {
      const from = at;
      let r!: ReturnType<typeof countFolderMessages>;
      counts.push(sampleSync(() => (r = countFolderMessages(mem, o, ["Big", "F7", "Big"], from, 100))));
      counted += r.messages;
      if (!r.next) break;
      at = r.next;
    }
    const countMs = settle(counts).ms;
    const countTotal = countMs.reduce((a, b) => a + b, 0);
    console.log(`Outlook count of ${counted}: ${counts.length} slices, ${countTotal.toFixed(1)} ms in all, max ${Math.max(...countMs).toFixed(2)} ms`);
    expect(counted).toBe(big + [...placedT.all()].filter((r) => r.account_id === o && r.folder === "F7").length);
    expect(counts.length).toBeLessThanOrEqual(Math.ceil(counted / 100) + 4);
    expect(Math.max(...countMs), "Outlook count: one slice").toBeLessThanOrEqual(FRAME * MULT);
    expect(countTotal / counted, `Outlook count: per message (${countTotal.toFixed(1)} ms in all)`).toBeLessThanOrEqual(0.005 * MULT);
    const stretches: Sample[] = [];
    let exported = 0;
    for (let at: FolderExportCursor | null = null; ; ) {
      const from = at;
      let r!: ReturnType<typeof exportIds>;
      stretches.push(sampleSync(() => (r = exportIds(mem, { accountId: o, folder: "Big" }, from, 1000))));
      exported += r.messages.length;
      if (!r.next) break;
      at = r.next;
    }
    const exportMs = settle(stretches).ms;
    console.log(`Outlook export of ${exported}: ${stretches.length} calls, max ${Math.max(...exportMs).toFixed(2)} ms`);
    expect(exported).toBe(big);
    expect(stretches.length).toBeLessThanOrEqual(Math.ceil(big / 1000) + 2 * Math.ceil(big / 16_384) + 2);
    expect(Math.max(...exportMs), "Outlook export: one call").toBeLessThanOrEqual(FRAME * MULT);
  } finally {
    direct(() => { copies.forEach((m) => { if (messagesT.get(m.id)) messagesT.deleteRow(messagesT.get(m.id)!); }); threads.forEach((t) => { if (threadsT.get(t.id)) threadsT.deleteRow(threadsT.get(t.id)!); }); });
    await store.accounts.remove(o);
    await store.accounts.remove(beside);
  }
}, 900_000);

it("plan 107: a standard view's export at 500,000 threads: an account beside them, the account itself cold and after arrivals, and when they go between its calls: a bounded stretch a call (Codex code review rounds 9 #3, 13 #2, 15 #3)", async () => {
  // a store of its own: rows no other test needs. 500,000: what these guard against is a walk or a sort of them all in one
  // call, about 30 and 50 ms here (double that at a million), over the frame either way
  const own = await IdbMailStore.open({ name: `${name}-view-export`, factory: indexedDB, platform, instantSearch: false });
  await own.whenLoaded();
  try {
    const c = (own as unknown as { c: Ctx }).c;
    const threads = c.db.table("threads") as unknown as MirrorTable;
    const { account } = await own.accounts.create({ kind: "gmail", email: "many@example.com", displayName: "Many", color: "brown", now: 0 });
    const { account: empty } = await own.accounts.create({ kind: "gmail", email: "empty@example.com", displayName: "Empty", color: "brown", now: 0 });
    const N = 500_000;
    const ARRIVALS = 100;
    const first = 90_000_000;
    const row = (id: number) => ({ id, account_id: account.id, last_date: 0, message_count: 0, unread_count: 0 });
    // empty threads, written in reverse (the index holds them newest first): what's timed is the walk of the account's threads
    for (let i = N - 1; i >= 0; i--) threads.load(row(first + i));
    // an account with nothing here: none of the threads walked is its
    const beside: Sample[] = [];
    let besideCalls = 0;
    for (let after: FolderExportCursor | null = null; ; ) {
      let r!: ReturnType<typeof exportIds>;
      const from: FolderExportCursor | null = after;
      beside.push(sampleSync(() => (r = exportIds(c, { accountId: empty.id, view: "inbox" }, from, 1000))));
      besideCalls++;
      expect(r.messages).toEqual([]);
      if (!r.next) break;
      after = r.next;
    }
    const besideMs = settle(beside).ms.sort((a, b) => a - b);
    console.log(`an empty account's Inbox export beside ${N} threads: ${besideCalls} calls, max ${besideMs.at(-1)!.toFixed(2)} ms`);
    // before: one call walked every thread (~57 ms at a million); now it reads only its own account's threads (round 13 #2)
    expect(besideCalls).toBe(1);
    expect(besideMs.at(-1)!).toBeLessThanOrEqual(FRAME * MULT);
    const limit = 2000;
    const exportAll = (label: string, expected: number) => {
      const samples: Sample[] = [];
      let pending = 0;
      for (let after: FolderExportCursor | null = null; ; ) {
        let r!: ReturnType<typeof exportIds>;
        const from: FolderExportCursor | null = after;
        samples.push(sampleSync(() => (r = exportIds(c, { accountId: account.id, view: "inbox" }, from, limit))));
        if (!r.next) break;
        if (r.next.thread < 0) pending++;
        after = r.next;
      }
      const ms = settle(samples).ms.sort((a, b) => a - b);
      console.log(`Inbox export of ${expected} threads, ${label}: ${samples.length} calls (${pending} reading), max ${ms.at(-1)!.toFixed(2)} ms`);
      // every thread visited once, in stretches of `limit`
      expect(samples.length - pending, `${label}: stretches`).toBe(Math.floor(expected / limit) + 1);
      // before: the first call collected and sorted every thread of the store (~100 ms at a million, half of it here)
      expect(ms.at(-1)!, `${label}: one call`).toBeLessThanOrEqual(FRAME * MULT);
    };
    // nothing has read the store's threads since it opened
    exportAll("cold", N);
    // new mail: threads in, every kept order of the store's threads let go
    const arrive = (from: number, n: number) => direct(() => { for (let i = n - 1; i >= 0; i--) threads.put(row(from + i)); }, own);
    arrive(first + N, ARRIVALS);
    exportAll("after arrivals", N + ARRIVALS);
    // and again with its orders let go, when all of it goes after the first stretch, the runs still kept
    arrive(first + N + ARRIVALS, ARRIVALS);
    const total = N + 2 * ARRIVALS;
    const samples: Sample[] = [];
    let stretches = 0;
    let deleted = false;
    for (let after: FolderExportCursor | null = null; ; ) {
      let r!: ReturnType<typeof exportIds>;
      const from: FolderExportCursor | null = after;
      samples.push(sampleSync(() => (r = exportIds(c, { accountId: account.id, view: "inbox" }, from, limit))));
      if (!r.next) break;
      after = r.next;
      if (r.next.thread < 0 || deleted) continue;
      stretches++;
      deleted = true;
      direct(() => { for (let i = 0; i < total; i++) threads.delete(first + i); }, own);
    }
    expect(stretches).toBe(1);
    const ms = settle(samples).ms.sort((a, b) => a - b);
    console.log(`Inbox export of ${total} threads gone after its first stretch: ${samples.length} calls, max ${ms.at(-1)!.toFixed(2)} ms`);
    // before: the call after the deletion looked at every gone id (~1,000,000) in one go
    expect(ms.at(-1)!).toBeLessThanOrEqual(FRAME * MULT);
  } finally {
    await own.close();
  }
}, 900_000);

it("plan 107: an export and a count of a 500,000-message conversation read it a bounded stretch a call, its order kept across them and read again when it changes (Codex code review round 10 #3)", async () => {
  // a store of its own: a million rows written and let go would leave the shared one's writes behind for the others
  const own = await IdbMailStore.open({ name: `${name}-long-thread`, factory: indexedDB, platform, instantSearch: false });
  try {
    const c = (own as unknown as { c: Ctx & { db: { tx<T>(fn: () => T): T; table(name: string): { load(row: Record<string, unknown>): void; put(row: Record<string, unknown>): unknown } } } }).c;
    await own.whenLoaded();
    const { account } = await own.accounts.create({ kind: "gmail", email: "long@example.com", displayName: "Long", color: "brown", now: 0 });
    // over the frame either way: reading and sorting all of it per call was ~55 ms at a million
    const N = 500_000;
    const thread = 70_000_000;
    // written in reverse: the index holds them newest first, so nothing's in order by luck
    const message = (id: number) => ({ id, account_id: account.id, thread_id: thread, provider_msg_id: `long-${id}`, date: id, is_draft: 0, is_trash: 0, is_spam: 0, gmail_labels: '["Label_long"]' });
    c.db.table("threads").load({ id: thread, account_id: account.id, last_date: 0, message_count: N, unread_count: 0 });
    c.db.table("thread_folders").load({ thread_id: thread, account_id: account.id, folder: "Label_long", last_date: 0, unread: 0 });
    for (let i = N; i >= 1; i--) c.db.table("messages").load(message(80_000_000 + i));
    const limit = 2000;
    let total = N;
    const once = () => {
      // the export, with a message added to the conversation halfway: its order is read again, and the new one comes
      const samples: Sample[] = [];
      const seen: number[] = [];
      let added = false;
      for (let after: FolderExportCursor | null = null; ; ) {
        let r!: ReturnType<typeof exportIds>;
        const from = after;
        samples.push(sampleSync(() => (r = exportIds(c, { accountId: account.id, folder: "Label_long" }, from, limit))));
        for (const m of r.messages) seen.push(m.id);
        if (!r.next) break;
        after = r.next;
        if (!added && seen.length >= N / 2) { added = true; total++; c.db.tx(() => c.db.table("messages").put(message(80_000_000 + total))); }
      }
      expect(seen.length).toBe(total);
      for (let i = 1; i < seen.length; i++) if (seen[i]! <= seen[i - 1]!) throw new Error(`out of order at ${i}`);
      // the count
      const counts: Sample[] = [];
      let counted = 0;
      for (let at: FolderCountCursor | null = null; ; ) {
        let r!: ReturnType<typeof countFolderMessages>;
        const from = at;
        counts.push(sampleSync(() => (r = countFolderMessages(c, account.id, ["Label_long"], from, limit))));
        counted += r.messages;
        if (!r.next) break;
        at = r.next;
      }
      expect(counted).toBe(total);
      return [["export", samples], ["count", counts]] as const;
    };
    // a pass with a call over budget goes again, the best counting: a call that reads and sorts it all is slow in every pass
    let runs = once();
    const worst = (r: typeof runs) => Math.max(...r.map(([, s]) => Math.max(...settle(s).ms)));
    for (let pass = 1; pass < 3 && worst(runs) > FRAME * MULT; pass++) {
      const again = once();
      if (worst(again) < worst(runs)) runs = again;
    }
    for (const [run, s] of runs) {
      const ms = settle(s).ms.sort((a, b) => a - b);
      const sum = ms.reduce((a, b) => a + b, 0);
      console.log(`${run} of a ${N}-message conversation: ${s.length} calls, ${sum.toFixed(1)} ms in all, max ${ms.at(-1)!.toFixed(2)} ms`);
      // before: every call read and sorted all of it
      expect(ms.at(-1)!, `${run}: one call`).toBeLessThanOrEqual(FRAME * MULT);
      expect(s.length, `${run}: calls`).toBeLessThanOrEqual(Math.ceil((total + 1) / limit) + 2 * Math.ceil((total + 1) / 16_384) + 4);
    }
  } finally {
    await own.close();
  }
}, 900_000);

