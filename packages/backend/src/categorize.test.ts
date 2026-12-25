import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import dc from "node:diagnostics_channel";
import { encodeFeatures, extractFeatures } from "@terno/core";
import { createAi, promptText, type CompletionRequest, type ModelTransport } from "@terno/ai";
import { addToCategory, createAccount, createCategory, ingestMessages, openDatabase, putSecret, seedDataset, setSetting, type IncomingMessage, sqlDb } from "@terno/db";
import { demoRegistry } from "@terno/mail";
import { generateDataset } from "@terno/mock-data";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher, type BackendOptions } from "./backend";

const NOW = Date.UTC(2026, 9, 22, 12);
const DAY = 86_400_000;
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});
const seedDirs: string[] = [];
afterAll(() => { for (const dir of seedDirs) rmSync(dir, { recursive: true, force: true }); });

function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}

function open(dir: string, now: () => number = () => NOW, options: Pick<BackendOptions, "aiFactory" | "log"> = {}) {
  const backend = new Backend({ dbPath: join(dir, "terno.db"), version: "test", cipher: plaintextCipher, providers: demoRegistry, now, autoSync: false, ...options });
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "renderer", origin: "renderer" });
  return { backend, client: new RpcClient(c) };
}

async function setup(options: { seed?: boolean; from?: string } & Pick<BackendOptions, "aiFactory" | "log"> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "terno-cat-"));
  if (options.from) copyFileSync(options.from, join(dir, "terno.db"));
  const { backend, client } = open(dir, () => NOW, options);
  await backend.store.ready;
  let stopped = false;
  cleanups.push(async () => {
    if (!stopped) await backend.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  });
  if (options.seed) seedDataset(sqlDb(backend.store), generateDataset({ threads: 600, accounts: 2, seed: 9, now: NOW }), { now: NOW });
  const stop = async () => {
    stopped = true;
    await backend.stop();
  };
  return { backend, client, dir, stop };
}

let n = 0;
function incoming(accountId: number, over: Partial<IncomingMessage> = {}): IncomingMessage {
  n++;
  return {
    accountId,
    providerMsgId: `c${n}`,
    providerThreadId: null,
    rfcMessageId: `c${n}@x`,
    inReplyTo: null,
    references: [],
    from: { name: "Uber Receipts", email: "uber.receipts@uber.com" },
    to: [{ name: "Me", email: "me@example.com" }],
    cc: [],
    bcc: [],
    subject: `Tu recibo de Uber · $${n}.00 MXN`,
    date: NOW - DAY,
    snippet: "",
    bodyText: `Gracias por tu viaje. Total: $${n}.00 MXN. Factura ${n} disponible.`,
    bodyHtml: null,
    bodyState: "full",
    listId: null,
    isRead: false,
    isStarred: false,
    inInbox: true,
    isSent: false,
    isDraft: false,
    isTrash: false,
    isSpam: false,
    hasAttachments: false,
    size: 10,
    ...over,
  };
}

describe("categorizer: training hooks", () => {
  it("UI adds train the in-memory model only after their transaction commits", async () => {
    const { backend, client } = await setup();
    const acct = createAccount(sqlDb(backend.store), { kind: "imap", email: "me@example.com", displayName: "Me", color: "brown" }).id;
    const cat = createCategory(sqlDb(backend.store), "Facturas", "amber").id;
    const r = ingestMessages(sqlDb(backend.store), [incoming(acct), incoming(acct), incoming(acct)]);
    const threads = [...r.touchedThreads];
    await backend.categorizer.rebuildNow();
    const model = backend.categorizer.model!;

    const res = await client.call("categories.addThreads", { categoryId: cat, threadIds: threads.slice(0, 2) });
    expect(res).toEqual({ added: 2, addedIds: threads.slice(0, 2), batchId: expect.any(Number) });
    expect(model.positives(cat)).toBe(2);

    // a store command that rolls back hands back no deltas: RAM stays untouched
    await expect(
      backend.store.categories.add({ categoryId: 987_654, threadIds: [threads[2]!], addedBy: "user", now: NOW }).then((out) => backend.categorizer.apply(out.deltas)),
    ).rejects.toThrow(/FOREIGN KEY/);
    expect(model.positives(cat)).toBe(2);
    expect(sqlDb(backend.store).get("SELECT 1 FROM cls_examples WHERE thread_id = ?", threads[2]!)).toBeUndefined();

    // removal: positive untrained, strong negative trained
    await client.call("categories.removeThreads", { categoryId: cat, threadIds: [threads[0]!] });
    expect(model.positives(cat)).toBe(1);
    expect(sqlDb(backend.store).get("SELECT label, weight FROM cls_examples WHERE thread_id = ?", threads[0]!)).toEqual({ label: -1, weight: 3 });
  });

  it("plan 323: categorize.reject says no for every thread, in slices past a handful, each a negative example", async () => {
    const { backend, client } = await setup();
    const acct = createAccount(sqlDb(backend.store), { kind: "imap", email: "me@example.com", displayName: "Me", color: "brown" }).id;
    const cat = createCategory(sqlDb(backend.store), "Facturas", "amber").id;
    const threads = [...ingestMessages(sqlDb(backend.store), Array.from({ length: 25 }, () => incoming(acct))).touchedThreads];
    await backend.categorizer.rebuildNow();
    const budgeted = vi.spyOn(backend, "runBudgeted");
    expect(await client.call("categorize.reject", { categoryId: cat, threadIds: threads })).toEqual({ ok: true });
    // more than a handful: through the time-budgeted slices, so other requests keep flowing (Codex code review #5)
    expect(budgeted).toHaveBeenCalledTimes(1);
    const rows = sqlDb(backend.store).all<{ label: number; source: string }>(`SELECT label, source FROM cls_examples WHERE category_id = ? AND thread_id IN (${threads.join()})`, cat);
    expect(rows).toHaveLength(25);
    expect(rows.every((r) => r.label === -1 && r.source === "reject")).toBe(true);
    await expect(client.call("categorize.reject", { categoryId: 987_654, threadIds: [threads[0]!] })).rejects.toThrow();
  });

  it("snackbar adds are bulk (half weight) and the whole batch undoes exactly", async () => {
    const { backend, client } = await setup();
    const acct = createAccount(sqlDb(backend.store), { kind: "imap", email: "me@example.com", displayName: "Me", color: "brown" }).id;
    const cat = createCategory(sqlDb(backend.store), "Facturas", "amber").id;
    const threads = [...ingestMessages(sqlDb(backend.store), [incoming(acct), incoming(acct), incoming(acct)]).touchedThreads];
    await backend.categorizer.rebuildNow();
    await client.call("categories.addThreads", { categoryId: cat, threadIds: [threads[0]!] });
    const bulk = await client.call("categories.addThreads", { categoryId: cat, threadIds: threads, source: "snackbar" });
    expect(bulk.addedIds).toEqual(threads.slice(1));
    expect(sqlDb(backend.store).all<{ source: string; weight: number }>("SELECT source, weight FROM cls_examples ORDER BY thread_id").map((r) => [r.source, r.weight])).toEqual([["user", 1], ["bulk", 0.5], ["bulk", 0.5]]);
    expect(await client.call("categorize.undo", { batchId: bulk.batchId! })).toEqual({ removed: 2 });
    expect(backend.categorizer.model!.positives(cat)).toBe(1);
    expect(sqlDb(backend.store).all<{ thread_id: number }>("SELECT thread_id FROM thread_categories").map((r) => r.thread_id)).toEqual([threads[0]]);
    // undoing the picker add (reason "undo") forgets it without a negative
    await client.call("categories.removeThreads", { categoryId: cat, threadIds: [threads[0]!], reason: "undo" });
    expect(backend.categorizer.model!.positives(cat)).toBe(0);
    expect(sqlDb(backend.store).get("SELECT 1 FROM cls_examples")).toBeUndefined();
  });

  it("removing or undoing returns old uncategorized threads to the background", async () => {
    const { backend, client } = await setup();
    const acct = createAccount(sqlDb(backend.store), { kind: "imap", email: "me@example.com", displayName: "Me", color: "brown" }).id;
    const cat = createCategory(sqlDb(backend.store), "Facturas", "amber").id;
    const threads = [...ingestMessages(sqlDb(backend.store), Array.from({ length: 6 }, (_, i) => incoming(acct, { date: NOW - (10 + i) * DAY })), NOW).touchedThreads];
    await backend.categorizer.rebuildNow();
    const model = backend.categorizer.model!;
    expect(model.backgroundSize).toBe(6);
    const bulk = await client.call("categories.addThreads", { categoryId: cat, threadIds: threads.slice(0, 4), source: "snackbar" });
    await client.call("categories.addThreads", { categoryId: cat, threadIds: threads.slice(4) });
    expect(model.backgroundSize).toBe(0);
    await client.call("categorize.undo", { batchId: bulk.batchId! });
    expect(model.backgroundSize).toBe(4);
    await client.call("categories.removeThreads", { categoryId: cat, threadIds: threads.slice(4) });
    expect(model.backgroundSize).toBe(6);
    // RAM matches what a rebuild would compute
    const fresh = await backend.categorizer.rebuildNow();
    expect(fresh.backgroundSize).toBe(6);
  });

  it("plan 77: a leave's threads go back to the background when it is trained, so a move resumed after a crash still sends them", async () => {
    const { backend, client } = await setup();
    const acct = createAccount(sqlDb(backend.store), { kind: "imap", email: "me@example.com", displayName: "Me", color: "brown" }).id;
    const cat = createCategory(sqlDb(backend.store), "Facturas", "amber").id;
    const threads = [...ingestMessages(sqlDb(backend.store), Array.from({ length: 3 }, (_, i) => incoming(acct, { date: NOW - (10 + i) * DAY })), NOW).touchedThreads];
    await backend.categorizer.rebuildNow();
    const model = backend.categorizer.model!;
    await client.call("categories.addThreads", { categoryId: cat, threadIds: threads });
    expect(model.backgroundSize).toBe(0);
    const { batchId } = await backend.store.categories.beginMove({ to: cat, threadIds: threads, addedBy: "user", now: NOW, source: "sender", leave: true });
    // the memberships leave, then the app stops before training: nothing of the model is touched yet
    for (const t of await backend.store.categories.movePending(batchId)) backend.categorizer.apply((await backend.store.categories.applyMoveSlice(batchId, [t], NOW)).deltas);
    expect(model.backgroundSize).toBe(0);
    // the resume (training) sends them back
    await backend.finishMove(batchId);
    expect(model.backgroundSize).toBe(3);
    expect((await backend.categorizer.rebuildNow()).backgroundSize).toBe(3);
  });

  it("an add that changes nothing returns no undo handle", async () => {
    const { backend, client } = await setup();
    const acct = createAccount(sqlDb(backend.store), { kind: "imap", email: "me@example.com", displayName: "Me", color: "brown" }).id;
    const cat = createCategory(sqlDb(backend.store), "Facturas", "amber").id;
    const [t] = [...ingestMessages(sqlDb(backend.store), [incoming(acct)]).touchedThreads];
    await client.call("categories.addThreads", { categoryId: cat, threadIds: [t!] });
    expect(await client.call("categories.addThreads", { categoryId: cat, threadIds: [t!] })).toEqual({ added: 0, addedIds: [], batchId: null });
    await expect(client.call("categories.addThreads", { categoryId: 999, threadIds: [t!] })).rejects.toThrow(/no longer exists/);
  });

  it("plan 325: \"not this category\" twice for a sender withdraws its other waiting suggestions there, and says they changed", async () => {
    const { backend, client } = await setup();
    const db = sqlDb(backend.store);
    const acct = createAccount(db, { kind: "imap", email: "me@example.com", displayName: "Me", color: "brown" }).id;
    const cat = createCategory(db, "Facturas", "amber").id;
    const vercel = { name: "Vercel", email: "billing@vercel.com" };
    const vendors = ["uber.receipts@uber.com", "recibos@rappi.com", "billing@posthog.com", "invoice@anthropic.com", "no_reply@apple.com"];
    const filed = [...ingestMessages(db, Array.from({ length: 15 }, (_, i) => incoming(acct, { from: { name: "Vendor", email: vendors[i % 5]! } }))).touchedThreads];
    // everyday mail: the background the receipts stand out from
    ingestMessages(db, Array.from({ length: 40 }, (_, i) => incoming(acct, { from: { name: "Ana", email: `amigo${i % 8}@gmail.com` }, subject: "Comida el sabado", bodyText: "Hola, nos vemos el sabado", date: NOW - 10 * DAY })));
    const waiting = [...ingestMessages(db, [incoming(acct, { from: vercel }), incoming(acct, { from: vercel }), incoming(acct, { from: vercel }), incoming(acct, { from: { name: "Uber", email: "uber.receipts@uber.com" } })]).touchedThreads];
    for (const t of filed) addToCategory(db, { categoryId: cat, threadIds: [t], addedBy: "user", now: NOW });
    await backend.categorizer.rebuildNow();
    // suggestions as the engine wrote them this morning
    for (const t of waiting) db.run("INSERT INTO cls_decisions (thread_id, category_id, kind, p, explain_json, at) VALUES (?, ?, 'suggest', 0.95, '[]', ?)", t, cat, NOW - DAY);
    const changed: number[] = [];
    const notify = vi.spyOn(backend, "notifyChanged").mockImplementation((ids) => void changed.push(...ids));
    const pending = () => db.all<{ thread_id: number }>("SELECT thread_id FROM cls_decisions WHERE kind = 'suggest' AND outcome IS NULL ORDER BY thread_id").map((r) => r.thread_id);
    await client.call("categorize.feedback", { threadId: waiting[0]!, categoryId: cat, verdict: "reject" });
    await backend.categorizer.recheck([]);
    // one "no" isn't a pattern: the sender's other receipts still wait
    expect(pending()).toEqual(waiting.slice(1));
    await client.call("categorize.feedback", { threadId: waiting[1]!, categoryId: cat, verdict: "reject" });
    await backend.categorizer.recheck([]);
    expect(pending()).toEqual([waiting[3]!]);
    expect(changed).toContain(waiting[2]!);
    notify.mockRestore();
  });

  it("plan 325: a rebuild's snapshot is saved only once every waiting suggestion was checked against it", async () => {
    const { backend } = await setup();
    const db = sqlDb(backend.store);
    const acct = createAccount(db, { kind: "imap", email: "me@example.com", displayName: "Me", color: "brown" }).id;
    const cat = createCategory(db, "Facturas", "amber").id;
    const threads = [...ingestMessages(db, [incoming(acct), incoming(acct), incoming(acct), incoming(acct)]).touchedThreads];
    for (const t of threads.slice(0, 3)) addToCategory(db, { categoryId: cat, threadIds: [t], addedBy: "user", now: NOW });
    db.run("INSERT INTO cls_decisions (thread_id, category_id, kind, p, explain_json, at) VALUES (?, ?, 'suggest', 0.9, '[]', ?)", threads[3]!, cat, NOW);
    const failing = vi.spyOn(backend.store.categorize, "recheckSuggestions").mockRejectedValue(new Error("quit mid-pass"));
    await backend.categorizer.rebuild();
    await backend.categorizer.recheck([]);
    await backend.categorizer.persist();
    // cut short: the next start finds no snapshot of this scoring and does it all again
    expect((await backend.store.categorize.loadSnapshot()).snapshot).toBeNull();
    failing.mockRestore();
    await backend.categorizer.recheck(null);
    await backend.categorizer.persist();
    expect((await backend.store.categorize.loadSnapshot()).snapshot).not.toBeNull();
  });

  it("plan 325: a \"no\" re-checks its sender's rows at once, the rest of the category when idle; idle retries a failed pass", async () => {
    const { backend, client } = await setup();
    const db = sqlDb(backend.store);
    const acct = createAccount(db, { kind: "imap", email: "me@example.com", displayName: "Me", color: "brown" }).id;
    const cat = createCategory(db, "Facturas", "amber").id;
    const filed = [...ingestMessages(db, [incoming(acct), incoming(acct), incoming(acct)]).touchedThreads];
    for (const t of filed) addToCategory(db, { categoryId: cat, threadIds: [t], addedBy: "user", now: NOW });
    // mail nothing in Facturas looks like, from two newsletters, waiting as an older scoring left it
    const letter = (email: string) => incoming(acct, { from: { name: "News", email }, subject: "Como ganarle a tu competencia", bodyText: "atardeceres playa amigo" });
    const waiting = [...ingestMessages(db, [letter("a@news.example"), letter("a@news.example"), letter("b@news.example")]).touchedThreads];
    const [a1, , b] = waiting;
    await backend.categorizer.rebuildNow();
    for (const t of waiting) db.run("INSERT INTO cls_decisions (thread_id, category_id, kind, p, explain_json, at) VALUES (?, ?, 'suggest', 0.95, '[]', ?)", t, cat, NOW);
    const pending = () => db.all<{ thread_id: number }>("SELECT thread_id FROM cls_decisions WHERE kind = 'suggest' AND outcome IS NULL ORDER BY thread_id").map((r) => r.thread_id);
    await client.call("categorize.feedback", { threadId: a1!, categoryId: cat, verdict: "reject" });
    await backend.categorizer.recheck([]);
    // at once: only a@news.example's other row was looked at
    expect(pending()).toEqual([b!]);
    const failing = vi.spyOn(backend.store.categorize, "recheckSuggestions").mockRejectedValueOnce(new Error("disk full"));
    await backend.categorizer.idle();
    // idle's pass for the rest failed: no snapshot, and the next idle checks everything
    expect((await backend.store.categorize.loadSnapshot()).snapshot).toBeNull();
    expect(pending()).toEqual([b!]);
    failing.mockRestore();
    await backend.categorizer.idle();
    expect(pending()).toEqual([]);
    expect((await backend.store.categorize.loadSnapshot()).snapshot).not.toBeNull();
  });

  it("plan 325: a re-check gives the event loop a turn after every store command, however small the categories", async () => {
    const { backend } = await setup();
    const db = sqlDb(backend.store);
    const acct = createAccount(db, { kind: "imap", email: "me@example.com", displayName: "Me", color: "brown" }).id;
    const threads = [...ingestMessages(db, Array.from({ length: 20 }, () => incoming(acct))).touchedThreads];
    await backend.categorizer.rebuildNow();
    for (const [i, t] of threads.entries()) {
      const cat = createCategory(db, `C${i}`, "amber").id;
      db.run("INSERT INTO cls_decisions (thread_id, category_id, kind, p, explain_json, at) VALUES (?, ?, 'suggest', 0.9, '[]', ?)", t, cat, NOW);
    }
    const yields = vi.spyOn(backend.platform, "yield");
    await backend.categorizer.recheck(null);
    // SQLite's commands run synchronously: one page per category must not become one long turn
    expect(yields.mock.calls.length).toBeGreaterThanOrEqual(20);
    yields.mockRestore();
  });

  it("plan 325: a re-check that fails after feedback leaves no snapshot the next start would adopt", async () => {
    const { backend, client } = await setup();
    const db = sqlDb(backend.store);
    const acct = createAccount(db, { kind: "imap", email: "me@example.com", displayName: "Me", color: "brown" }).id;
    const cat = createCategory(db, "Facturas", "amber").id;
    const threads = [...ingestMessages(db, [incoming(acct), incoming(acct), incoming(acct), incoming(acct), incoming(acct)]).touchedThreads];
    for (const t of threads.slice(0, 3)) addToCategory(db, { categoryId: cat, threadIds: [t], addedBy: "user", now: NOW });
    await backend.categorizer.rebuild();
    await backend.categorizer.recheck([]);
    await backend.categorizer.persist();
    expect(await backend.categorizer.load()).toBe(true);
    // two waiting: the "no" to one leaves the other to check
    for (const t of threads.slice(3)) db.run("INSERT INTO cls_decisions (thread_id, category_id, kind, p, explain_json, at) VALUES (?, ?, 'suggest', 0.9, '[]', ?)", t, cat, NOW);
    const failing = vi.spyOn(backend.store.categorize, "recheckSuggestions").mockRejectedValue(new Error("disk full"));
    await client.call("categorize.feedback", { threadId: threads[3]!, categoryId: cat, verdict: "reject" });
    await backend.categorizer.recheck([]);
    await backend.categorizer.persist();
    failing.mockRestore();
    // the saved model is from before the "no": a start rebuilds and checks again
    expect(await backend.categorizer.load()).toBe(false);
  });

  it("plan 325: no snapshot while a re-check waits, and turning categorizing on again checks everything", async () => {
    const { backend, client } = await setup();
    const db = sqlDb(backend.store);
    const acct = createAccount(db, { kind: "imap", email: "me@example.com", displayName: "Me", color: "brown" }).id;
    const cat = createCategory(db, "Facturas", "amber").id;
    const threads = [...ingestMessages(db, [incoming(acct), incoming(acct), incoming(acct), incoming(acct)]).touchedThreads];
    for (const t of threads.slice(0, 3)) addToCategory(db, { categoryId: cat, threadIds: [t], addedBy: "user", now: NOW });
    await backend.categorizer.rebuild();
    await backend.categorizer.recheck([]);
    db.run("INSERT INTO cls_decisions (thread_id, category_id, kind, p, explain_json, at) VALUES (?, ?, 'suggest', 0.9, '[]', ?)", threads[3]!, cat, NOW);
    const held = gate();
    const real = backend.store.categorize.recheckSuggestions.bind(backend.store.categorize);
    const slow = vi.spyOn(backend.store.categorize, "recheckSuggestions").mockImplementation(async (r) => (await held.promise, real(r)));
    const running = backend.categorizer.recheck([cat]);
    await backend.categorizer.persist();
    expect((await backend.store.categorize.loadSnapshot()).snapshot).toBeNull();
    held.release();
    await running;
    await backend.categorizer.persist();
    expect((await backend.store.categorize.loadSnapshot()).snapshot).not.toBeNull();
    slow.mockRestore();

    const recheck = vi.spyOn(backend.categorizer, "recheck");
    await client.call("settings.update", { autoCategorize: "off" });
    expect(recheck).not.toHaveBeenCalled();
    await client.call("settings.update", { autoCategorize: "suggest" });
    expect(recheck).toHaveBeenCalledWith(null);
    recheck.mockRestore();
  });

  it("plan 77: everything from a sender leaves a category (a user removal each); other senders and categories stay; undo is exact", async () => {
    const { backend, client } = await setup();
    const acct = createAccount(sqlDb(backend.store), { kind: "imap", email: "me@example.com", displayName: "Me", color: "brown" }).id;
    const cat = createCategory(sqlDb(backend.store), "Facturas", "amber").id;
    const other = createCategory(sqlDb(backend.store), "Viajes", "cyan").id;
    const rappi = { name: "Rappi", email: "recibos@rappi.com" };
    const mine = [...ingestMessages(sqlDb(backend.store), [incoming(acct, { from: rappi }), incoming(acct, { from: rappi }), incoming(acct, { from: rappi })]).touchedThreads];
    const [uber] = [...ingestMessages(sqlDb(backend.store), [incoming(acct)]).touchedThreads];
    await backend.categorizer.rebuildNow();
    await client.call("categories.addThreads", { categoryId: cat, threadIds: [mine[0]!, uber!] });
    await client.call("categories.addThreads", { categoryId: cat, threadIds: [mine[1]!], source: "snackbar" });
    await client.call("categories.addThreads", { categoryId: other, threadIds: [mine[0]!] });
    const state = () => ({
      rows: sqlDb(backend.store).all("SELECT thread_id, category_id, added_by, added_at, batch_id FROM thread_categories ORDER BY thread_id, category_id"),
      examples: sqlDb(backend.store).all("SELECT thread_id, category_id, label, weight, source, batch_id FROM cls_examples ORDER BY thread_id, category_id"),
    });
    const before = state();
    const positives = backend.categorizer.model!.positives(cat);

    const { batchId, removed } = await client.call("categories.removeSender", { categoryId: cat, email: "Recibos@Rappi.com" });
    expect(removed).toEqual(mine.slice(0, 2).sort((a, b) => a - b));
    const members = (c: number) => sqlDb(backend.store).all<{ thread_id: number }>("SELECT thread_id FROM thread_categories WHERE category_id = ? ORDER BY thread_id", c).map((r) => r.thread_id);
    expect(members(cat)).toEqual([uber]);
    expect(members(other)).toEqual([mine[0]]);
    expect(sqlDb(backend.store).get("SELECT label, source FROM cls_examples WHERE thread_id = ? AND category_id = ?", mine[1]!, cat)).toEqual({ label: -1, source: "removal" });
    expect(backend.categorizer.model!.positives(cat)).toBe(positives - 2);

    // every row back with its origin and batch, every example as it was, the model too
    expect(await client.call("categorize.undo", { batchId: batchId! })).toEqual({ removed: 0, restored: 2 });
    expect(state()).toEqual(before);
    expect(backend.categorizer.model!.positives(cat)).toBe(positives);

    // nothing left to take out: an empty answer without an undo, not an error
    await client.call("categories.removeSender", { categoryId: other, email: rappi.email });
    expect(await client.call("categories.removeSender", { categoryId: other, email: rappi.email })).toEqual({ batchId: null, removed: [] });
    await expect(client.call("categories.removeSender", { categoryId: 999, email: rappi.email })).rejects.toThrow(/no longer exists/);
  });

  it("plan 77: a removal that fails partway still names its batch, and its undo takes back what was done", async () => {
    const { backend, client } = await setup();
    const acct = createAccount(sqlDb(backend.store), { kind: "imap", email: "me@example.com", displayName: "Me", color: "brown" }).id;
    const cat = createCategory(sqlDb(backend.store), "Facturas", "amber").id;
    const rappi = { name: "Rappi", email: "recibos@rappi.com" };
    const mine = [...ingestMessages(sqlDb(backend.store), Array.from({ length: 4 }, () => incoming(acct, { from: rappi }))).touchedThreads];
    await client.call("categories.addThreads", { categoryId: cat, threadIds: mine });
    const before = sqlDb(backend.store).all("SELECT thread_id, category_id, added_by, added_at, batch_id FROM thread_categories ORDER BY thread_id");
    // the training phase fails after every membership already left
    sqlDb(backend.store).exec("CREATE TRIGGER fail_training BEFORE INSERT ON cls_examples BEGIN SELECT RAISE(ABORT, 'boom'); END");
    const error = await client.call("categories.removeSender", { categoryId: cat, email: rappi.email }).catch((e: unknown) => e as { details?: { batchId?: number } });
    const batchId = (error as { details?: { batchId?: number } }).details?.batchId;
    expect(batchId).toEqual(expect.any(Number));
    expect(sqlDb(backend.store).get<{ c: number }>("SELECT count(*) c FROM thread_categories")!.c).toBe(0);
    sqlDb(backend.store).exec("DROP TRIGGER fail_training");
    // the undo finishes what was started, then takes all of it back
    expect(await client.call("categorize.undo", { batchId: batchId! })).toEqual({ removed: 0, restored: 4 });
    expect(sqlDb(backend.store).all("SELECT thread_id, category_id, added_by, added_at, batch_id FROM thread_categories ORDER BY thread_id")).toEqual(before);
  });

  describe("plan 80: always add to a category", () => {
    async function world() {
      const { backend, client } = await setup();
      const acct = createAccount(sqlDb(backend.store), { kind: "imap", email: "me@example.com", displayName: "Me", color: "brown" }).id;
      const cat = createCategory(sqlDb(backend.store), "Facturas", "amber").id;
      const ingest = (over: Partial<IncomingMessage>[]) => [...ingestMessages(sqlDb(backend.store), over.map((o) => incoming(acct, o))).touchedThreads];
      const members = () => sqlDb(backend.store).all<{ thread_id: number }>("SELECT thread_id FROM thread_categories WHERE category_id = ? ORDER BY thread_id", cat).map((r) => r.thread_id);
      return { backend, client, acct, cat, ingest, members };
    }

    it("offers the same subject from the sender first, then all from them, counted", async () => {
      const { client, cat, ingest } = await world();
      const [a] = ingest([{ subject: "Tu recibo" }, { subject: "Tu recibo" }, { subject: "Otro asunto" }]);
      expect(await client.call("categorize.alwaysOffers", { categoryId: cat, threadId: a! })).toEqual({
        senderName: "Uber Receipts",
        offers: [
          { scope: { kind: "subject", email: "uber.receipts@uber.com", subject: "Tu recibo" }, count: 2, capped: false },
          { scope: { kind: "sender", email: "uber.receipts@uber.com" }, count: 3, capped: false },
        ],
      });
      await expect(client.call("categorize.alwaysOffers", { categoryId: 999, threadId: a! })).rejects.toThrow(/no longer exists/);
    });

    it("files the scope now and saves the filter for future mail; a second time reuses it; undo takes back both", async () => {
      const { client, cat, ingest, members } = await world();
      const [a, b, other] = ingest([{ subject: "Tu recibo" }, { subject: "Tu recibo" }, { subject: "Otro asunto" }]);
      const scope = { kind: "subject", email: "uber.receipts@uber.com", subject: "Tu recibo" } as const;
      const r = await client.call("categorize.apply", { categoryId: cat, scope, always: true, filterName: "Uber Receipts · Tu recibo → Facturas" });
      expect(r).toMatchObject({ added: 2, batchId: expect.any(Number), filter: { id: expect.any(Number), filterUndo: expect.any(Number) }, filterFailed: false });
      expect(members()).toEqual([a, b].sort((x, y) => x! - y!));
      const filters = await client.call("filters.list", {});
      expect(filters).toEqual([
        expect.objectContaining({
          name: "Uber Receipts · Tu recibo → Facturas",
          enabled: true,
          // plan 90: Terno made it
          auto: true,
          rule: { match: "all", conditions: [{ field: "from", op: "equals", value: "uber.receipts@uber.com" }, { field: "subject", op: "equals", value: "Tu recibo" }], actions: [{ type: "addCategory", categoryId: cat }] },
        }),
      ]);
      // the same again: nothing new to file, the filter is reused (nothing to undo there)
      expect(await client.call("categorize.apply", { categoryId: cat, scope, always: true })).toEqual({ added: 0, batchId: null, filter: { id: filters[0]!.id, filterUndo: null, retargeted: null }, filterFailed: false });
      // Undo: the filter first, then the batch
      await client.call("similar.undo", { undoId: null, filterUndo: r.filter!.filterUndo });
      expect(await client.call("filters.list", {})).toEqual([]);
      expect(await client.call("categorize.undo", { batchId: r.batchId! })).toEqual({ removed: 2 });
      expect(members()).toEqual([]);
      // without `always`, a bulk apply makes no filter (the snackbar's chips)
      expect(await client.call("categorize.apply", { categoryId: cat, scope: { kind: "sender", email: "uber.receipts@uber.com" } })).toMatchObject({ added: 3, filter: null });
      expect(await client.call("filters.list", {})).toEqual([]);
      expect(members()).toContain(other);
    });

    it("an edited filter survives the undo; the filter failing keeps the mail filed; words can't be always", async () => {
      const { backend, client, cat, ingest, members } = await world();
      const [a] = ingest([{ subject: "Tu recibo" }]);
      const r = await client.call("categorize.apply", { categoryId: cat, scope: { kind: "sender", email: "uber.receipts@uber.com" }, always: true, filterName: "Uber → Facturas" });
      const [f] = await client.call("filters.list", {});
      await client.call("filters.save", { id: f!.id, name: "Mine now", enabled: true, source: "manual", rule: f!.rule });
      await client.call("similar.undo", { undoId: null, filterUndo: r.filter!.filterUndo });
      expect((await client.call("filters.list", {})).map((x) => x.name)).toEqual(["Mine now"]);
      await client.call("categorize.undo", { batchId: r.batchId! });

      sqlDb(backend.store).exec("CREATE TRIGGER no_filters BEFORE INSERT ON filters BEGIN SELECT RAISE(ABORT, 'boom'); END");
      const failed = await client.call("categorize.apply", { categoryId: cat, scope: { kind: "subject", email: "uber.receipts@uber.com", subject: "Tu recibo" }, always: true });
      expect(failed).toMatchObject({ added: 1, filter: null, filterFailed: true });
      expect(members()).toEqual([a]);
      sqlDb(backend.store).exec("DROP TRIGGER no_filters");

      await expect(client.call("categorize.apply", { categoryId: cat, scope: { kind: "query", query: "recibo" }, always: true })).rejects.toThrow();
    });

    it("plan 90: the same mail filed elsewhere retargets Terno's filter (claims kept), never the user's; undo puts it back", async () => {
      const { backend, client, cat, ingest } = await world();
      ingest([{ subject: "Tu recibo" }]);
      const other = (await client.call("categories.create", { name: "Viajes", color: "cyan" })).id;
      const scope = { kind: "sender", email: "uber.receipts@uber.com" } as const;
      await client.call("categorize.apply", { categoryId: cat, scope, always: true, filterName: "Uber → Facturas" });
      const [first] = await client.call("filters.list", {});
      sqlDb(backend.store).run("INSERT INTO filter_applications (filter_id, message_id, applied_at) SELECT ?, id, 0 FROM messages", first!.id);
      const moved = await client.call("categorize.apply", { categoryId: other, scope, always: true, filterName: "Uber → Viajes" });
      expect(moved.filter).toMatchObject({ id: first!.id, retargeted: { from: cat } });
      expect(await client.call("filters.list", {})).toEqual([expect.objectContaining({ id: first!.id, name: "Uber → Viajes", auto: true, rule: expect.objectContaining({ actions: [{ type: "addCategory", categoryId: other }] }) })]);
      // old mail isn't re-filed into the new target: what the filter was applied to stays claimed
      expect(sqlDb(backend.store).get<{ c: number }>("SELECT count(*) c FROM filter_applications WHERE filter_id = ?", first!.id)!.c).toBeGreaterThan(0);
      await client.call("similar.undo", { undoId: null, filterUndo: moved.filter!.filterUndo });
      expect(await client.call("filters.list", {})).toEqual([expect.objectContaining({ id: first!.id, name: "Uber → Facturas", rule: expect.objectContaining({ actions: [{ type: "addCategory", categoryId: cat }] }) })]);

      // a user's own filter for the same mail elsewhere is never changed: a new automatic one is made
      await client.call("filters.save", { id: first!.id, name: "Mine", enabled: true, source: "manual", rule: first!.rule, auto: false });
      const mine = await client.call("categorize.apply", { categoryId: other, scope, always: true, filterName: "Uber → Viajes" });
      expect(mine.filter).toMatchObject({ retargeted: null });
      expect((await client.call("filters.list", {})).map((f) => [f.name, f.auto])).toEqual([["Mine", false], ["Uber → Viajes", true]]);
    });

    it("plan 90: a disabled user filter stays off; a sender's filter here turns off their subject filter elsewhere", async () => {
      const { client, cat, ingest } = await world();
      ingest([{ subject: "Tu recibo 12" }]);
      const other = (await client.call("categories.create", { name: "Viajes", color: "cyan" })).id;
      const subject = { kind: "subject", email: "uber.receipts@uber.com", subject: "Tu recibo 12" } as const;
      // the user's own identical filter, turned off: a new automatic one is made, theirs untouched
      const rule = { match: "all" as const, conditions: [{ field: "from" as const, op: "equals" as const, value: "uber.receipts@uber.com" }, { field: "subject" as const, op: "matches" as const, value: "^tu recibo [0-9]+$" }], actions: [{ type: "addCategory" as const, categoryId: other }] };
      const off = await client.call("filters.save", { name: "Off", enabled: false, source: "manual", rule });
      const r = await client.call("categorize.apply", { categoryId: other, scope: subject, always: true, filterName: "Uber · Tu recibo # → Viajes" });
      expect(r.filter!.id).not.toBe(off.id);
      expect((await client.call("filters.list", {})).find((f) => f.id === off.id)).toMatchObject({ enabled: false, auto: false });
      // all of Uber into Facturas: their automatic subject filter into Viajes would split it, so it goes off (undo turns it back on)
      const sender = await client.call("categorize.apply", { categoryId: cat, scope: { kind: "sender", email: "uber.receipts@uber.com" }, always: true, filterName: "Uber → Facturas" });
      expect((await client.call("filters.list", {})).find((f) => f.id === r.filter!.id)).toMatchObject({ enabled: false });
      await client.call("similar.undo", { undoId: null, filterUndo: sender.filter!.filterUndo });
      expect((await client.call("filters.list", {})).find((f) => f.id === r.filter!.id)).toMatchObject({ enabled: true });
    });

    it("plan 90: setEnabled turns filters off at once, autoFor finds Terno's filter for filed mail, an edit meanwhile wins", async () => {
      const { client, cat, ingest } = await world();
      const [a, other] = ingest([{ subject: "Tu recibo" }, { from: { name: "Ana", email: "ana@acme.studio" } }]);
      await client.call("categorize.apply", { categoryId: cat, scope: { kind: "sender", email: "uber.receipts@uber.com" }, always: true, filterName: "Uber → Facturas" });
      const [f] = await client.call("filters.list", {});
      expect(await client.call("filters.autoFor", { categoryId: cat, threadIds: [a!] })).toEqual({ filters: [{ id: f!.id, name: "Uber → Facturas" }] });
      expect(await client.call("filters.autoFor", { categoryId: cat, threadIds: [other!] })).toEqual({ filters: [] });
      const off = await client.call("filters.setEnabled", { ids: [f!.id], enabled: false });
      expect(off).toEqual({ changed: 1, filterUndo: expect.any(Number) });
      expect(await client.call("filters.autoFor", { categoryId: cat, threadIds: [a!] })).toEqual({ filters: [] });
      // the user renamed it meanwhile: the undo leaves their edit
      await client.call("filters.save", { id: f!.id, name: "Renamed", enabled: false, source: "manual", rule: f!.rule });
      await client.call("similar.undo", { undoId: null, filterUndo: off.filterUndo });
      expect((await client.call("filters.list", {}))[0]).toMatchObject({ name: "Renamed", enabled: false, auto: true });
    });

    it("plan 91: a move of the group is exclusive (other categories left), never touches what's already here, and undoes exactly; offers count what it would change", async () => {
      const { backend, client, cat, ingest } = await world();
      const db = sqlDb(backend.store);
      const lecturas = (await client.call("categories.create", { name: "Lecturas", color: "cyan" })).id;
      const [target, inOther, inBoth, onlyHere, otherSubject] = ingest([
        { subject: "Tu pedido 1 en camino" },
        { subject: "Tu pedido 22 en camino" },
        { subject: "Tu pedido 333 en camino" },
        { subject: "Tu pedido 4 en camino" },
        { subject: "Tu factura" },
      ]);
      const put = async (thread: number, ...cats: number[]) => {
        for (const categoryId of cats) await client.call("categories.addThreads", { categoryId, threadIds: [thread], source: "picker" });
      };
      await put(inOther!, lecturas);
      await put(inBoth!, cat, lecturas);
      await put(onlyHere!, cat);
      await client.call("categories.moveThreads", { to: cat, threadIds: [target!], source: "dnd" });
      const memberships = () => db.all<{ thread_id: number; category_id: number }>("SELECT thread_id, category_id FROM thread_categories ORDER BY thread_id, category_id").map((r) => `${r.thread_id}:${r.category_id}`);
      const before = memberships();

      const offers = await client.call("offers.forAction", { threadIds: [target!], action: { category: cat } });
      expect(offers.automated).toBe(true);
      // already in Facturas (with Lecturas, or alone): not part of it
      expect(offers.offers.find((o) => o.scope.kind === "subject")).toMatchObject({ count: 1, capped: false });
      expect(offers.offers.find((o) => o.scope.kind === "sender")).toMatchObject({ count: 2 });
      // facts not computed yet (before the backfill): maybe a person, so no default
      db.run("UPDATE threads SET person = NULL WHERE id = ?", target!);
      expect((await client.call("offers.forAction", { threadIds: [target!], action: { category: cat } })).automated).toBe(false);
      db.run("UPDATE threads SET person = 0 WHERE id = ?", target!);

      const scope = { kind: "subject", email: "uber.receipts@uber.com", subject: "Tu pedido 1 en camino" } as const;
      const r = await client.call("categorize.apply", { categoryId: cat, scope, always: true, move: true, filterName: "Uber · Tu pedido # en camino → Facturas" });
      expect(r).toMatchObject({ added: 1, batchId: expect.any(Number), filter: { filterUndo: expect.any(Number) } });
      const cats = (t: number) => db.all<{ category_id: number }>("SELECT category_id FROM thread_categories WHERE thread_id = ? ORDER BY category_id", t).map((x) => x.category_id);
      expect(cats(inOther!)).toEqual([cat]);
      // deliberately in both: stays in both
      expect(cats(inBoth!)).toEqual([cat, lecturas].sort((a, b) => a - b));
      expect(cats(otherSubject!)).toEqual([]);
      // "No, only move this email": the filter, then the group's move, back exactly
      await client.call("similar.undo", { undoId: null, filterUndo: r.filter!.filterUndo });
      await client.call("categorize.undo", { batchId: r.batchId! });
      expect(memberships()).toEqual(before);
      expect(await client.call("filters.list", {})).toEqual([]);
    });

    it("plan 81: a domain and a list scope file now and save their filter too; undo takes back both", async () => {
      const { client, cat, ingest, members } = await world();
      const [a, b] = ingest([
        { from: { name: "Ana", email: "ana@acme.studio" } },
        { from: { name: "Javier", email: "javier@acme.studio" } },
        { from: { name: "Xataka", email: "boletin@xataka.com" }, listId: "boletin.xataka.com" },
      ]);
      const domain = await client.call("categorize.apply", { categoryId: cat, scope: { kind: "domain", domain: "acme.studio" }, always: true, filterName: "@acme.studio → Facturas" });
      expect(domain).toMatchObject({ added: 2, batchId: expect.any(Number), filter: { filterUndo: expect.any(Number) }, filterFailed: false });
      expect(members()).toEqual([a, b].sort((x, y) => x! - y!));
      const list = await client.call("categorize.apply", { categoryId: cat, scope: { kind: "list", listId: "boletin.xataka.com" }, always: true, filterName: "boletin.xataka.com → Facturas" });
      expect(list).toMatchObject({ added: 1, filter: { filterUndo: expect.any(Number) } });
      expect((await client.call("filters.list", {})).map((f) => [f.name, f.rule])).toEqual([
        ["@acme.studio → Facturas", { match: "all", conditions: [{ field: "fromDomain", op: "equals", value: "acme.studio" }], actions: [{ type: "addCategory", categoryId: cat }] }],
        ["boletin.xataka.com → Facturas", { match: "all", conditions: [{ field: "listId", op: "equals", value: "boletin.xataka.com" }], actions: [{ type: "addCategory", categoryId: cat }] }],
      ]);
      for (const r of [domain, list]) {
        await client.call("similar.undo", { undoId: null, filterUndo: r.filter!.filterUndo });
        await client.call("categorize.undo", { batchId: r.batchId! });
      }
      expect(members()).toEqual([]);
      expect(await client.call("filters.list", {})).toEqual([]);
    });

    it("a filing that fails partway names its batch, and its undo takes back what was filed", async () => {
      const { backend, client, cat, ingest, members } = await world();
      const threads = ingest(Array.from({ length: 130 }, (_, i) => ({ subject: "Tu recibo", date: NOW - DAY - i * 60_000 })));
      // the oldest (filed last, in the second slice) can't be filed
      sqlDb(backend.store).exec(`CREATE TRIGGER fail_last BEFORE INSERT ON thread_categories WHEN NEW.thread_id = ${threads.at(-1)} BEGIN SELECT RAISE(ABORT, 'boom'); END`);
      const error = await client.call("categorize.apply", { categoryId: cat, scope: { kind: "subject", email: "uber.receipts@uber.com", subject: "Tu recibo" }, always: true }).catch((e: unknown) => e as { details?: { batchId?: number } });
      const { batchId, filterUndo } = (error as { details: { batchId: number; filterUndo: number } }).details;
      expect(batchId).toEqual(expect.any(Number));
      expect(members().length).toBeGreaterThan(0);
      // the filter was made first (mail arriving while the set is filed is caught): it is part of the undo
      expect(filterUndo).toEqual(expect.any(Number));
      expect(await client.call("filters.list", {})).toHaveLength(1);
      sqlDb(backend.store).exec("DROP TRIGGER fail_last");
      await client.call("similar.undo", { undoId: null, filterUndo });
      await client.call("categorize.undo", { batchId });
      expect(members()).toEqual([]);
      expect(await client.call("filters.list", {})).toEqual([]);
    });

    it("plan 81: \"@Domain \" files and filters the same bare domain, and mail that arrives later is caught", async () => {
      const { backend, client, acct, cat, ingest, members } = await world();
      const [a] = ingest([{ from: { name: "Ana", email: "ana@acme.studio" } }]);
      const r = await client.call("categorize.apply", { categoryId: cat, scope: { kind: "domain", domain: " @Acme.studio " }, always: true });
      expect(r.added).toBe(1);
      expect(members()).toEqual([a]);
      expect((await client.call("filters.list", {}))[0]!.rule.conditions).toEqual([{ field: "fromDomain", op: "equals", value: "Acme.studio" }]);
      // new mail from someone else at the domain comes in through the filters
      await backend.ingestSliced([incoming(acct, { from: { name: "Luz", email: "luz@acme.studio" }, subject: "Nueva", rfcMessageId: "<later@acme.studio>", date: NOW })]);
      expect(members()).toHaveLength(2);
    });

    it("plan 81: a failure before anything is filed still names the filter, so Undo can take it back", async () => {
      const { backend, client, cat, ingest } = await world();
      ingest([{ subject: "Tu recibo" }]);
      sqlDb(backend.store).exec("CREATE TRIGGER no_batch BEFORE INSERT ON cat_batches BEGIN SELECT RAISE(ABORT, 'boom'); END");
      const error = await client.call("categorize.apply", { categoryId: cat, scope: { kind: "sender", email: "uber.receipts@uber.com" }, always: true }).catch((e: unknown) => e);
      const details = (error as { details: { batchId: number | null; filterUndo: number | null } }).details;
      expect(details).toEqual({ batchId: null, filterUndo: expect.any(Number) });
      sqlDb(backend.store).exec("DROP TRIGGER no_batch");
      await client.call("similar.undo", { undoId: null, filterUndo: details.filterUndo });
      expect(await client.call("filters.list", {})).toEqual([]);
    });
  });

  it("a thread merge reconciles the model after commit (the losing example is untrained)", async () => {
    const { backend, client } = await setup();
    const acct = createAccount(sqlDb(backend.store), { kind: "imap", email: "me@example.com", displayName: "Me", color: "brown" }).id;
    const cat = createCategory(sqlDb(backend.store), "Clientes", "emerald").id;
    const a = incoming(acct, { rfcMessageId: "ra@x" });
    const c = incoming(acct, { rfcMessageId: "rc@x", references: ["rb@x"] });
    ingestMessages(sqlDb(backend.store), [a, c], NOW);
    const t = (m: IncomingMessage) => sqlDb(backend.store).get<{ thread_id: number }>("SELECT thread_id FROM messages WHERE provider_msg_id = ?", m.providerMsgId)!.thread_id;
    const [ta, tc] = [t(a), t(c)];
    await backend.categorizer.rebuildNow();
    await client.call("categories.addThreads", { categoryId: cat, threadIds: [tc] });
    await client.call("categories.addThreads", { categoryId: cat, threadIds: [ta] });
    await client.call("categories.removeThreads", { categoryId: cat, threadIds: [ta] });
    expect(backend.categorizer.model!.positives(cat)).toBe(1);
    await backend.ingestSliced([incoming(acct, { rfcMessageId: "rb@x", references: ["ra@x"] })]);
    expect(backend.categorizer.model!.positives(cat)).toBe(0);
    expect(sqlDb(backend.store).get("SELECT 1 FROM thread_categories")).toBeUndefined();
  });

  it("a seeded mailbox starts warm: the rebuild trains every user-filed thread", async () => {
    const { backend } = await setup({ seed: true });
    expect(backend.categorizer.ready).toBe(false);
    await backend.start();
    await backend.categorizer.rebuild();
    const model = backend.categorizer.model!;
    for (const { id } of sqlDb(backend.store).all<{ id: number }>("SELECT id FROM categories")) {
      const filed = sqlDb(backend.store).get<{ c: number }>("SELECT count(*) AS c FROM cls_examples WHERE category_id = ? AND label = 1 AND weight > 0", id)!.c;
      expect(filed).toBeGreaterThan(0);
      expect(model.positives(id)).toBe(filed);
    }
    expect(model.backgroundSize).toBeGreaterThan(50);
  });

  it("persists a snapshot on stop and adopts it on the next start; a stale one is rebuilt", async () => {
    const { backend, dir, stop } = await setup({ seed: true });
    await backend.categorizer.rebuildNow();
    const probe = sqlDb(backend.store).all<{ features: Uint8Array }>("SELECT features FROM cls_examples LIMIT 5");
    const { featuresFromBlob } = await import("@terno/core");
    const scores = probe.map((p) => backend.categorizer.model!.score(featuresFromBlob(p.features)));
    await stop();

    const again = open(dir);
    await again.backend.ready;
    expect(again.backend.categorizer.ready).toBe(true);
    expect(probe.map((p) => again.backend.categorizer.model!.score(featuresFromBlob(p.features)))).toEqual(scores);
    // an example written behind the model's back (a crash before the snapshot) makes it stale
    sqlDb(again.backend.store).run("UPDATE cls_examples SET weight = 0.5 WHERE thread_id = (SELECT min(thread_id) FROM cls_examples)");
    await again.backend.stop();
    const third = open(dir);
    await third.backend.ready;
    expect(third.backend.categorizer.ready).toBe(false);
    await third.backend.stop();
  });

  it("a paged rebuild counts each write once, whether the scan had read that row or not", async () => {
    const { backend, client } = await setup({ seed: true });
    const cat = (await client.call("categories.create", { name: "Muchos", color: "rose" })).id;
    const ids = sqlDb(backend.store).all<{ id: number }>("SELECT id FROM threads ORDER BY id").map((r) => r.id);
    addToCategory(sqlDb(backend.store), { categoryId: cat, threadIds: ids.slice(0, 500), addedBy: "user", now: NOW });
    await backend.categorizer.rebuildNow();
    const rebuilding = backend.categorizer.rebuild();
    // one row the first slice has read (lowest key) and one it can't have reached (highest key), plus a new one
    await client.call("categories.removeThreads", { categoryId: cat, threadIds: [ids[0]!, ids[499]!] });
    await client.call("categories.addThreads", { categoryId: cat, threadIds: [ids[550]!] });
    await rebuilding;
    const live = backend.categorizer.model!;
    const probe = sqlDb(backend.store).all<{ features: Uint8Array }>("SELECT features FROM cls_examples LIMIT 3");
    const { featuresFromBlob } = await import("@terno/core");
    const fresh = await backend.categorizer.rebuildNow();
    for (const c of fresh.categoryIds) expect(live.positives(c), `category ${c}`).toBe(fresh.positives(c));
    for (const p of probe) {
      const a = live.score(featuresFromBlob(p.features));
      const b = fresh.score(featuresFromBlob(p.features));
      a.forEach((x, i) => expect(x.p).toBeCloseTo(b[i]!.p, 9));
    }
  });

  it("writes committed during a sliced rebuild are replayed onto the new model", async () => {
    const { backend, client } = await setup({ seed: true });
    const cat = sqlDb(backend.store).get<{ id: number }>("SELECT id FROM categories WHERE name = 'Viajes'")!.id;
    await backend.categorizer.rebuildNow();
    const target = sqlDb(backend.store).get<{ id: number }>(
      "SELECT id FROM threads t WHERE NOT EXISTS (SELECT 1 FROM thread_categories tc WHERE tc.thread_id = t.id) AND EXISTS (SELECT 1 FROM messages m WHERE m.thread_id = t.id AND m.is_sent = 0) LIMIT 1",
    )!.id;
    const before = backend.categorizer.model!.positives(cat);
    const rebuilding = backend.categorizer.rebuild();
    await client.call("categories.addThreads", { categoryId: cat, threadIds: [target] });
    await rebuilding;
    expect(backend.categorizer.model!.positives(cat)).toBe(before + 1);
    expect(backend.categorizer.model!.hasBackground(target)).toBe(false);
  });
});

describe("categorizer: auto-apply at ingestion", () => {
  /** The AI's label for the one category these mailboxes have (plan 134: stable labels, the name beside them). */
  const FACTURAS = "c1";
  const SENDERS = [
    { name: "Uber Receipts", email: "uber.receipts@uber.com" },
    { name: "Rappi", email: "recibos@rappi.com" },
    { name: "Stripe", email: "receipts@stripe.com" },
    { name: "Vercel", email: "billing@vercel.com" },
    { name: "BBVA", email: "alertas@bbva.mx" },
    { name: "CFE Recibos", email: "recibos@cfe.mx" },
  ];
  const receipt = (from: { name: string; email: string }, i: number): Partial<IncomingMessage> => ({
    from,
    subject: `Tu recibo de ${from.name} · $${100 + i}.00 MXN`,
    bodyText: `Gracias por tu pago. Total: $${100 + i}.00 MXN. Factura ${1000 + i} disponible.`,
  });

  /** A mailbox where the user filed 6 receipt senders into Facturas (examples 120 days old) next to uncategorized personal mail and promotions. */
  function seedTrained(examplesAt = NOW - 120 * DAY) {
    const seedDir = mkdtempSync(join(tmpdir(), "terno-cat-seed-"));
    seedDirs.push(seedDir);
    const path = join(seedDir, "terno.db");
    const db = openDatabase(path);
    const acct = createAccount(db, { kind: "imap", email: "me@example.com", displayName: "Me", color: "brown" }).id;
    const cat = createCategory(db, "Facturas", "amber").id;
    const old: IncomingMessage[] = [];
    SENDERS.forEach((s, k) => {
      for (let i = 0; i < 6; i++) old.push(incoming(acct, { ...receipt(s, k * 10 + i), date: NOW - (40 + k * 6 + i) * DAY, inInbox: false }));
    });
    for (let i = 0; i < 300; i++) {
      const topic = ["¿Comida el sábado?", "Fotos del viaje", "Plan para el puente", "Te mando el documento", "Cumpleaños de mamá"][i % 5]!;
      old.push(incoming(acct, { from: { name: `Amigo ${i % 30}`, email: `amigo${i % 30}@gmail.com` }, subject: topic, bodyText: `Hola, ${topic.toLowerCase()} Un abrazo`, date: NOW - (20 + (i % 200)) * DAY, inInbox: false }));
    }
    // promotions nobody files: bulk mail is not a Facturas signal by itself
    for (let i = 0; i < 100; i++) {
      old.push(incoming(acct, { from: { name: `Tienda ${i % 10}`, email: `info@tienda${i % 10}.com` }, listId: `ofertas.tienda${i % 10}.com`, subject: "Ofertas de la semana en tu cuenta", bodyText: "Descuentos en toda la tienda. Darse de baja", date: NOW - (20 + (i % 150)) * DAY, inInbox: false }));
    }
    const r = ingestMessages(db, old, NOW);
    const filed = db
      .all<{ thread_id: number }>(
        "SELECT DISTINCT thread_id FROM messages WHERE id IN (SELECT value FROM json_each(?)) AND from_email IN (SELECT value FROM json_each(?))",
        JSON.stringify(r.inserted),
        JSON.stringify(SENDERS.map((x) => x.email)),
      )
      .map((x) => x.thread_id);
    addToCategory(db, { categoryId: cat, threadIds: filed, addedBy: "user", now: examplesAt });
    db.close();
    return { path, acct, cat };
  }
  // seeding is most of what these tests would spend: done once in this file, copied per test
  let usual: ReturnType<typeof seedTrained> | undefined;

  async function trained(options: { examplesAt?: number; from?: ReturnType<typeof seedTrained> } & Pick<BackendOptions, "aiFactory" | "log"> = {}) {
    const seed = options.from ?? (options.examplesAt === undefined ? (usual ??= seedTrained()) : seedTrained(options.examplesAt));
    const { backend, client, dir } = await setup({ ...options, from: seed.path });
    const { acct, cat } = seed;
    await backend.categorizer.rebuildNow();
    const arrive = async (over: Partial<IncomingMessage>) => {
      const m = incoming(acct, { date: NOW - 3_600_000, ...over });
      // as a live sync brings it: the AI only looks at new mail (plan 134)
      await backend.ingestSliced([m], true, undefined, undefined, undefined, undefined, undefined, true);
      return { thread: sqlDb(backend.store).get<{ thread_id: number }>("SELECT thread_id FROM messages WHERE provider_msg_id = ?", m.providerMsgId)!.thread_id, message: m };
    };
    const decision = (thread: number) => sqlDb(backend.store).get<{ kind: string; outcome: string | null; explain_json: string }>("SELECT kind, outcome, explain_json FROM cls_decisions WHERE thread_id = ? AND category_id = ?", thread, cat);
    const inCategory = (thread: number) => sqlDb(backend.store).get<{ added_by: string }>("SELECT added_by FROM thread_categories WHERE thread_id = ? AND category_id = ?", thread, cat)?.added_by ?? null;
    return { backend, client, dir, acct, cat, arrive, decision, inCategory };
  }

  it("files new inbox mail from a filed sender, explains why, and never trains on it", async () => {
    const { backend, cat, arrive, decision, inCategory } = await trained();
    const positives = backend.categorizer.model!.positives(cat);
    const { thread } = await arrive(receipt(SENDERS[0]!, 99));
    expect(inCategory(thread)).toBe("auto");
    const d = decision(thread)!;
    expect(d.kind).toBe("auto");
    expect(JSON.parse(d.explain_json)[0]).toEqual({ k: "reason.sameSender", p: { count: expect.any(Number), category: "Facturas" } });
    // auto adds never train the model (no feedback loop)
    expect(backend.categorizer.model!.positives(cat)).toBe(positives);
    expect(sqlDb(backend.store).get("SELECT 1 FROM cls_examples WHERE thread_id = ?", thread)).toBeUndefined();
  });

  describe("plan 546: the model is saved only when it, or the training set it is saved with, changed", () => {
    /** `trained`, its model saved, and what every later save writes. */
    async function saved() {
      const t = await trained();
      const { categorizer, store } = t.backend;
      // opening adopts a saved model: over before there is one, or it could put this one back later
      await t.backend.ready;
      await categorizer.idle();
      const writes = { saves: 0, bytes: 0 };
      const save = store.categorize.saveSnapshot.bind(store.categorize);
      vi.spyOn(store.categorize, "saveSnapshot").mockImplementation((s) => (writes.saves++, (writes.bytes += s.blob.byteLength), save(s)));
      const file = async (i: number) => expect(t.inCategory((await t.arrive(receipt(SENDERS[i % SENDERS.length]!, 200 + i))).thread)).toBe("auto");
      const uncategorized = sqlDb(store).get<{ id: number }>("SELECT thread_id AS id FROM messages WHERE from_email = 'amigo0@gmail.com' LIMIT 1")!.id;
      expect(categorizer.model!.hasBackground(uncategorized)).toBe(true);
      return { ...t, categorizer, store, writes, file, uncategorized };
    }

    it("20 new messages filed automatically, idle after each: nothing is written, and the saved model is still the one in RAM", async () => {
      const { categorizer, store, writes, file } = await saved();
      for (let i = 0; i < 20; i++) {
        await file(i);
        await categorizer.idle();
      }
      expect(writes).toEqual({ saves: 0, bytes: 0 });
      const { snapshot, fingerprint } = await store.categorize.loadSnapshot();
      expect(snapshot!.fingerprint).toBe(fingerprint);
      // the next start scores as this model does (a snapshot also carries cached scores, which a load ignores)
      const probes = [...(await store.categorize.examples()).map((e) => e.features), ...[...(await store.categorize.threadFeatures(await store.categorize.backgroundCandidates(NOW))).values()].map((f) => f.encoded)];
      const ram = categorizer.model!;
      const scores = probes.map((f) => ram.score(f));
      expect(await categorizer.load()).toBe(true);
      expect(categorizer.model).not.toBe(ram);
      expect(categorizer.model!.backgroundSize).toBe(ram.backgroundSize);
      expect(probes.map((f) => categorizer.model!.score(f))).toEqual(scores);
    });

    it("a thread leaving the background, or joining it, is saved once", async () => {
      const { categorizer, store, writes, cat, uncategorized } = await saved();
      const features = (await store.categorize.threadFeatures([uncategorized])).get(uncategorized)!.encoded;
      const { deltas } = await store.categories.add({ categoryId: cat, threadIds: [uncategorized], addedBy: "filter", now: NOW });
      expect(deltas).toEqual([{ op: "unbackground", threadId: uncategorized }]);
      categorizer.apply(deltas);
      await categorizer.idle();
      expect(writes.saves).toBe(1);
      categorizer.apply(deltas); // gone already
      await categorizer.idle();
      expect(writes.saves).toBe(1);
      for (let i = 0; i < 2; i++) {
        categorizer.apply([{ op: "background", threadId: uncategorized, features }]);
        await categorizer.idle();
        expect(writes.saves).toBe(2);
      }
      expect(await categorizer.load()).toBe(true);
    });

    it("training is always saved, even an example of older features the model skips", async () => {
      const { categorizer, writes, client, cat, uncategorized } = await saved();
      await client.call("categories.addThreads", { categoryId: cat, threadIds: [uncategorized] });
      await categorizer.idle();
      expect(writes.saves).toBe(1);
      const features = Uint32Array.of(0, 0, 0, 0, 0, 0, 0, 0);
      const example = { categoryId: cat, label: 1 as const, weight: 1, at: NOW, content: true, features };
      for (const [i, op] of (["train", "untrain"] as const).entries()) {
        const positives = categorizer.model!.positives(cat);
        categorizer.apply([{ op, example, key: [uncategorized, cat] }]);
        expect(categorizer.model!.positives(cat)).toBe(positives);
        await categorizer.idle();
        expect(writes.saves).toBe(2 + i);
      }
    });

    it("mail filed automatically still renews a saved model the next start would refuse: a filed thread was deleted, or the saved one dropped", async () => {
      const { categorizer, store, writes, file, client, cat } = await saved();
      // its example goes with it, by the database's own cascade: no delta says so
      sqlDb(store).run("DELETE FROM threads WHERE id = (SELECT min(thread_id) FROM cls_examples WHERE category_id = ?)", cat);
      await file(0);
      await categorizer.idle();
      expect(writes.saves).toBe(1);
      expect(await categorizer.load()).toBe(true);
      // categorizing turned on again: a full re-check, which drops the saved model
      await client.call("settings.update", { autoCategorize: "off" });
      await client.call("settings.update", { autoCategorize: "auto" });
      await categorizer.recheck([]);
      expect((await store.categorize.loadSnapshot()).snapshot).toBeNull();
      await file(1);
      await categorizer.idle();
      expect(writes.saves).toBe(2);
      expect(await categorizer.load()).toBe(true);
      // the question itself failed: saved, as if it no longer held
      vi.spyOn(store.categorize, "loadSnapshot").mockRejectedValueOnce(new Error("disk busy"));
      await file(2);
      await categorizer.idle();
      expect(writes.saves).toBe(3);
    });
  });

  it("only evaluates new inbound inbox mail: not archived, spam, drafts, old backfill or replies", async () => {
    const { backend, arrive, decision, inCategory } = await trained();
    const archived = await arrive({ ...receipt(SENDERS[1]!, 1), inInbox: false });
    const spam = await arrive({ ...receipt(SENDERS[1]!, 2), inInbox: false, isSpam: true });
    const backfill = await arrive({ ...receipt(SENDERS[1]!, 3), date: NOW - 20 * DAY });
    for (const t of [archived.thread, spam.thread]) {
      expect(decision(t)).toBeUndefined();
      expect(inCategory(t)).toBeNull();
    }
    // older than the auto window (backfill): nothing during the import, a suggestion once it settles
    expect(decision(backfill.thread)).toBeUndefined();
    await backend.categorizer.rebuild();
    expect(decision(backfill.thread)?.kind).toBe("suggest");
    expect(inCategory(backfill.thread)).toBeNull();
    // a reply on an old, unfiled conversation is not new mail
    const friend = await arrive({ from: { name: "Amigo 1", email: "amigo1@gmail.com" }, subject: "Hola", bodyText: "¿Cómo vas?", inInbox: false });
    const reply = await arrive({ ...receipt(SENDERS[1]!, 4), inReplyTo: friend.message.rfcMessageId });
    expect(reply.thread).toBe(friend.thread);
    expect(decision(friend.thread)).toBeUndefined();
  });

  it("respects the global switch", async () => {
    const { client, arrive, decision, inCategory } = await trained();
    await client.call("settings.update", { autoCategorize: "suggest" });
    const s = await arrive(receipt(SENDERS[2]!, 1));
    expect(decision(s.thread)?.kind).toBe("suggest");
    expect(inCategory(s.thread)).toBeNull();
    await client.call("settings.update", { autoCategorize: "off" });
    const o = await arrive(receipt(SENDERS[2]!, 2));
    expect(decision(o.thread)).toBeUndefined();
  });

  it("never re-adds a thread the user removed, even when its body or a reply arrives", async () => {
    const { backend, client, cat, arrive, decision, inCategory } = await trained();
    const { thread, message } = await arrive({ ...receipt(SENDERS[3]!, 1), bodyState: "partial" });
    expect(inCategory(thread)).toBe("auto");
    await client.call("categories.removeThreads", { categoryId: cat, threadIds: [thread] });
    expect(decision(thread)!.outcome).toBe("reverted");
    // the same message again, now complete: reclassified at most... but never back in
    await backend.ingestSliced([{ ...message, bodyState: "full" }]);
    await arrive({ ...receipt(SENDERS[3]!, 2), inReplyTo: message.rfcMessageId });
    expect(inCategory(thread)).toBeNull();
    expect(sqlDb(backend.store).get("SELECT label FROM cls_examples WHERE thread_id = ?", thread)).toEqual({ label: -1 });
  });

  it("backs off a sender after the user removes two of its threads", async () => {
    const { client, cat, arrive, decision, inCategory } = await trained();
    const a = await arrive(receipt(SENDERS[4]!, 1));
    const b = await arrive(receipt(SENDERS[4]!, 2));
    expect([inCategory(a.thread), inCategory(b.thread)]).toEqual(["auto", "auto"]);
    await client.call("categories.removeThreads", { categoryId: cat, threadIds: [a.thread, b.thread] });
    const c = await arrive(receipt(SENDERS[4]!, 3));
    expect(inCategory(c.thread)).toBeNull();
    expect(decision(c.thread)).toBeUndefined();
    // other senders are unaffected
    expect(inCategory((await arrive(receipt(SENDERS[0]!, 3))).thread)).toBe("auto");
  });

  it("pauses auto for a category whose matured outcomes fail the safety valve", async () => {
    const { backend, cat, arrive, decision, inCategory } = await trained();
    const threads = sqlDb(backend.store).all<{ thread_id: number }>("SELECT thread_id FROM cls_examples LIMIT 12").map((r) => r.thread_id);
    threads.forEach((t, i) =>
      sqlDb(backend.store).run("INSERT INTO cls_decisions (thread_id, category_id, kind, p, explain_json, at, outcome) VALUES (?, ?, 'auto', 0.99, '[]', ?, ?)", t, cat, NOW - 40 * DAY, i < 4 ? "reverted" : "kept"),
    );
    const { thread } = await arrive(receipt(SENDERS[0]!, 7));
    expect(inCategory(thread)).toBeNull();
    expect(decision(thread)?.kind).toBe("suggest");
  });

  it("vetoes look-alikes: a trained display name from another domain is neither filed nor suggested", async () => {
    const { arrive, decision, inCategory } = await trained();
    const { thread } = await arrive({ from: { name: "BBVA", email: "alertas@bbva-mx-seguridad.com" }, subject: "Cargo por $8,450.00 en tu tarjeta", bodyText: "Se realizó un movimiento por $8,450.00 MXN. Factura 1. Verifica tu cuenta." });
    expect(inCategory(thread)).toBeNull();
    expect(decision(thread)).toBeUndefined();
  });

  it("filters run first: mail they categorize is left alone", async () => {
    const { backend, client, cat, arrive, decision, inCategory } = await trained();
    await client.call("filters.save", {
      name: "Uber",
      enabled: true,
      source: "manual",
      rule: { match: "all", conditions: [{ field: "from", op: "equals", value: "uber.receipts@uber.com" }], actions: [{ type: "addCategory", categoryId: cat }] },
    });
    const { thread } = await arrive(receipt(SENDERS[0]!, 8));
    expect(inCategory(thread)).toBe("filter");
    expect(decision(thread)).toBeUndefined();
    expect(sqlDb(backend.store).get("SELECT 1 FROM cls_examples WHERE thread_id = ?", thread)).toBeUndefined();
  });

  it("reclassifies once when the body arrives; an unknown sender gets in on content alone", async () => {
    const { backend, arrive, decision, inCategory } = await trained({ examplesAt: NOW - 30 * DAY });
    const { thread, message } = await arrive({ from: { name: "Netflix", email: "info@account.netflix.com" }, subject: "Aviso de tu cuenta", bodyText: null, bodyState: "none" });
    expect(decision(thread)).toBeUndefined();
    await backend.ingestSliced([{ ...message, bodyState: "full", bodyText: "Tu recibo de Netflix. Gracias por tu pago. Total: $199.00 MXN. Factura 77 disponible." }]);
    expect(inCategory(thread)).toBe("auto");
    expect(JSON.parse(decision(thread)!.explain_json)[0]).toEqual({ k: "reason.newSender" });
  });

  /**
   * A sender the user filed only sometimes: unfiled history is added until a
   * neutral new message from it lands in the uncertain band (0.5 ≤ p < 0.8).
   */
  async function uncertainMail(backend: Backend, acct: number, cat: number, name = "Facturas Servicio"): Promise<Partial<IncomingMessage>> {
    // the offline fake AI picks a label it finds in the text: the display name carries it
    const from = { name, email: "avisos@nuevo-servicio.mx" };
    const filed = [...ingestMessages(sqlDb(backend.store), Array.from({ length: 4 }, (_, i) => incoming(acct, { from, subject: `Aviso ${i}`, bodyText: "Aviso de servicio.", date: NOW - (50 + i) * DAY, inInbox: false })), NOW).touchedThreads];
    addToCategory(sqlDb(backend.store), { categoryId: cat, threadIds: filed, addedBy: "user", now: NOW - 40 * DAY });
    const draft = { from, subject: "Aviso", bodyText: "Aviso de servicio." };
    const features = encodeFeatures(extractFeatures({ fromEmail: from.email, fromName: from.name, listId: null, subject: "Aviso", bodyText: draft.bodyText, replied: false, attachmentNames: [] }, { ownDomains: new Set(["example.com"]) }));
    const seen: string[] = [];
    for (let unfiled = 0; unfiled < 80; unfiled++) {
      await backend.categorizer.rebuildNow();
      const s = backend.categorizer.model!.score(features).find((x) => x.categoryId === cat)!;
      seen.push(s.p.toFixed(2));
      if (s.p >= 0.5 && s.p < 0.8) return draft;
      ingestMessages(sqlDb(backend.store), [incoming(acct, { from, subject: `Aviso viejo ${unfiled}`, bodyText: "Aviso de servicio.", date: NOW - (20 + unfiled) * DAY, inInbox: false })], NOW);
    }
    throw new Error(`no uncertain draft: ${seen.join(" ")}`);
  }

  // the search above rebuilds the model up to 80 times: its result is kept with a copy of the mailbox it ended on
  let uncertain: { seed: ReturnType<typeof seedTrained>; draft: Partial<IncomingMessage> } | undefined;
  async function uncertainSeed() {
    if (uncertain) return uncertain;
    const seed = seedTrained();
    const t = await trained({ from: seed });
    const draft = await uncertainMail(t.backend, t.acct, t.cat);
    await t.backend.stop();
    copyFileSync(join(t.dir, "terno.db"), seed.path);
    return (uncertain = { seed, draft });
  }

  async function assistMail(count: number, options: Pick<BackendOptions, "aiFactory" | "log"> = {}) {
    const { seed, draft } = await uncertainSeed();
    const t = await trained({ ...options, from: seed });
    const threads = [...ingestMessages(sqlDb(t.backend.store), Array.from({ length: count }, () => incoming(t.acct, draft)), NOW).touchedThreads];
    return { ...t, threads };
  }

  function classification(req: Parameters<ModelTransport["complete"]>[0]) {
    const items = JSON.parse(promptText(req.messages[0]!.content).split("\nItems: ")[1]!) as { id: string }[];
    return { stop: "end" as const, text: JSON.stringify({ results: items.map(({ id }) => ({ id, label: FACTURAS, confidence: 0.95 })) }) };
  }

  async function publicAssist(count: number, complete: ModelTransport["complete"]) {
    const t = await assistMail(count, { aiFactory: (config) => createAi({ ...config, capabilities: { output: "json_schema", contextTokens: null, embeddings: false, probedAt: null } }, { transport: { complete } }) });
    await t.client.call("settings.update", { aiCategorize: true, autoCategorize: "auto", ai: { provider: "fake" } });
    return t;
  }

  it.each(["none", "missing-key", "local-mode", "factory-error", "factory-value"] as const)("releases current and queued admission after %s preparation refusal, only on explicit enqueue", async (mode) => {
    let refuse = mode === "factory-error" || mode === "factory-value";
    let calls = 0;
    const sentinel = "synthetic-private-config-model-key-detail";
    const logs: unknown[] = [];
    const t = await assistMail(2, {
      log: (...args) => logs.push(args),
      aiFactory: (config) => {
        if (refuse) throw mode === "factory-value" ? { detail: sentinel } : new Error(sentinel);
        return createAi(config, { transport: { async complete(req) { calls++; return classification(req); } } });
      },
    });
    const { backend, threads } = t;
    const ai = mode === "local-mode" || mode === "missing-key" ? { provider: "openai", model: sentinel } : { provider: mode === "none" ? "none" : "fake", model: sentinel };
    setSetting(sqlDb(backend.store), "app", { aiCategorize: true, localMode: mode !== "missing-key", ai });
    await backend.aiAssist.enqueue(threads);
    await backend.aiAssist.drain();
    expect(calls).toBe(0);
    expect(backend.aiAssist.pending).toBe(0);
    expect.soft(JSON.stringify(logs)).not.toContain(sentinel);
    for (const id of threads) expect(t.decision(id)).toBeUndefined();
    refuse = false;
    setSetting(sqlDb(backend.store), "app", { aiCategorize: true, ai: { provider: "fake" } });
    await backend.aiAssist.drain();
    expect(calls).toBe(0); // fixing settings alone never retries
    await backend.aiAssist.enqueue(threads);
    await backend.aiAssist.drain();
    expect(calls).toBe(2);
    for (const id of threads) {
      expect(t.decision(id)?.kind).toBe("suggest");
      expect(t.inCategory(id)).toBeNull();
    }
  });

  it.each(["assist", "auto"] as const)("releases a queue discarded while %s is disabled for later explicit enqueue", async (setting) => {
    let calls = 0;
    const t = await assistMail(2, { aiFactory: (config) => createAi(config, { transport: { async complete(req) { calls++; return classification(req); } } }) });
    const settings = (enabled: boolean) => setSetting(sqlDb(t.backend.store), "app", { aiCategorize: setting === "assist" ? enabled : true, autoCategorize: setting === "auto" && !enabled ? "off" : "auto", ai: { provider: "fake" } });
    settings(true);
    await t.backend.aiAssist.enqueue(t.threads);
    settings(false);
    await t.backend.aiAssist.drain();
    expect(calls).toBe(0);
    expect(t.backend.aiAssist.pending).toBe(0);
    settings(true);
    await t.backend.aiAssist.drain();
    expect(calls).toBe(0);
    await t.backend.aiAssist.enqueue(t.threads);
    await t.backend.aiAssist.drain();
    expect(calls).toBe(2);
    for (const id of t.threads) expect(t.decision(id)?.kind).toBe("suggest");
  });

  it("does not charge refused preparation against the 20 actual task attempts", async () => {
    let refuse = true;
    let calls = 0;
    const t = await assistMail(25, { aiFactory: (config) => {
      if (refuse) throw new Error("synthetic-refusal");
      return createAi(config, { transport: { async complete(req) { calls++; return classification(req); } } });
    } });
    setSetting(sqlDb(t.backend.store), "app", { aiCategorize: true, ai: { provider: "fake" } });
    await t.backend.aiAssist.enqueue([t.threads[0]!]);
    await t.backend.aiAssist.drain();
    refuse = false;
    await t.backend.aiAssist.enqueue(t.threads.slice(1));
    await t.backend.aiAssist.drain();
    expect(calls).toBe(20);
    expect(t.backend.aiAssist.pending).toBe(4);
    expect(t.threads.filter((id) => t.decision(id)?.kind === "suggest")).toHaveLength(20);
  });

  it.each(["disable", "auto-off", "shutdown"] as const)("does not start tasks after %s during actual preparation", async (interrupt) => {
    let calls = 0;
    const t = await assistMail(2, { aiFactory: (config) => createAi(config, { transport: { async complete(req) { calls++; return classification(req); } } }) });
    const prepared = gate(); const answer = gate();
    const real = t.backend.ai.bind(t.backend);
    t.backend.ai = async () => { const ai = await real(); prepared.release(); await answer.promise; return ai; };
    const settings = (enabled: boolean) => setSetting(sqlDb(t.backend.store), "app", { aiCategorize: enabled, ai: { provider: "fake" } });
    settings(true);
    await t.backend.aiAssist.enqueue(t.threads);
    const running = t.backend.aiAssist.drain();
    await prepared.promise;
    await t.backend.aiAssist.enqueue(t.threads); // in-flight/queued duplicates
    if (interrupt === "disable") settings(false);
    else if (interrupt === "auto-off") setSetting(sqlDb(t.backend.store), "app", { aiCategorize: true, autoCategorize: "off", ai: { provider: "fake" } });
    else t.backend.aiAssist.stop();
    answer.release();
    await running;
    expect.soft(calls).toBe(0);
    for (const id of t.threads) expect(t.decision(id)).toBeUndefined();
    settings(true);
    await t.backend.aiAssist.enqueue(t.threads);
    await t.backend.aiAssist.drain();
    expect(calls).toBe(interrupt !== "shutdown" ? 2 : 0);
  });

  it("does not admit an enqueue whose settings read finishes after shutdown", async () => {
    let calls = 0;
    const t = await assistMail(1, { aiFactory: (config) => createAi(config, { transport: { async complete(req) { calls++; return classification(req); } } }) });
    setSetting(sqlDb(t.backend.store), "app", { aiCategorize: true, ai: { provider: "fake" } });
    const started = gate(); const read = gate();
    const get = t.backend.store.settings.get.bind(t.backend.store.settings);
    const spy = vi.spyOn(t.backend.store.settings, "get").mockImplementation(async (key, fallback) => {
      const value = await get(key, fallback);
      if (key === "app") { started.release(); await read.promise; }
      return value;
    });
    const enqueue = t.backend.aiAssist.enqueue(t.threads);
    await started.promise;
    t.backend.aiAssist.stop();
    read.release();
    await enqueue;
    spy.mockRestore();
    await t.backend.aiAssist.drain();
    expect(calls).toBe(0);
    expect(t.backend.aiAssist.pending).toBe(0);
  });

  it("cannot admit queued IDs when shutdown follows enabled resolution before enqueue resumes", async () => {
    let calls = 0;
    const t = await assistMail(2, { aiFactory: (config) => createAi(config, { transport: { async complete(req) { calls++; return classification(req); } } }) });
    setSetting(sqlDb(t.backend.store), "app", { aiCategorize: true, ai: { provider: "fake" } });
    const has = t.backend.store.secrets.has.bind(t.backend.store.secrets);
    const spy = vi.spyOn(t.backend.store.secrets, "has").mockImplementation(async (name) => {
      const value = await has(name);
      // Let the real settings read and enabled() resolve before stopping, ahead of enqueue's continuation.
      if (name === "ai:fake:apiKey") queueMicrotask(() => queueMicrotask(() => queueMicrotask(() => t.backend.aiAssist.stop())));
      return value;
    });
    await t.backend.aiAssist.enqueue(t.threads);
    spy.mockRestore();
    await t.backend.aiAssist.drain();
    expect(calls).toBe(0);
    expect(t.backend.aiAssist.pending).toBe(0);
    for (const id of t.threads) expect(t.decision(id)).toBeUndefined();
  });

  it("retains completed non-decisions when later queued preparation is refused", async () => {
    let calls = 0;
    const t = await assistMail(3, { aiFactory: (config) => createAi(config, { transport: { async complete(req) {
      calls++;
      const result = classification(req);
      const parsed = JSON.parse(result.text);
      parsed.results[0].label = null;
      return { ...result, text: JSON.stringify(parsed) };
    } } }) });
    setSetting(sqlDb(t.backend.store), "app", { aiCategorize: true, ai: { provider: "fake" } });
    await t.backend.aiAssist.enqueue([t.threads[0]!]);
    await t.backend.aiAssist.drain();
    setSetting(sqlDb(t.backend.store), "app", { aiCategorize: true, ai: { provider: "none" } });
    await t.backend.aiAssist.enqueue(t.threads.slice(1));
    await t.backend.aiAssist.drain();
    setSetting(sqlDb(t.backend.store), "app", { aiCategorize: true, ai: { provider: "fake" } });
    await t.backend.aiAssist.enqueue(t.threads);
    await t.backend.aiAssist.drain();
    expect(calls).toBe(3); // completed null is retained; only the two discarded IDs run
    await t.backend.aiAssist.enqueue(t.threads);
    await t.backend.aiAssist.drain();
    expect(calls).toBe(3);
    for (const id of t.threads) expect(t.decision(id)).toBeUndefined();
  });

  it.each(["disable", "auto-off", "shutdown"] as const)("does not issue structured repairs after %s during model work", async (interrupt) => {
    const requests: CompletionRequest[] = [];
    const started = gate(); const answer = gate();
    const t = await publicAssist(1, async (req) => {
      requests.push(req);
      started.release();
      await answer.promise;
      return { stop: "end", text: "{}" };
    });
    await t.backend.aiAssist.enqueue(t.threads);
    const running = t.backend.aiAssist.drain();
    await started.promise;
    if (interrupt === "shutdown") t.backend.aiAssist.stop();
    else await t.client.call("settings.update", interrupt === "disable" ? { aiCategorize: false } : { autoCategorize: "off" });
    expect.soft(requests[0]!.signal.aborted).toBe(true);
    answer.release();
    await running;
    expect(requests).toHaveLength(1);
    expect(t.decision(t.threads[0]!)).toBeUndefined();
    expect(t.backend.aiAssist.pending).toBe(0);
  });

  it("keeps the normal structured repair ladder enabled through public settings", async () => {
    const requests: CompletionRequest[] = [];
    const t = await publicAssist(1, async (req) => {
      requests.push(req);
      return requests.length === 1 ? { stop: "end", text: "{}" } : classification(req);
    });
    await t.backend.aiAssist.enqueue(t.threads);
    await t.backend.aiAssist.drain();
    expect(requests).toHaveLength(2);
    expect(requests.every((req) => !req.signal.aborted)).toBe(true);
    expect(t.decision(t.threads[0]!)?.kind).toBe("suggest");
    expect(t.inCategory(t.threads[0]!)).toBeNull();
    await t.backend.aiAssist.enqueue(t.threads);
    await t.backend.aiAssist.drain();
    expect(requests).toHaveLength(2);
  });

  it("cancels before a malformed completion returns to the repair ladder", async () => {
    const requests: CompletionRequest[] = [];
    let disable!: () => Promise<unknown>;
    const t = await publicAssist(1, async (req) => {
      requests.push(req);
      await disable();
      expect(req.signal.aborted).toBe(true);
      return { stop: "end", text: "{}" };
    });
    disable = () => t.client.call("settings.update", { aiCategorize: false });
    await t.backend.aiAssist.enqueue(t.threads);
    await t.backend.aiAssist.drain();
    expect(requests).toHaveLength(1);
    expect(t.decision(t.threads[0]!)).toBeUndefined();
  });

  it.each(["valid", "malformed", "failure"] as const)("fences late %s completion and preserves explicit fresh-generation queue", async (late) => {
    const requests: CompletionRequest[] = [];
    const started = gate(); const answer = gate();
    const t = await publicAssist(3, async (req) => {
      requests.push(req);
      if (requests.length === 1) {
        started.release();
        await answer.promise;
        if (late === "failure") throw new Error("synthetic-late-failure");
        if (late === "malformed") return { stop: "end", text: "{}" };
      }
      return classification(req);
    });
    await t.backend.aiAssist.enqueue(t.threads.slice(0, 2));
    const running = t.backend.aiAssist.drain();
    await started.promise;
    await t.client.call("settings.update", { aiCategorize: false });
    expect.soft(requests[0]!.signal.aborted).toBe(true);
    expect.soft(t.backend.aiAssist.pending).toBe(0);
    await t.client.call("settings.update", { aiCategorize: false });
    await t.client.call("settings.update", { aiCategorize: true });
    expect(requests).toHaveLength(1);
    const fresh = [t.threads[0]!, t.threads[2]!];
    await t.backend.aiAssist.enqueue(fresh);
    answer.release();
    await running;
    expect.soft(t.decision(t.threads[0]!)).toBeUndefined();
    await t.backend.aiAssist.enqueue(fresh);
    expect.soft(t.backend.aiAssist.pending).toBe(2);
    await t.backend.aiAssist.drain();
    expect(requests).toHaveLength(3);
    expect(t.decision(t.threads[1]!)).toBeUndefined();
    for (const id of fresh) {
      expect(t.decision(id)?.kind).toBe("suggest");
      expect(t.inCategory(id)).toBeNull();
    }
    await t.backend.aiAssist.enqueue(fresh);
    await t.backend.aiAssist.drain();
    expect(requests).toHaveLength(3);
    expect(requests.slice(1).every((req) => !req.signal.aborted)).toBe(true);
  });

  it("fences old preparation while public disable/reenable admits later explicit work", async () => {
    let calls = 0;
    const t = await publicAssist(2, async (req) => { calls++; return classification(req); });
    const prepared = gate(); const answer = gate();
    const real = t.backend.ai.bind(t.backend);
    let first = true;
    t.backend.ai = async () => {
      const ai = await real();
      if (first) { first = false; prepared.release(); await answer.promise; }
      return ai;
    };
    await t.backend.aiAssist.enqueue(t.threads);
    const running = t.backend.aiAssist.drain();
    await prepared.promise;
    await t.client.call("settings.update", { aiCategorize: false });
    await t.client.call("settings.update", { aiCategorize: true });
    await t.backend.aiAssist.enqueue(t.threads);
    answer.release();
    await running;
    expect.soft(calls).toBe(0);
    expect.soft(t.backend.aiAssist.pending).toBe(2);
    await t.backend.aiAssist.drain();
    expect(calls).toBe(2);
    for (const id of t.threads) expect(t.decision(id)?.kind).toBe("suggest");
  });

  it("keeps completed non-decisions and the attempt budget across public cancellation cycles", async () => {
    const requests: CompletionRequest[] = [];
    const started = gate(); const answer = gate();
    const t = await publicAssist(21, async (req) => {
      requests.push(req);
      if (requests.length === 19) { started.release(); await answer.promise; return { stop: "end", text: "{}" }; }
      const result = classification(req);
      if (requests.length <= 18) {
        const parsed = JSON.parse(result.text);
        parsed.results[0].label = null;
        return { ...result, text: JSON.stringify(parsed) };
      }
      return result;
    });
    await t.backend.aiAssist.enqueue(t.threads.slice(0, 18));
    await t.backend.aiAssist.drain();
    await t.backend.aiAssist.enqueue([t.threads[18]!]);
    const running = t.backend.aiAssist.drain();
    await started.promise;
    await t.client.call("settings.update", { aiCategorize: false });
    await t.client.call("settings.update", { aiCategorize: true });
    await t.backend.aiAssist.enqueue([...t.threads.slice(0, 18), ...t.threads.slice(19)]);
    answer.release();
    await running;
    await t.backend.aiAssist.drain();
    expect(requests).toHaveLength(20);
    expect(t.backend.aiAssist.pending).toBe(1);
    expect(t.decision(t.threads[18]!)).toBeUndefined();
    expect(t.decision(t.threads[19]!)?.kind).toBe("suggest");
    expect(t.decision(t.threads[20]!)).toBeUndefined();
    await t.client.call("settings.update", { aiCategorize: false });
    expect(t.backend.aiAssist.pending).toBe(0);
    await t.client.call("settings.update", { aiCategorize: true });
    await t.backend.aiAssist.enqueue([t.threads[20]!]);
    await t.backend.aiAssist.drain();
    expect(requests).toHaveLength(20);
    expect(t.backend.aiAssist.pending).toBe(1);
  });

  it("notifies cancellation before later settings notifications await", async () => {
    const started = gate(); const answer = gate();
    const notifying = gate(); const notified = gate();
    const requests: CompletionRequest[] = [];
    const t = await publicAssist(1, async (req) => { requests.push(req); started.release(); await answer.promise; return { stop: "end", text: "{}" }; });
    await t.backend.aiAssist.enqueue(t.threads);
    const running = t.backend.aiAssist.drain();
    await started.promise;
    const publish = t.backend.publishPolicy.bind(t.backend);
    vi.spyOn(t.backend, "publishPolicy").mockImplementation(async () => { notifying.release(); await notified.promise; await publish(); });
    const updating = t.client.call("settings.update", { aiCategorize: false, localMode: false });
    await notifying.promise;
    expect.soft(requests[0]!.signal.aborted).toBe(true);
    answer.release();
    await running;
    notified.release();
    await updating;
    expect(requests).toHaveLength(1);
    expect(t.decision(t.threads[0]!)).toBeUndefined();
  });

  it("does not discard fresh work when a committed disable notification is delayed", async () => {
    const started = gate(); const answer = gate(); const committed = gate(); const returned = gate();
    const requests: CompletionRequest[] = [];
    const t = await publicAssist(2, async (req) => {
      requests.push(req);
      if (requests.length === 1) { started.release(); await answer.promise; return { stop: "end", text: "{}" }; }
      return classification(req);
    });
    await t.backend.aiAssist.enqueue([t.threads[0]!]);
    const running = t.backend.aiAssist.drain();
    await started.promise;
    const update = t.backend.store.settings.update.bind(t.backend.store.settings);
    let paused = false;
    const spy = vi.spyOn(t.backend.store.settings, "update").mockImplementation(async (key, fallback, fn) => {
      const result = await update(key, fallback, fn);
      if (key === "app" && !paused) { paused = true; committed.release(); await returned.promise; }
      return result;
    });
    const disabling = t.client.call("settings.update", { aiCategorize: false });
    await committed.promise;
    let enabled = false;
    const enabling = t.client.call("settings.update", { aiCategorize: true }).then((settings) => { enabled = true; return settings; });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect.soft(enabled).toBe(false);
    returned.release();
    expect.soft((await disabling).aiCategorize).toBe(false);
    await enabling;
    spy.mockRestore();
    await t.backend.aiAssist.enqueue([t.threads[1]!]);
    expect(t.backend.aiAssist.pending).toBe(1);
    answer.release();
    await running;
    await t.backend.aiAssist.drain();
    expect(requests).toHaveLength(2);
    expect(t.decision(t.threads[0]!)).toBeUndefined();
    expect(t.decision(t.threads[1]!)?.kind).toBe("suggest");
  });

  it.each([{ label: null, confidence: 0.95 }, { label: "c1", confidence: 0.2 }])("retains accepted $label/$confidence admission before drain resumes", async (result) => {
    let calls = 0;
    const t = await publicAssist(1, async (req) => {
      calls++;
      const completion = classification(req);
      const parsed = JSON.parse(completion.text);
      Object.assign(parsed.results[0], result);
      return { ...completion, text: JSON.stringify(parsed) };
    });
    const assist = t.backend.aiAssist;
    const consider = Reflect.get(assist, "consider") as (id: number, generation: AbortController) => Promise<"done" | "wait" | "stop">;
    let first = true;
    // Pause after real task acceptance and before the awaiting drain can clean up.
    Reflect.set(assist, "consider", async (id: number, generation: AbortController) => {
      const outcome = await consider.call(assist, id, generation);
      if (first) {
        first = false;
        await t.client.call("settings.update", { aiCategorize: false });
        await t.client.call("settings.update", { aiCategorize: true });
      }
      return outcome;
    });
    await assist.enqueue(t.threads);
    await assist.drain();
    Reflect.set(assist, "consider", consider);
    await assist.enqueue(t.threads);
    await assist.drain();
    expect(calls).toBe(1);
    expect(t.decision(t.threads[0]!)).toBeUndefined();
    expect(t.inCategory(t.threads[0]!)).toBeNull();
  });

  it("does not cancel active work when a disabling settings patch is rejected", async () => {
    const started = gate(); const answer = gate();
    const requests: CompletionRequest[] = [];
    const t = await publicAssist(1, async (req) => { requests.push(req); started.release(); await answer.promise; return classification(req); });
    await t.backend.aiAssist.enqueue(t.threads);
    const running = t.backend.aiAssist.drain();
    await started.promise;
    await expect(t.client.call("settings.update", { aiCategorize: false, lightTheme: "dracula" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(requests[0]!.signal.aborted).toBe(false);
    answer.release();
    await running;
    expect(t.decision(t.threads[0]!)?.kind).toBe("suggest");
  });

  it.each(["enqueue", "persistence"] as const)("fences an old %s settings read across public disable and reenable", async (stage) => {
    const started = gate(); const read = gate();
    let armed = stage === "enqueue";
    let calls = 0;
    const t = await publicAssist(1, async (req) => { calls++; armed = true; return classification(req); });
    const get = t.backend.store.settings.get.bind(t.backend.store.settings);
    let paused = false;
    const spy = vi.spyOn(t.backend.store.settings, "get").mockImplementation(async (key, fallback) => {
      const value = await get(key, fallback);
      if (key === "app" && armed && !paused) { paused = true; started.release(); await read.promise; }
      return value;
    });
    const record = vi.spyOn(t.backend.store.categorize, "recordAiSuggestion");
    const running = stage === "enqueue" ? t.backend.aiAssist.enqueue(t.threads) : (async () => { await t.backend.aiAssist.enqueue(t.threads); await t.backend.aiAssist.drain(); })();
    await started.promise;
    await t.client.call("settings.update", { aiCategorize: false });
    await t.client.call("settings.update", { aiCategorize: true });
    read.release();
    await running;
    spy.mockRestore();
    expect.soft(record).not.toHaveBeenCalled();
    expect.soft(t.backend.aiAssist.pending).toBe(0);
    expect.soft(calls).toBe(stage === "enqueue" ? 0 : 1);
    await t.backend.aiAssist.enqueue(t.threads);
    await t.backend.aiAssist.drain();
    expect(calls).toBe(stage === "enqueue" ? 1 : 2);
    expect(t.decision(t.threads[0]!)?.kind).toBe("suggest");
  });

  it("wakes only explicitly queued fresh work when a cancelled drain finally settles", async () => {
    const started = gate(); const answer = gate(); const freshStarted = gate();
    const requests: CompletionRequest[] = [];
    const t = await publicAssist(2, async (req) => {
      requests.push(req);
      if (requests.length === 1) { started.release(); await answer.promise; return { stop: "end", text: "{}" }; }
      freshStarted.release();
      return classification(req);
    });
    await t.backend.aiAssist.enqueue([t.threads[0]!]);
    const running = t.backend.aiAssist.drain();
    await started.promise;
    await t.client.call("settings.update", { aiCategorize: false });
    await t.client.call("settings.update", { aiCategorize: true });
    await t.backend.aiAssist.enqueue([t.threads[1]!]);
    answer.release();
    await running;
    await freshStarted.promise;
    // A direct drain is unnecessary: fresh enqueue already requested this work.
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(requests).toHaveLength(2);
    expect(requests[0]!.signal.aborted).toBe(true);
    expect(requests[1]!.signal).not.toBe(requests[0]!.signal);
    expect(t.decision(t.threads[0]!)).toBeUndefined();
    expect(t.decision(t.threads[1]!)?.kind).toBe("suggest");
  });

  it("aborts assist work at backend shutdown before awaiting facts retirement", async () => {
    const started = gate(); const answer = gate(); const retiring = gate(); const retired = gate();
    const requests: CompletionRequest[] = [];
    const t = await publicAssist(1, async (req) => { requests.push(req); started.release(); await answer.promise; return { stop: "end", text: "{}" }; });
    await t.backend.aiAssist.enqueue(t.threads);
    const running = t.backend.aiAssist.drain();
    await started.promise;
    const stopFacts = t.backend.facts.stop.bind(t.backend.facts);
    vi.spyOn(t.backend.facts, "stop").mockImplementation(async () => { retiring.release(); await retired.promise; await stopFacts(); });
    const stopping = t.backend.stop();
    await retiring.promise;
    expect.soft(requests[0]!.signal.aborted).toBe(true);
    answer.release();
    await running;
    expect.soft(t.decision(t.threads[0]!)).toBeUndefined();
    retired.release();
    await stopping;
    await t.backend.aiAssist.enqueue(t.threads);
    await t.backend.aiAssist.drain();
    expect(requests).toHaveLength(1);
    expect(t.backend.aiAssist.pending).toBe(0);
  });

  it("timestamps actual task starts after slow preparation and expires at exactly one minute", async () => {
    let calls = 0;
    const prepared = gate(); const answer = gate();
    const t = await assistMail(21, { aiFactory: (config) => createAi(config, { transport: { async complete(req) { calls++; return classification(req); } } }) });
    setSetting(sqlDb(t.backend.store), "app", { aiCategorize: true, ai: { provider: "fake" } });
    const real = t.backend.ai.bind(t.backend);
    let first = true;
    t.backend.ai = async () => {
      const ai = await real();
      if (first) { first = false; prepared.release(); await answer.promise; }
      return ai;
    };
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      vi.setSystemTime(NOW);
      await t.backend.aiAssist.enqueue(t.threads);
      const running = t.backend.aiAssist.drain();
      await prepared.promise;
      vi.setSystemTime(NOW + 60_000);
      answer.release();
      await running;
      expect(calls).toBe(20);
      expect(t.backend.aiAssist.pending).toBe(1);
      vi.setSystemTime(NOW + 119_999);
      await t.backend.aiAssist.drain();
      expect(calls).toBe(20);
      vi.setSystemTime(NOW + 120_000);
      await t.backend.aiAssist.drain();
      expect(calls).toBe(21);
      expect(t.backend.aiAssist.pending).toBe(0);
    } finally { t.backend.aiAssist.stop(); vi.useRealTimers(); }
  });

  it("does not restore rate-wait admission after shutdown during category context", async () => {
    let calls = 0;
    const t = await assistMail(21, { aiFactory: (config) => createAi(config, { transport: { async complete(req) { calls++; return classification(req); } } }) });
    setSetting(sqlDb(t.backend.store), "app", { aiCategorize: true, ai: { provider: "fake" } });
    await t.backend.aiAssist.enqueue(t.threads.slice(0, 20));
    await t.backend.aiAssist.drain();
    const started = gate(); const read = gate();
    const list = t.backend.store.categories.list.bind(t.backend.store.categories);
    t.backend.store.categories.list = async () => { const categories = await list(); started.release(); await read.promise; return categories; };
    await t.backend.aiAssist.enqueue(t.threads.slice(20));
    const running = t.backend.aiAssist.drain();
    await started.promise;
    t.backend.aiAssist.stop();
    read.release();
    await running;
    expect(calls).toBe(20);
    expect(t.backend.aiAssist.pending).toBe(0);
  });

  it("does not persist when shutdown occurs during the final settings read", async () => {
    let armed = false;
    const started = gate(); const read = gate();
    const t = await assistMail(1, { aiFactory: (config) => createAi(config, { transport: { async complete(req) { armed = true; return classification(req); } } }) });
    setSetting(sqlDb(t.backend.store), "app", { aiCategorize: true, ai: { provider: "fake" } });
    const get = t.backend.store.settings.get.bind(t.backend.store.settings);
    const spy = vi.spyOn(t.backend.store.settings, "get").mockImplementation(async (key, fallback) => {
      const value = await get(key, fallback);
      if (key === "app" && armed) { started.release(); await read.promise; }
      return value;
    });
    const record = vi.spyOn(t.backend.store.categorize, "recordAiSuggestion");
    await t.backend.aiAssist.enqueue(t.threads);
    const running = t.backend.aiAssist.drain();
    await started.promise;
    t.backend.aiAssist.stop();
    read.release();
    await running;
    spy.mockRestore();
    expect(record).not.toHaveBeenCalled();
    expect(t.decision(t.threads[0]!)).toBeUndefined();
  });

  it("deduplicates current work and cannot persist or restart after shutdown during a task", async () => {
    let calls = 0;
    const started = gate(); const answer = gate();
    const t = await assistMail(2, { aiFactory: (config) => createAi(config, { transport: { async complete(req) { calls++; started.release(); await answer.promise; return classification(req); } } }) });
    setSetting(sqlDb(t.backend.store), "app", { aiCategorize: true, ai: { provider: "fake" } });
    await t.backend.aiAssist.enqueue(t.threads);
    const running = t.backend.aiAssist.drain();
    await started.promise;
    await t.backend.aiAssist.enqueue(t.threads);
    expect(t.backend.aiAssist.pending).toBe(1);
    t.backend.aiAssist.stop();
    answer.release();
    await running;
    for (const id of t.threads) expect.soft(t.decision(id)).toBeUndefined();
    await t.backend.aiAssist.enqueue(t.threads);
    await t.backend.aiAssist.drain();
    expect(calls).toBe(1);
    expect(t.backend.aiAssist.pending).toBe(0);
  });

  it("the AI assist is off by default: uncertain mail stays undecided and no AI is asked", async () => {
    const { backend, acct, cat, arrive, decision } = await trained();
    let asked = 0;
    const real = backend.ai.bind(backend);
    backend.ai = async () => (asked++, real());
    const { thread } = await arrive(await uncertainMail(backend, acct, cat));
    await backend.aiAssist.drain();
    expect(asked).toBe(0);
    expect(decision(thread)).toBeUndefined();
  });

  it("with the assist on, the AI can turn 'nothing' into a suggestion, never an auto add", async () => {
    const { backend, acct, cat, arrive, decision, inCategory } = await trained();
    setSetting(sqlDb(backend.store), "app", { ai: { provider: "fake" }, aiCategorize: true });
    const { thread } = await arrive(await uncertainMail(backend, acct, cat));
    await backend.aiAssist.drain();
    expect(decision(thread)?.kind).toBe("suggest");
    expect(JSON.parse(decision(thread)!.explain_json)[0]).toEqual({ k: "reason.aiLocal", p: { category: "Facturas" } });
    expect(inCategory(thread)).toBeNull();
  });

  it.each(["label", "id", "duplicate-null", "duplicate-low", "duplicate-claim", "duplicate-identical"] as const)("releases a failed classification %s for a later enqueue after exhausting repairs", async (invalid) => {
    const sentinel = "synthetic-private-model-id";
    let valid = false;
    let calls = 0;
    const logs: unknown[] = [];
    const transport: ModelTransport = {
      async complete(req) {
        calls++;
        const input = JSON.parse(promptText(req.messages[0]!.content).split("\nItems: ")[1]!) as { id: string }[];
        const results: { id: string; label: string | null; confidence: number }[] = [{ id: !valid && invalid === "id" ? sentinel : input[0]!.id, label: !valid && invalid === "label" ? sentinel : FACTURAS, confidence: 0.95 }];
        if (!valid && invalid.startsWith("duplicate-")) {
          if (invalid === "duplicate-claim") results[0]!.label = null;
          results.push({ id: input[0]!.id, label: invalid === "duplicate-null" ? null : FACTURAS, confidence: invalid === "duplicate-low" ? 0.2 : 0.95 });
        }
        return { stop: "end", text: JSON.stringify({ results }) };
      },
    };
    const { backend, acct, cat, arrive, decision, inCategory } = await trained({
      aiFactory: (config) => createAi({ ...config, capabilities: { output: "json_schema", contextTokens: null, embeddings: false, probedAt: null } }, { transport }),
      log: (...args) => logs.push(args),
    });
    const draft = await uncertainMail(backend, acct, cat);
    setSetting(sqlDb(backend.store), "app", { ai: { provider: "fake" }, aiCategorize: true });
    const { thread } = await arrive(draft);
    await backend.aiAssist.drain();
    expect.soft(calls).toBe(2); // initial response and the failed repair
    expect.soft(decision(thread)).toBeUndefined();
    expect(inCategory(thread)).toBeNull();
    expect.soft(await backend.store.categorize.aiCandidate(thread)).toBe(true);
    expect(backend.aiAssist.pending).toBe(0);
    expect.soft(JSON.stringify(logs)).not.toContain(sentinel);
    valid = true;
    await backend.aiAssist.enqueue([thread]);
    await backend.aiAssist.drain();
    expect(calls).toBe(3);
    expect(decision(thread)?.kind).toBe("suggest");
    expect(inCategory(thread)).toBeNull();
    expect(sqlDb(backend.store).get("SELECT count(*) AS n FROM cls_decisions WHERE thread_id = ?", thread)).toEqual({ n: 1 });
  });

  it.each([{ label: null, confidence: 0.95 }, { label: "c1", confidence: 0.2 }])("keeps a valid non-decision $label/$confidence once per thread", async (result) => {
    let calls = 0;
    const transport: ModelTransport = {
      async complete(req) {
        calls++;
        const input = JSON.parse(promptText(req.messages[0]!.content).split("\nItems: ")[1]!) as { id: string }[];
        return { stop: "end", text: JSON.stringify({ results: [{ id: input[0]!.id, ...result }] }) };
      },
    };
    const { backend, acct, cat, arrive, decision, inCategory } = await trained({ aiFactory: (config) => createAi(config, { transport }) });
    const draft = await uncertainMail(backend, acct, cat);
    setSetting(sqlDb(backend.store), "app", { ai: { provider: "fake" }, aiCategorize: true });
    const { thread } = await arrive(draft);
    await backend.aiAssist.drain();
    await backend.aiAssist.enqueue([thread]);
    await backend.aiAssist.drain();
    expect(calls).toBe(1);
    expect(decision(thread)).toBeUndefined();
    expect(inCategory(thread)).toBeNull();
  });

  it("in local mode a cloud provider is paused: the assist makes no connection and no decision", async () => {
    const { backend, acct, cat, arrive, decision } = await trained();
    const connects: string[] = [];
    const onSocket = () => connects.push("net:socket");
    const onUndici = () => connects.push("undici");
    dc.subscribe("net.client.socket", onSocket);
    dc.subscribe("undici:client:beforeConnect", onUndici);
    try {
      putSecret(sqlDb(backend.store), "ai:anthropic:apiKey", await plaintextCipher.encrypt("sk-test-key-123456"));
      setSetting(sqlDb(backend.store), "app", { localMode: true, ai: { provider: "anthropic" }, aiCategorize: true });
      const { thread } = await arrive(await uncertainMail(backend, acct, cat));
      await backend.aiAssist.drain();
      expect(decision(thread)).toBeUndefined();
      expect(connects).toEqual([]);
    } finally {
      dc.unsubscribe("net.client.socket", onSocket);
      dc.unsubscribe("undici:client:beforeConnect", onUndici);
    }
  });

  it("what the engine filed isn't sent to the AI, and its mark goes (plan 134)", async () => {
    const { backend, arrive, decision, inCategory } = await trained();
    setSetting(sqlDb(backend.store), "app", { ai: { provider: "fake" }, aiCategorize: true });
    let asked = 0;
    const real = backend.ai.bind(backend);
    backend.ai = async () => (asked++, real());
    const { thread } = await arrive(receipt(SENDERS[0]!, 98));
    await backend.aiAssist.drain();
    expect(inCategory(thread)).toBe("auto");
    expect(decision(thread)?.kind).toBe("auto");
    expect(asked).toBe(0);
    expect(await backend.store.newMail.page("category", null, 10)).toEqual([]);
  });

  it("the AI never suggests past a veto: look-alike senders aren't even asked", async () => {
    const { backend, acct, cat, arrive, decision } = await trained();
    // a trained bank's display name from another domain
    const draft = await uncertainMail(backend, acct, cat, "BBVA Facturas");
    setSetting(sqlDb(backend.store), "app", { ai: { provider: "fake" }, aiCategorize: true });
    let asked = 0;
    const real = backend.ai.bind(backend);
    backend.ai = async () => (asked++, real());
    const { thread } = await arrive(draft);
    await backend.aiAssist.drain();
    expect(asked).toBe(0);
    expect(decision(thread)).toBeUndefined();
  });

  it("re-checks before writing: a removal or switching the assist off while the AI thinks wins", async () => {
    const { backend, client, acct, cat, arrive, decision } = await trained();
    const draft = await uncertainMail(backend, acct, cat);
    setSetting(sqlDb(backend.store), "app", { ai: { provider: "fake" }, aiCategorize: true });
    for (const interrupt of ["removal", "switch-off"] as const) {
      let release!: () => void;
      const answered = new Promise<void>((r) => (release = r));
      backend.ai = async () =>
        ({
          providerId: "fake",
          local: true,
          classify: async (input: { items: { id: string }[] }) => {
            await answered;
            return input.items.map((i) => ({ id: i.id, label: FACTURAS, confidence: 0.95 }));
          },
        }) as never;
      const { thread } = await arrive(draft);
      const running = backend.aiAssist.drain();
      await new Promise((r) => setTimeout(r, 5));
      if (interrupt === "removal") {
        await client.call("categories.addThreads", { categoryId: cat, threadIds: [thread] });
        await client.call("categories.removeThreads", { categoryId: cat, threadIds: [thread] });
      } else {
        setSetting(sqlDb(backend.store), "app", { ai: { provider: "fake" }, aiCategorize: false });
      }
      release();
      await running;
      expect(decision(thread), interrupt).toBeUndefined();
      setSetting(sqlDb(backend.store), "app", { ai: { provider: "fake" }, aiCategorize: true });
    }
  });

  it("asks the AI at most 20 times a minute, once per thread", async () => {
    const { backend, acct, cat, arrive } = await trained();
    const draft = await uncertainMail(backend, acct, cat);
    setSetting(sqlDb(backend.store), "app", { ai: { provider: "fake" }, aiCategorize: true });
    let asked = 0;
    const real = backend.ai.bind(backend);
    backend.ai = async () => (asked++, real());
    const threads: number[] = [];
    for (let i = 0; i < 25; i++) threads.push((await arrive(draft)).thread);
    await backend.aiAssist.enqueue(threads); // again: once per thread
    await backend.aiAssist.drain();
    // (a pass a wake-up began may still be asking when drain returns; 20 asked and 5 left is the cap, whichever way it got there)
    await vi.waitFor(() => {
      expect(asked).toBe(20);
      expect(backend.aiAssist.pending).toBe(5);
    });
    backend.aiAssist.stop();
  });

  it("announces auto-filed mail once per category, coalesced", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const { client, cat, arrive } = await trained();
      const seen: { categoryId: number; threadIds: number[] }[] = [];
      client.on("categorized", (e) => seen.push(e));
      const a = await arrive(receipt(SENDERS[0]!, 11));
      const b = await arrive(receipt(SENDERS[1]!, 12));
      expect(seen).toEqual([]);
      vi.advanceTimersByTime(1600);
      await new Promise((r) => setImmediate(r));
      expect(seen).toEqual([{ categoryId: cat, threadIds: [a.thread, b.thread], by: "auto" }]);
      // the next one waits for the 30 s window
      const c = await arrive(receipt(SENDERS[2]!, 13));
      vi.advanceTimersByTime(5000);
      await new Promise((r) => setImmediate(r));
      expect(seen).toHaveLength(1);
      vi.advanceTimersByTime(30_000);
      await new Promise((r) => setImmediate(r));
      expect(seen[1]).toEqual({ categoryId: cat, threadIds: [c.thread], by: "auto" });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("categorize RPCs: bulk apply, undo, predictions, suggestions", () => {
  async function mailbox() {
    const { backend, client } = await setup();
    const acct = createAccount(sqlDb(backend.store), { kind: "imap", email: "me@example.com", displayName: "Me", color: "brown" }).id;
    const cat = createCategory(sqlDb(backend.store), "Lecturas", "violet").id;
    return { backend, client, acct, cat };
  }

  it("applies a list scope to every matching thread (not a 500-capped text search) and undoes the whole batch", async () => {
    const { backend, client, acct, cat } = await mailbox();
    const news = Array.from({ length: 640 }, (_, i) => incoming(acct, { from: { name: "Xataka", email: "boletin@xataka.com" }, listId: "boletin.xataka.com", subject: `Lo mejor de la semana ${i}`, bodyText: "Tecnología. Darse de baja", date: NOW - (i + 1) * 3_600_000 }));
    // mentions the list in its text: the old card's free-text search would have added it
    const decoy = incoming(acct, { from: { name: "Ana", email: "ana@gmail.com" }, subject: "boletin.xataka.com", bodyText: "¿viste boletin.xataka.com?" });
    ingestMessages(sqlDb(backend.store), [...news, decoy], NOW);
    await backend.categorizer.rebuildNow();
    const first = sqlDb(backend.store).get<{ thread_id: number }>("SELECT thread_id FROM messages WHERE provider_msg_id = ?", news[0]!.providerMsgId)!.thread_id;
    await client.call("categories.addThreads", { categoryId: cat, threadIds: [first] });

    expect(await client.call("categorize.count", { categoryId: cat, scope: { kind: "list", listId: "boletin.xataka.com" } })).toEqual({ count: 639, capped: false });
    const preview = await client.call("categorize.preview", { categoryId: cat, scope: { kind: "list", listId: "boletin.xataka.com" }, limit: 5 });
    expect(preview.sample).toHaveLength(5);
    const applied = await client.call("categorize.apply", { categoryId: cat, scope: { kind: "list", listId: "boletin.xataka.com" } });
    expect(applied).toEqual({ batchId: expect.any(Number), added: 639, filter: null, filterFailed: false });
    const decoyThread = sqlDb(backend.store).get<{ thread_id: number }>("SELECT thread_id FROM messages WHERE provider_msg_id = ?", decoy.providerMsgId)!.thread_id;
    expect(sqlDb(backend.store).get("SELECT 1 FROM thread_categories WHERE thread_id = ?", decoyThread)).toBeUndefined();
    // bulk adds weigh half and teach content for at most 50 threads of the sender
    expect(sqlDb(backend.store).get<{ n: number; content: number }>("SELECT count(*) AS n, sum(content) AS content FROM cls_examples WHERE source = 'bulk'")).toEqual({ n: 639, content: 50 });
    expect(backend.categorizer.model!.positives(cat)).toBe(640);

    expect(await client.call("categorize.undo", { batchId: applied.batchId! })).toEqual({ removed: 639 });
    expect(sqlDb(backend.store).get<{ n: number }>("SELECT count(*) AS n FROM thread_categories")!.n).toBe(1);
    expect(backend.categorizer.model!.positives(cat)).toBe(1);
    // nothing left to add: no undo handle
    expect(await client.call("categorize.apply", { categoryId: cat, scope: { kind: "sender", email: "nobody@nowhere.io" } })).toEqual({ batchId: null, added: 0, filter: null, filterFailed: false });
  });

  it("quick actions come from the filed threads; topic queries count what is left", async () => {
    const { backend, client, acct, cat } = await mailbox();
    ingestMessages(sqlDb(backend.store), Array.from({ length: 8 }, (_, i) => incoming(acct, { from: { name: "Hacker Newsletter", email: "kale@hackernewsletter.com" }, listId: "hackernewsletter.com", subject: `#${i} SQLite internals and CRDTs`, bodyText: "This week: SQLite internals, CRDTs, local-first. Unsubscribe", date: NOW - (i + 1) * 86_400_000 })), NOW);
    await backend.categorizer.rebuildNow();
    const t = sqlDb(backend.store).get<{ id: number }>("SELECT id FROM threads LIMIT 1")!.id;
    await client.call("categories.addThreads", { categoryId: cat, threadIds: [t] });
    const qa = await client.call("categorize.quickActions", { categoryId: cat, threadIds: [t] });
    expect(qa).toMatchObject({ sender: { email: "kale@hackernewsletter.com" }, list: "hackernewsletter.com", domain: "hackernewsletter.com" });
    const count = await client.call("categorize.count", { categoryId: cat, scope: { kind: "query", query: '"sqlite" "crdts" -category:Lecturas' } });
    expect(count).toEqual({ count: 7, capped: false });
  });

  it("predicts with reasons, lists and answers suggestions, and reports per-category stats", async () => {
    const { backend, client, acct, cat } = await mailbox();
    const news = Array.from({ length: 12 }, (_, i) => incoming(acct, { from: { name: "Morning Brew", email: "crew@morningbrew.com" }, listId: "daily.morningbrew.com", subject: `Your brief ${i}`, bodyText: "Markets and streaming wars. Unsubscribe", date: NOW - (40 + i) * 86_400_000, inInbox: false }));
    const friends = Array.from({ length: 80 }, (_, i) => incoming(acct, { from: { name: `Amigo ${i % 10}`, email: `amigo${i % 10}@gmail.com` }, subject: "¿Comida?", bodyText: "Hola, ¿comemos el sábado?", date: NOW - (20 + i) * 86_400_000, inInbox: false }));
    ingestMessages(sqlDb(backend.store), [...news, ...friends], NOW);
    const filed = sqlDb(backend.store).all<{ thread_id: number }>("SELECT DISTINCT thread_id FROM messages WHERE from_email = 'crew@morningbrew.com'").map((r) => r.thread_id);
    await client.call("categories.addThreads", { categoryId: cat, threadIds: filed });
    await backend.categorizer.rebuildNow();
    await backend.ingestSliced([incoming(acct, { from: { name: "Morning Brew", email: "crew@morningbrew.com" }, listId: "daily.morningbrew.com", subject: "Your brief", bodyText: "Markets. Unsubscribe", date: NOW - 3_600_000, providerMsgId: "new-brief" })]);
    const fresh = sqlDb(backend.store).get<{ thread_id: number }>("SELECT thread_id FROM messages WHERE provider_msg_id = 'new-brief'")!.thread_id;
    const [best] = await client.call("categorize.predict", { threadId: fresh });
    expect(best).toMatchObject({ categoryId: cat, decision: "auto" });
    expect(best!.reasons[0]).toMatchObject({ k: "reason.sameSender", p: { category: expect.any(String) } });
    const detail = await client.call("threads.get", { threadId: fresh });
    expect(detail.categorization?.auto).toEqual([{ categoryId: cat, reasons: expect.arrayContaining([expect.objectContaining({ k: "reason.sameSender" })]) }]);

    // a suggestion waiting for an answer, written before reasons were descriptors: its string reads as it is
    const friend = sqlDb(backend.store).get<{ thread_id: number }>("SELECT thread_id FROM messages WHERE from_email = 'amigo1@gmail.com' LIMIT 1")!.thread_id;
    sqlDb(backend.store).run("INSERT INTO cls_decisions (thread_id, category_id, kind, p, explain_json, at) VALUES (?, ?, 'suggest', 0.85, '[\"menciona «brief»\"]', ?)", friend, cat, NOW);
    expect((await client.call("counts.get", {})).categorySuggestions).toEqual({ [cat]: 1 });
    const { items } = await client.call("categorize.suggestions", { categoryId: cat });
    expect(items.map((x) => [x.id, x.prediction.reasons])).toEqual([[friend, ["menciona «brief»"]]]);
    expect((await client.call("threads.get", { threadId: friend })).categorization?.suggestions).toEqual([{ categoryId: cat, p: 0.85, reasons: ["menciona «brief»"] }]);
    await client.call("categorize.feedback", { threadId: friend, categoryId: cat, verdict: "reject" });
    expect(sqlDb(backend.store).get("SELECT label, weight, source FROM cls_examples WHERE thread_id = ?", friend)).toEqual({ label: -1, weight: 1, source: "reject" });
    expect((await client.call("counts.get", {})).categorySuggestions).toEqual({});

    const stats = await client.call("categorize.stats", {});
    expect(stats).toEqual([{ categoryId: cat, examples: 12, autoApply: true, kept: 0, reverted: 0, autoPrecision: null, paused: false, pendingSuggestions: 0 }]);
    await client.call("categories.update", { id: cat, autoApply: false });
    expect((await client.call("categorize.stats", {}))[0]!.autoApply).toBe(false);
  });
});
