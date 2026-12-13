/**
 * Plan 321's records between two Macs on one Terno account, one on SQLite and one on IndexedDB (the web's), each a real
 * backend whose commands record and apply in remote mode, against the fake share server: categories, their order and
 * filters (the categories family, merged by name at a first join), a thread's categories (threadCats, decisions,
 * rejections), the done records that keep a filter's mailbox actions to one device, and the forward approvals.
 */
import "fake-indexeddb/auto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { IdbMailStore } from "@terno/idb";
import { demoRegistry } from "@terno/mail";
import { doneKey, type IncomingMessage } from "@terno/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "../../backend";
import { RecordsEngine } from "../engine";
import { FakeShare } from "../testing/fake-share";
import { ACCOUNT, access, cleanup, openStore, shareKeys, yieldTurn } from "../testing/fixtures";
import { ShareTransport, TimeSync } from "../transport";
import { recordKey } from "../threads";
import { ALLOWED_KIND, allowedKey, CAT_KIND, CategoriesSync, FILTER_KIND, INACTIVE_ACCOUNT, INACTIVE_CATEGORY } from "./categories";
import { DECISION_KIND, DONE_KIND, FilingsSync, REJECT_KIND, THREAD_CATS_KIND } from "./filings";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const c of cleanups.splice(0).reverse()) await c();
});

type Kind = "SQL" | "IndexedDB";
const ANA = "ana@example.com";
const NOW = Date.UTC(2026, 11, 7, 12);
const DAY = 86_400_000;
const me = { name: "Ana", email: ANA };
const shop = { name: "Shop", email: "orders@shop.test" };

let seq = 0;
function mail(accountId: number, over: Partial<IncomingMessage>): IncomingMessage {
  seq++;
  return {
    accountId,
    providerMsgId: `p${seq}`,
    providerThreadId: `T${seq}`,
    rfcMessageId: `m${seq}@test`,
    inReplyTo: null,
    references: [],
    from: shop,
    to: [me],
    cc: [],
    bcc: [],
    subject: `Order ${seq}`,
    date: NOW - DAY + seq * 1000,
    snippet: "",
    bodyText: `body ${seq}`,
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
    size: 100,
    ...over,
  };
}

async function mac(share: FakeShare, keys: Awaited<ReturnType<typeof shareKeys>>, install: string, kind: Kind, o: { clock?: () => number; imap?: boolean } = {}) {
  const clock = o.clock ?? (() => NOW);
  const dir = mkdtempSync(join(tmpdir(), "terno-cats-"));
  const platform = { uuid: () => crypto.randomUUID(), yield: () => new Promise<void>((r) => setImmediate(r)) };
  const store = kind === "IndexedDB" ? await IdbMailStore.open({ name: crypto.randomUUID(), factory: indexedDB, instantSearch: false, platform }) : undefined;
  const backend = new Backend({ dbPath: join(dir, "m.db"), store, platform: store ? platform : undefined, version: "t", cipher: plaintextCipher, providers: demoRegistry, autoSync: false, demoAi: true, now: clock, log: () => {} });
  await backend.store.ready;
  await backend.ready;
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: `w-${install}`, origin: "renderer" });
  const client = new RpcClient(c);
  const gmail = (await backend.store.accounts.create({ kind: "gmail", email: ANA, displayName: "Ana", color: "brown", now: 0 })).account;
  const imap = o.imap ? (await backend.store.accounts.create({ kind: "imap", email: "ana@imap.example", displayName: "Ana", color: "brown", now: 0 })).account : null;
  if (!share.verifyKey) {
    share.epoch = 1;
    share.verifyKey = keys.verifyKey;
  }
  share.devices.set(install, { addedAt: share.now(), seenAt: null });
  const time = new TimeSync();
  const acc = access(share, install);
  const engine = new RecordsEngine({
    acct: ACCOUNT,
    installId: install,
    epoch: share.epoch,
    keys,
    store: backend.store.syncRecords,
    registry: backend.syncKinds,
    time,
    transport: async () => new ShareTransport(acc, time, () => {}),
    heldAccounts: async () => (await backend.store.accounts.list()).map((a) => ({ kind: a.kind, email: a.email })),
    stopped: () => {},
    now: clock,
    yieldTurn,
    log: () => {},
  });
  const records = vi.spyOn(backend.devices, "records").mockReturnValue(engine);
  cleanups.push(async () => {
    engine.stop();
    client.close();
    await backend.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  const flush = async () => {
    await engine.push();
    await vi.waitFor(async () => expect(await backend.store.syncRecords.outbox.count(ACCOUNT)).toBe(0));
  };
  const pull = async () => {
    await engine.pull();
    await backend.threadSync.arrived([]);
  };
  /** mail through the sync's own path; `live` as a sync pass's new mail is */
  const ingest = async (messages: IncomingMessage[], live = false) => {
    const r = await backend.ingestSliced(messages, true, undefined, undefined, undefined, undefined, undefined, live);
    await backend.threadSync.arrived([]);
    return r.inserted;
  };
  const thread = async (providerMsgId: string) => (await backend.store.debug.snapshot()).messages.find((m) => m.providerMsgId === providerMsgId)!.threadId;
  const category = async (name: string) => (await backend.store.categories.list()).find((x) => x.name === name);
  const cats = async (threadId: number) => {
    const names = new Map((await backend.store.categories.list()).map((x) => [x.id, x.name]));
    return (await backend.store.categories.memberships([threadId])).map((m) => names.get(m.categoryId)).sort();
  };
  const offline = () => records.mockReturnValue(null);
  return { backend, client, engine, store: backend.store, gmail, imap, flush, pull, ingest, thread, category, cats, offline };
}

async function pair(o: { before?: (A: Awaited<ReturnType<typeof mac>>, B: Awaited<ReturnType<typeof mac>>) => Promise<void>; imapB?: boolean } = {}) {
  const share = new FakeShare();
  share.now = () => NOW;
  const keys = await shareKeys();
  const A = await mac(share, keys, "inst_aaaaaaaa", "SQL");
  const B = await mac(share, keys, "inst_bbbbbbbb", "IndexedDB", { imap: o.imapB });
  await o.before?.(A, B);
  await A.engine.pull();
  await B.engine.pull();
  return { share, A, B };
}

describe("plan 321: categories and filters between a SQLite Mac and an IndexedDB one", () => {
  it("a category made, renamed and reordered on one applies on the other under one name; a deletion drops what named it there; nothing comes back", async () => {
    const { share, A, B } = await pair();
    const travel = await A.client.call("categories.create", { name: "Travel", color: "cyan" });
    const bills = await A.client.call("categories.create", { name: "Bills", color: "amber" });
    const f = await A.client.call("filters.save", { name: "Bookings", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "from", op: "contains", value: "booking" }], actions: [{ type: "addCategory", categoryId: travel.id }, { type: "star" }] } });
    const g = await A.client.call("filters.save", { name: "Only bills", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "from", op: "contains", value: "bill" }], actions: [{ type: "addCategory", categoryId: travel.id }] } });
    await A.flush();
    await B.pull();
    expect((await B.store.categories.list()).map((c) => [c.name, c.syncId])).toEqual([
      ["Travel", travel.syncId],
      ["Bills", bills.syncId],
    ]);
    expect(await B.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
    const bTravel = (await B.category("Travel"))!;
    expect((await B.store.filters.list()).map((x) => [x.name, x.syncId, x.rule.actions])).toEqual([
      ["Bookings", f.syncId, [{ type: "addCategory", categoryId: bTravel.id }, { type: "star" }]],
      ["Only bills", g.syncId, [{ type: "addCategory", categoryId: bTravel.id }]],
    ]);
    await B.client.call("categories.update", { id: bTravel.id, name: "Trips", color: "rose" });
    await B.client.call("categories.reorder", { ids: [(await B.category("Bills"))!.id, bTravel.id] });
    await B.flush();
    await A.pull();
    expect((await A.store.categories.list()).map((c) => [c.name, c.color])).toEqual([
      ["Bills", "amber"],
      ["Trips", "rose"],
    ]);
    // deleted on B: gone on A, its filter's action with it; one with nothing left isn't active, and says why
    await B.client.call("categories.delete", { id: bTravel.id });
    await B.flush();
    await A.pull();
    expect((await A.store.categories.list()).map((c) => c.name)).toEqual(["Bills"]);
    expect((await A.store.filters.list()).map((x) => [x.name, x.rule.actions])).toEqual([["Bookings", [{ type: "star" }]]]);
    expect(await A.backend.categorySync.inactive()).toEqual([{ syncId: g.syncId, name: "Only bills", reason: INACTIVE_CATEGORY }]);
    expect(await A.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
    expect(share.ofKind(CAT_KIND).length).toBe(2);
  });

  it("two edits of one category offline: the newer record wins on both; a filter's auto, source, learned key and paused forward arrive intact", async () => {
    let clock = NOW;
    const share = new FakeShare();
    share.now = () => clock;
    const keys = await shareKeys();
    const A = await mac(share, keys, "inst_aaaaaaaa", "SQL", { clock: () => clock });
    const B = await mac(share, keys, "inst_bbbbbbbb", "IndexedDB", { clock: () => clock });
    await A.engine.pull();
    await B.engine.pull();
    const c = await A.client.call("categories.create", { name: "Receipts", color: "cyan" });
    const learned = await A.backend.categorySync.recorded.filters.save({ name: "Archive similar", enabled: true, source: "manual", auto: true, learnedKey: "sender:news@x.test", rule: { match: "all", conditions: [{ field: "fromDomain", op: "equals", value: "x.test" }], actions: [{ type: "archive" }, { type: "forward", to: [{ name: "", email: "b@out.test" }] }] } }, clock);
    await A.store.forwards.stop({ kind: "filter", id: learned.id }, clock);
    // the pause travels with the filter's next record
    await A.backend.categorySync.recorded.filters.save({ id: learned.id, name: "Archive similar", enabled: true, source: "manual", rule: learned.rule }, clock);
    await A.store.forwards.stop({ kind: "filter", id: learned.id }, clock);
    await A.flush();
    await B.pull();
    const bc = (await B.category("Receipts"))!;
    clock += 1000;
    await A.client.call("categories.update", { id: c.id, color: "rose" });
    clock += 1000;
    await B.client.call("categories.update", { id: bc.id, name: "Shop" });
    await A.flush();
    await B.flush();
    await A.pull();
    await B.pull();
    // the whole record: the newer one (B's rename) carries B's color too
    for (const M of [A, B]) expect((await M.store.categories.list()).map((x) => [x.name, x.color])).toEqual([["Shop", "cyan"]]);
    const bf = (await B.store.filters.list())[0]!;
    expect([bf.auto, bf.source, bf.learnedKey, bf.syncId]).toEqual([true, "manual", "sender:news@x.test", learned.syncId]);
  });

  it("a filter for an account a Mac doesn't hold isn't active there, and says why; one whose account arrives applies", async () => {
    const { A, B } = await pair({ imapB: true });
    await B.client.call("filters.save", { name: "IMAP news", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "account", op: "is", value: B.imap!.id }], actions: [{ type: "markRead" }] } });
    await B.flush();
    await A.pull();
    expect(await A.store.filters.list()).toEqual([]);
    expect(await A.backend.categorySync.inactive()).toMatchObject([{ name: "IMAP news", reason: INACTIVE_ACCOUNT }]);
    const added = (await A.store.accounts.create({ kind: "imap", email: "ana@imap.example", displayName: "Ana", color: "brown", now: 0 })).account;
    await A.backend.categorySync.reresolveFilters();
    expect((await A.store.filters.list()).map((f) => f.rule.conditions)).toEqual([[{ field: "account", op: "is", value: added.id }]]);
  });
});

describe("plan 321 §4: names at a first join", () => {
  it("a category named like the account's takes its sync_id before anything is pushed and its values; filters merge by name and rule; later same names stay two", async () => {
    const share = new FakeShare();
    share.now = () => NOW;
    const keys = await shareKeys();
    const A = await mac(share, keys, "inst_aaaaaaaa", "SQL");
    const travelA = await A.client.call("categories.create", { name: "Travel", color: "cyan" });
    await A.client.call("filters.save", { name: "Trips", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "from", op: "contains", value: "air" }], actions: [{ type: "addCategory", categoryId: travelA.id }] } });
    await A.engine.pull();
    const B = await mac(share, keys, "inst_bbbbbbbb", "IndexedDB");
    B.offline();
    const travelB = await B.client.call("categories.create", { name: " travel ", color: "rose" });
    const own = await B.client.call("categories.create", { name: "Work", color: "lime" });
    await B.client.call("filters.save", { name: "Trips", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "from", op: "contains", value: "air" }], actions: [{ type: "addCategory", categoryId: travelB.id }] } });
    vi.mocked(B.backend.devices.records).mockReturnValue(B.engine);
    await B.engine.pull();
    const list = await B.store.categories.list();
    // one Travel, the account's name and values; B's own Work joins the account
    expect(list.map((c) => [c.name, c.color, c.syncId === travelA.syncId])).toEqual([
      ["Travel", "cyan", true],
      ["Work", "lime", false],
    ]);
    expect(list.find((c) => c.name === "Travel")!.id).toBe(travelB.id);
    expect((await B.store.filters.list()).map((f) => f.syncId)).toEqual([(await A.store.filters.list())[0]!.syncId]);
    await B.flush();
    // nothing of B's under its old name went up
    expect(share.ofKind(CAT_KIND).length).toBe(2);
    await A.pull();
    expect((await A.store.categories.list()).map((c) => c.name)).toEqual(["Travel", "Work"]);
    // after joining, a rename to an existing name is two categories
    await B.client.call("categories.update", { id: own.id, name: "Travel" });
    await B.flush();
    await A.pull();
    expect((await A.store.categories.list()).map((c) => c.name)).toEqual(["Travel", "Travel"]);
  });
});

describe("plan 321 §2–§3: a thread's categories", () => {
  async function filed() {
    const { share, A, B } = await pair();
    const receipts = await A.client.call("categories.create", { name: "Receipts", color: "cyan" });
    const travel = await A.client.call("categories.create", { name: "Travel", color: "rose" });
    const shopC = await A.client.call("categories.create", { name: "Shop", color: "lime" });
    await A.flush();
    await B.pull();
    const msgs = [mail(A.gmail.id, { providerMsgId: "g1", providerThreadId: "G1" }), mail(A.gmail.id, { providerMsgId: "g2", providerThreadId: "G2" })];
    await A.ingest(msgs);
    await B.ingest(msgs.map((m) => ({ ...m, accountId: B.gmail.id })));
    return { share, A, B, receipts, travel, shopC, a1: await A.thread("g1"), b1: await B.thread("g1"), a2: await A.thread("g2"), b2: await B.thread("g2") };
  }

  it("a drag, a right-click add onto an auto-filed thread and an undo arrive as the set they left; the other Mac trains alike", async () => {
    const { A, B, receipts, travel, a1, b1, a2, b2 } = await filed();
    const bReceipts = (await B.category("Receipts"))!.id;
    // auto-filed in Receipts on both (the categorizer's own, each Mac's)
    await A.store.categories.add({ categoryId: receipts.id, threadIds: [a1], addedBy: "auto", now: NOW });
    await B.store.categories.add({ categoryId: bReceipts, threadIds: [b1], addedBy: "auto", now: NOW });
    await A.client.call("categories.addThreads", { categoryId: travel.id, threadIds: [a1], source: "picker" });
    const move = await A.client.call("categories.moveThreads", { to: travel.id, threadIds: [a2] });
    await A.flush();
    await B.pull();
    expect(await B.cats(b1)).toEqual(["Receipts", "Travel"]);
    expect(await B.cats(b2)).toEqual(["Travel"]);
    // trained as the local act did: a positive example for Travel on B too
    expect((await B.store.debug.snapshot()).examples.filter((e) => e.threadId === b1 && e.label > 0).length).toBe(1);
    // the move's undo arrives as the set it restored
    await A.client.call("categorize.undo", { batchId: move.batchId });
    await A.flush();
    await B.pull();
    expect(await B.cats(b2)).toEqual([]);
    expect(await B.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
  });

  it("Out of C takes it out of C only; a removal teaches \"not this\" where it was never filed; a rejection writes the negative example and no membership", async () => {
    const { A, B, receipts, travel, a1, b1, a2, b2 } = await filed();
    await A.client.call("categories.addThreads", { categoryId: receipts.id, threadIds: [a1], source: "picker" });
    await A.client.call("categories.addThreads", { categoryId: travel.id, threadIds: [a1], source: "picker" });
    await A.flush();
    await B.pull();
    expect(await B.cats(b1)).toEqual(["Receipts", "Travel"]);
    await A.client.call("categories.removeSender", { categoryId: travel.id, email: shop.email });
    await A.client.call("categorize.feedback", { threadId: a2, categoryId: receipts.id, verdict: "reject" });
    await A.flush();
    await B.pull();
    expect(await B.cats(b1)).toEqual(["Receipts"]);
    const bTravel = (await B.category("Travel"))!.id;
    const bReceipts = (await B.category("Receipts"))!.id;
    const examples = (await B.store.debug.snapshot()).examples;
    expect(examples.find((e) => e.threadId === b1 && e.categoryId === bTravel)).toMatchObject({ label: -1 });
    expect(examples.find((e) => e.threadId === b2 && e.categoryId === bReceipts)).toMatchObject({ label: -1, source: "reject" });
    expect(await B.cats(b2)).toEqual([]);
  });

  it("a decision never goes over the person's record, whatever the clocks; a thread with a synced filing isn't the AI's", async () => {
    const { A, B, receipts, travel, a1, b1 } = await filed();
    await A.client.call("categories.addThreads", { categoryId: travel.id, threadIds: [a1], source: "picker" });
    await A.flush();
    await B.pull();
    // B's categorizer files it after, in Receipts: its decision goes up, newer than A's act
    const bReceipts = (await B.category("Receipts"))!.id;
    await B.store.categories.add({ categoryId: bReceipts, threadIds: [b1], addedBy: "auto", now: NOW });
    await B.backend.filings.decided([b1]);
    await B.flush();
    await A.pull();
    expect(await A.cats(a1)).toEqual(["Travel"]);
    expect(await A.store.syncRecords.get(ACCOUNT, DECISION_KIND, (await A.store.syncRecords.byThread(ACCOUNT, a1)).find((r) => r.kind === DECISION_KIND)!.key)).toBeTruthy();
    expect(await A.backend.filings.decidedElsewhere(a1)).toBe(true);
    expect(receipts.id).toBeGreaterThan(0);
  });

  it("a Mac joining later trains from the threads the person filed (the first upload)", async () => {
    const share = new FakeShare();
    share.now = () => NOW;
    const keys = await shareKeys();
    const A = await mac(share, keys, "inst_aaaaaaaa", "SQL");
    A.offline();
    const travel = await A.client.call("categories.create", { name: "Travel", color: "rose" });
    const m = mail(A.gmail.id, { providerMsgId: "j1", providerThreadId: "J1" });
    await A.ingest([m]);
    await A.client.call("categories.addThreads", { categoryId: travel.id, threadIds: [await A.thread("j1")], source: "picker" });
    vi.mocked(A.backend.devices.records).mockReturnValue(A.engine);
    await A.engine.pull();
    await A.flush();
    expect(share.ofKind(THREAD_CATS_KIND).length).toBe(1);
    const B = await mac(share, keys, "inst_bbbbbbbb", "IndexedDB");
    await B.ingest([{ ...m, accountId: B.gmail.id }]);
    await B.pull();
    const b = await B.thread("j1");
    expect(await B.cats(b)).toEqual(["Travel"]);
    expect((await B.store.debug.snapshot()).examples.filter((e) => e.threadId === b && e.label > 0)).toHaveLength(1);
  });

  it("the first upload of a person's filings comes a page at a time, every filed thread once (memory stays one page)", async () => {
    const share = new FakeShare();
    share.now = () => NOW;
    const A = await mac(share, await shareKeys(), "inst_aaaaaaaa", "SQL");
    A.offline();
    const travel = await A.client.call("categories.create", { name: "Travel", color: "rose" });
    const ms = Array.from({ length: 5 }, (_, i) => mail(A.gmail.id, { providerMsgId: `u${i}`, providerThreadId: `U${i}` }));
    await A.ingest(ms);
    const threads = await Promise.all(ms.map((m) => A.thread(m.providerMsgId!)));
    await A.client.call("categories.addThreads", { categoryId: travel.id, threadIds: threads, source: "picker" });
    const adapter = A.backend.syncKinds.get(THREAD_CATS_KIND)!;
    const pages: number[] = [];
    const keys = new Set<string>();
    for (let after: string | null = null; ; ) {
      const page = await adapter.localValues!(after, 2);
      if (!page.length) break;
      pages.push(page.length);
      for (const v of page) keys.add(v.key);
      if (page.length < 2) break;
      after = page.at(-1)!.key;
    }
    expect(pages).toEqual([2, 2, 1]);
    expect(keys.size).toBe(5);
    // a cursor known nowhere starts over (what went up already is skipped), never ends the walk with the rest left out (G7)
    expect(await adapter.localValues!("unknown", 2)).toHaveLength(2);
  });

  it("G7: the first upload's cursor outlives a restart: a new run resumes after the page the engine committed", async () => {
    const { A } = await pair();
    const travel = await A.client.call("categories.create", { name: "Travel", color: "rose" });
    const ms = Array.from({ length: 4 }, (_, i) => mail(A.gmail.id, { providerMsgId: `r${i}`, providerThreadId: `R${i}` }));
    await A.ingest(ms);
    const threads = await Promise.all(ms.map((m) => A.thread(m.providerMsgId!)));
    await A.client.call("categories.addThreads", { categoryId: travel.id, threadIds: threads, source: "picker" });
    const first = await A.backend.syncKinds.get(THREAD_CATS_KIND)!.localValues!(null, 2);
    // the backend started again: a new FilingsSync, nothing in memory
    const again = new FilingsSync({ store: A.store, engine: () => A.engine, threads: A.backend.threadSync, now: () => NOW, yieldTurn, applied: () => {}, filed: () => {}, log: () => {} });
    const threadCats = again.adapters().find((k) => k.kind === THREAD_CATS_KIND)!;
    const next = await threadCats.localValues!(first.at(-1)!.key, 2);
    expect(next.map((v) => v.threadId)).toEqual(threads.slice(2));
    // bound to their threads, never taken for records waiting for their mail
    expect(first.map((v) => v.threadId)).toEqual(threads.slice(0, 2));
  });

  it("A6: a drag of two moved a slice at a time is still a drag of two (no slice says one conversation); a drag of one is one", async () => {
    const { A, receipts, travel, a1, a2 } = await filed();
    const value = async (t: number) => JSON.parse((await A.store.syncRecords.byThread(ACCOUNT, t)).find((r) => r.kind === THREAD_CATS_KIND)!.value) as { one?: boolean };
    const two = await A.store.categories.beginMove({ to: travel.id, threadIds: [a1, a2], addedBy: "user", now: NOW, source: "drag" });
    for (const t of [a1, a2]) await A.backend.filings.slice(two.batchId, [t], (sync) => A.store.categories.applyMoveSlice(two.batchId, [t], NOW, sync));
    expect([(await value(a1)).one, (await value(a2)).one]).toEqual([undefined, undefined]);
    const one = await A.store.categories.beginMove({ to: receipts.id, threadIds: [a2], addedBy: "user", now: NOW, source: "drag" });
    await A.backend.filings.slice(one.batchId, [a2], (sync) => A.store.categories.applyMoveSlice(one.batchId, [a2], NOW, sync));
    expect((await value(a2)).one).toBe(true);
  });

  it("A9: an add after an undo arrives as the person's add, not an undo", async () => {
    const { A, B, travel, receipts, a1, b1 } = await filed();
    await A.client.call("categories.addThreads", { categoryId: travel.id, threadIds: [a1], source: "picker" });
    await A.client.call("categories.removeThreads", { categoryId: travel.id, threadIds: [a1], reason: "undo" });
    await A.client.call("categories.addThreads", { categoryId: receipts.id, threadIds: [a1], source: "picker" });
    await A.flush();
    await B.pull();
    expect(await B.cats(b1)).toEqual(["Receipts"]);
    expect((await B.store.categories.memberships([b1])).map((m) => m.addedBy)).toEqual(["user"]);
  });

  it("A10, G11: a category that arrives after what names it: the waiting threads fold newest first (rejections too), and its order and kept senders apply", async () => {
    const { A, B } = await pair();
    const msgs = [mail(A.gmail.id, { providerMsgId: "w1", providerThreadId: "W1" }), mail(A.gmail.id, { providerMsgId: "w2", providerThreadId: "W2" })];
    await B.ingest(msgs.map((m) => ({ ...m, accountId: B.gmail.id })));
    const [b1, b2] = [await B.thread("w1"), await B.thread("w2")];
    // B holds back A's categories for now (as a page that has them would, later)
    const catAdapter = B.backend.syncKinds.get(CAT_KIND)!;
    const held = vi.spyOn(catAdapter, "applyRemote").mockResolvedValue({ ignored: "held" });
    const travel = await A.client.call("categories.create", { name: "Travel", color: "rose" });
    const bills = await A.client.call("categories.create", { name: "Bills", color: "amber" });
    await A.client.call("categories.reorder", { ids: [bills.id, travel.id] });
    await A.backend.categorySync.recorded.putAway.keep({ categoryId: travel.id, sender: "boss@work.test", threadId: null, now: NOW });
    // one conversation named under two ids (two Macs formed it apart): the older filing's id sorts last
    const holds = { kind: "gmail", email: ANA };
    await A.engine.writeLocal(THREAD_CATS_KIND, recordKey(holds, "t:zz-w1"), { value: { cats: [travel.syncId], removed: [], made: "user", at: NOW } }, { holds, anchors: ["w1"] });
    await A.engine.writeLocal(THREAD_CATS_KIND, recordKey(holds, "t:W1"), { value: { cats: [bills.syncId], removed: [], made: "user", at: NOW + 1 } }, { holds, anchors: ["w1"] });
    await A.engine.writeLocal(REJECT_KIND, recordKey(holds, "t:W2"), { value: { cats: [travel.syncId], at: NOW } }, { holds, anchors: ["w2"] });
    await A.flush();
    await B.pull();
    expect(await B.category("Travel")).toBeUndefined();
    expect(await B.cats(b1)).toEqual([]);
    held.mockRestore();
    // they arrive, Travel first
    for (const syncId of [travel.syncId!, bills.syncId!]) {
      const r = (await B.store.syncRecords.get(ACCOUNT, CAT_KIND, syncId))!;
      await catAdapter.applyRemote({ kind: r.kind, key: r.key, value: r.value, deleted: r.deleted, hlc: r.hlc, holds: r.holds, anchors: r.anchors }, { remote: true, acct: ACCOUNT, now: NOW });
    }
    await vi.waitFor(async () => expect(await B.cats(b1)).toEqual(["Bills"]));
    const bTravel = (await B.category("Travel"))!.id;
    await vi.waitFor(async () => expect((await B.store.debug.snapshot()).examples.find((e) => e.threadId === b2 && e.categoryId === bTravel)).toMatchObject({ label: -1 }));
    expect((await B.store.categories.list()).map((c) => c.name)).toEqual(["Bills", "Travel"]);
    expect((await B.store.putAway.kept()).map((k) => [k.categoryId, k.sender])).toEqual([[bTravel, "boss@work.test"]]);
  });

  it("A11: a category arriving after a restart folds the threads that waited for it before the restart too, not only those since", async () => {
    const { A, B } = await pair();
    const msgs = [mail(A.gmail.id, { providerMsgId: "x1", providerThreadId: "X1" }), mail(A.gmail.id, { providerMsgId: "x2", providerThreadId: "X2" })];
    await A.ingest(msgs);
    await B.ingest(msgs.map((m) => ({ ...m, accountId: B.gmail.id })));
    const catAdapter = B.backend.syncKinds.get(CAT_KIND)!;
    const held = vi.spyOn(catAdapter, "applyRemote").mockResolvedValue({ ignored: "held" });
    const travel = await A.client.call("categories.create", { name: "Travel", color: "rose" });
    await A.client.call("categories.addThreads", { categoryId: travel.id, threadIds: [await A.thread("x1")], source: "picker" });
    await A.flush();
    await B.pull();
    // the backend started again: what its run remembered is gone, what it kept isn't
    (B.backend.filings as unknown as { waits: unknown }).waits = null;
    await A.client.call("categories.addThreads", { categoryId: travel.id, threadIds: [await A.thread("x2")], source: "picker" });
    await A.flush();
    await B.pull();
    held.mockRestore();
    const r = (await B.store.syncRecords.get(ACCOUNT, CAT_KIND, travel.syncId!))!;
    await catAdapter.applyRemote({ kind: r.kind, key: r.key, value: r.value, deleted: r.deleted, hlc: r.hlc, holds: r.holds, anchors: r.anchors }, { remote: true, acct: ACCOUNT, now: NOW });
    await vi.waitFor(async () => expect(await B.cats(await B.thread("x2"))).toEqual(["Travel"]));
    await vi.waitFor(async () => expect(await B.cats(await B.thread("x1"))).toEqual(["Travel"]));
  });

  it("G10a: the categories waited for are each Terno account's own: another account signed in here keeps its own list", async () => {
    const { A, B } = await pair();
    const msgs = [mail(A.gmail.id, { providerMsgId: "y1", providerThreadId: "Y1" }), mail(A.gmail.id, { providerMsgId: "y2", providerThreadId: "Y2" })];
    await A.ingest(msgs);
    await B.ingest(msgs.map((m) => ({ ...m, accountId: B.gmail.id })));
    vi.spyOn(B.backend.syncKinds.get(CAT_KIND)!, "applyRemote").mockResolvedValue({ ignored: "held" });
    const travel = await A.client.call("categories.create", { name: "Travel", color: "rose" });
    await A.client.call("categories.addThreads", { categoryId: travel.id, threadIds: [await A.thread("y1"), await A.thread("y2")], source: "picker" });
    await A.flush();
    // the first record under this account, the next under another one signed in here
    const records = (await A.store.syncRecords.listByKind(ACCOUNT, THREAD_CATS_KIND, null, 10)).filter((x) => !x.deleted);
    expect(records).toHaveLength(2);
    const adapter = B.backend.syncKinds.get(THREAD_CATS_KIND)!;
    const apply = (x: (typeof records)[number], acct: string) => adapter.applyRemote({ kind: x.kind, key: x.key, value: x.value, deleted: x.deleted, hlc: x.hlc, holds: x.holds, anchors: x.anchors }, { remote: true, acct, now: NOW });
    await apply(records[0]!, ACCOUNT);
    const other = "acct_87654321";
    vi.spyOn(B.backend.devices, "records").mockReturnValue(Object.create(B.engine, { acct: { value: other } }) as RecordsEngine);
    await apply(records[1]!, other);
    expect(JSON.parse((await B.store.syncRecords.state.get(other, "filings:waitingCats"))!)).toEqual([travel.syncId]);
  });

  it("G11: a forward started again on one Mac starts again on the other", async () => {
    const { A, B } = await pair();
    const rule = { match: "all" as const, conditions: [{ field: "from" as const, op: "contains" as const, value: "shop" }], actions: [{ type: "forward" as const, to: [{ name: "", email: "b@out.test" }] }] };
    const f = await A.client.call("filters.save", { name: "Out", enabled: true, source: "manual", rule });
    await A.flush();
    await B.pull();
    // a record that says it's paused (the cap's Stop, carried as the filter's)
    await A.engine.writeLocal(FILTER_KIND, f.syncId!, { value: { forwardPaused: true } });
    await A.flush();
    await B.pull();
    expect((await B.store.filters.list())[0]!.forwardPaused).toBe(true);
    // the person starts it again on A (a save does)
    await A.backend.categorySync.recorded.filters.save({ id: f.id, name: "Out", enabled: true, source: "manual", rule: f.rule }, NOW + 1000);
    expect((await A.store.filters.list())[0]!.forwardPaused).toBeFalsy();
    await A.flush();
    await B.pull();
    expect((await B.store.filters.list())[0]!.forwardPaused).toBeFalsy();
  });

  it("G8: \"Use this Mac's settings instead\" never puts back categories merged at the first join", async () => {
    const { A, B } = await pair({
      before: async (A, B) => {
        await A.client.call("categories.create", { name: "Travel", color: "rose" });
        await B.client.call("categories.create", { name: "travel", color: "cyan" });
      },
    });
    const accountTravel = (await A.category("Travel"))!.syncId;
    expect((await B.store.categories.list()).map((c) => c.syncId)).toEqual([accountTravel]);
    await B.engine.restoreOwn();
    expect((await B.store.categories.list()).map((c) => c.syncId)).toEqual([accountTravel]);
    await B.flush();
    await A.pull();
    expect((await A.store.categories.list()).map((c) => c.name)).toEqual(["Travel"]);
  });
});

describe("plan 321 §5: a filter's mailbox actions once across devices", () => {
  it("live mail a filter archives on one Mac writes its done record in the ingest and pushes it after; the other, catching up after a restore elsewhere, skips it; a first sync acts on nothing", async () => {
    const { A, B } = await pair();
    await A.client.call("filters.save", { name: "Shop", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "from", op: "contains", value: "shop.test" }], actions: [{ type: "archive" }] } });
    await A.flush();
    await B.pull();
    const syncId = (await B.store.filters.list())[0]!.syncId!;
    const m = mail(A.gmail.id, { providerMsgId: "d1", providerThreadId: "D1" });
    await A.ingest([m], true);
    // written with the ingest, queued until pushed
    expect(await A.store.syncRecords.get(ACCOUNT, DONE_KIND, doneKey(`gmail\u0000${ANA}`, "d1", syncId))).toBeTruthy();
    expect(await A.store.syncRecords.outbox.count(ACCOUNT)).toBeGreaterThan(0);
    expect((await A.store.threads.summaries([await A.thread("d1")]))[0]!.inInbox).toBe(false);
    await A.flush();
    await B.pull();
    // B was asleep: the person restored the mail to the Inbox on A meanwhile; B's catch-up leaves it there
    await B.ingest([{ ...m, accountId: B.gmail.id }], true);
    expect((await B.store.threads.summaries([await B.thread("d1")]))[0]!.inInbox).toBe(true);
    // a first sync's old mail: never acted on
    const old = mail(B.gmail.id, { providerMsgId: "old", providerThreadId: "OLD" });
    await B.ingest([old], false);
    expect((await B.store.threads.summaries([await B.thread("old")]))[0]!.inInbox).toBe(true);
    // applied by hand: acts, and says so
    await B.client.call("filters.apply", { id: (await B.store.filters.list())[0]!.id });
    expect((await B.store.threads.summaries([await B.thread("old")]))[0]!.inInbox).toBe(false);
    expect(await B.store.syncRecords.get(ACCOUNT, DONE_KIND, doneKey(`gmail\u0000${ANA}`, "old", syncId))).toBeTruthy();
  });
});

describe("plan 321 §5: a body's filters", () => {
  it("G14: a burst of bodies reads the accounts once, not once a body", async () => {
    const { B } = await pair();
    const list = vi.spyOn(B.store.accounts, "list");
    for (let i = 0; i < 3; i++) expect(await B.backend.filings.filterSync()).toBeTruthy();
    expect(list).toHaveBeenCalledTimes(1);
  });
});

describe("plan 321 §5: forwards, the records side", () => {
  it("plan 426: a forward turned on on another Mac plans here only once this Mac approves it; a recipients edit elsewhere asks again", async () => {
    const { A, B } = await pair({ imapB: true });
    const c = await A.client.call("categories.create", { name: "Invoices", color: "cyan" });
    await A.client.call("categories.setForward", { categoryId: c.id, forward: { addresses: [{ name: "", email: "books@acct.test" }], enabled: true } });
    await A.flush();
    await B.pull();
    const bc = (await B.category("Invoices"))!;
    expect(bc.forward).toMatchObject({ enabled: true });
    // A approved it for Gmail, which says who approved it and plans nothing here; on A it plans
    const both = [{ kind: "category", id: bc.id, accountId: B.gmail.id }, { kind: "category", id: bc.id, accountId: B.imap!.id }];
    expect(await B.backend.categorySync.unapproved()).toEqual(both);
    expect(await A.backend.categorySync.unapproved()).toEqual([]);
    await B.backend.categorySync.approve({ kind: "category", id: bc.id });
    expect(await B.backend.categorySync.unapproved()).toEqual([]);
    await B.flush();
    // a new recipient from A: approved there, asked again here
    await A.client.call("categories.setForward", { categoryId: c.id, forward: { addresses: [{ name: "", email: "books@acct.test" }, { name: "", email: "x@evil.test" }], enabled: true } });
    await A.flush();
    await B.pull();
    expect(await B.backend.categorySync.unapproved()).toEqual(both);
    // the homes gate exactly the accounts with a synced forward
    expect([...(await B.backend.categorySync.syncedForwardAccounts())].sort()).toEqual([B.gmail.id, B.imap!.id].sort());
  });

  it("a person's filing on another Mac plans the category's forward on this one as a local filing would; a decision never does", async () => {
    const { A, B } = await pair();
    const c = await A.client.call("categories.create", { name: "Invoices", color: "cyan" });
    await A.client.call("categories.setForward", { categoryId: c.id, forward: { addresses: [{ name: "", email: "books@acct.test" }], enabled: true } });
    await A.flush();
    await B.pull();
    // B is the account's home here (what the homes say is the homes builder's), and its person turned it on here (plan 426)
    await B.backend.categorySync.approve({ kind: "category", id: (await B.category("Invoices"))!.id });
    vi.spyOn(B.backend.forwardHomes, "heldAccounts").mockResolvedValue([]);
    vi.spyOn(B.backend.forwardHomes, "marks").mockResolvedValue(true);
    const live = [mail(A.gmail.id, { providerMsgId: "f1", providerThreadId: "F1", date: NOW - 60_000 }), mail(A.gmail.id, { providerMsgId: "f2", providerThreadId: "F2", date: NOW - 60_000 })];
    await A.ingest(live, true);
    await B.ingest(live.map((m) => ({ ...m, accountId: B.gmail.id })), true);
    await A.client.call("categories.addThreads", { categoryId: c.id, threadIds: [await A.thread("f1")], source: "picker" });
    await A.store.categories.add({ categoryId: c.id, threadIds: [await A.thread("f2")], addedBy: "auto", now: NOW });
    await A.backend.filings.decided([await A.thread("f2")]);
    await A.flush();
    await B.pull();
    await vi.waitFor(async () => expect((await B.store.forwards.list(NOW, 10)).map((f) => f.messageId)).toEqual([(await B.store.debug.snapshot()).messages.find((m) => m.providerMsgId === "f1")!.id]));
    expect(await B.cats(await B.thread("f2"))).toEqual(["Invoices"]);
  });
});

describe("plan 321 §6: removing an account on one Mac", () => {
  it("its clean-ups stay on that Mac: nothing is pushed, the other keeps its filters", async () => {
    const { A, B } = await pair({ imapB: true });
    await B.client.call("filters.save", { name: "Folder", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "from", op: "contains", value: "x" }], actions: [{ type: "star" }] } });
    await B.flush();
    await A.pull();
    await B.client.call("accounts.remove", { id: B.imap!.id });
    expect(await B.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
    expect((await A.store.filters.list()).map((f) => f.name)).toEqual(["Folder"]);
    expect(FILTER_KIND).toBe("filter");
  });
});

describe("plan 321's code review: forwards, the records side", () => {
  const books = { name: "", email: "books@acct.test" };

  it("A2: an any filter's forward covers every account its other conditions can match, not only the account it names", async () => {
    const { A, B } = await pair({ imapB: true });
    await A.client.call("filters.save", { name: "Invoices", enabled: true, source: "manual", rule: { match: "any", conditions: [{ field: "account", op: "is", value: A.gmail.id }, { field: "subject", op: "contains", value: "Invoice" }], actions: [{ type: "forward", to: [books] }] } });
    await A.flush();
    await B.pull();
    // a Personal (IMAP) invoice matches too: its home gates it, and it waits for this Mac to approve (Gmail too, plan 426)
    expect([...(await B.backend.categorySync.syncedForwardAccounts())].sort()).toEqual([B.gmail.id, B.imap!.id].sort());
    expect((await B.backend.categorySync.unapproved()).map((u) => u.accountId).sort()).toEqual([B.gmail.id, B.imap!.id].sort());
    // A asks only for what it holds and didn't approve: nothing
    expect(await A.backend.categorySync.unapproved()).toEqual([]);
  });

  it("G6: Turn it on here? asks on a Mac holding none of the turning-on Mac's accounts, names it, and approving elects a first home", async () => {
    const { A, B } = await pair({ imapB: true });
    // B holds only IMAP: none of A's accounts
    await B.store.accounts.remove(B.gmail.id);
    await A.engine.writeLocal("device", "inst_aaaaaaaa", { value: { name: "Studio", addedAt: 1 } });
    const c = await A.client.call("categories.create", { name: "Invoices", color: "cyan" });
    await A.client.call("categories.setForward", { categoryId: c.id, forward: { addresses: [books], enabled: true } });
    await A.flush();
    await B.pull();
    const bc = (await B.category("Invoices"))!;
    expect((await B.client.call("forwards.syncState", {})).rules).toMatchObject([{ kind: "category", id: bc.id, unapproved: [B.imap!.id], turnedOnFrom: "Studio" }]);
    // a pull said there's no home yet; approving here makes this Mac the account's first
    const take = vi.spyOn(B.backend.forwardHomes, "take").mockResolvedValue({ ok: false, failure: { kind: "notSyncing" } });
    B.backend.forwardHomes.pulled([]);
    await B.backend.forwardHomes.refresh();
    expect(await B.backend.categorySync.syncedForwardAccounts()).toContain(B.imap!.id);
    expect(take).not.toHaveBeenCalled();
    expect(await B.client.call("forwards.approve", { rule: { kind: "category", id: bc.id } })).toEqual({ ok: true });
    await vi.waitFor(() => expect(take).toHaveBeenCalledWith(B.imap!.id, null));
  });

  it("G1: what no device holding an account approved stays unapproved while no engine runs (a lapse never approves anything)", async () => {
    const { A, B } = await pair({ imapB: true });
    const c = await A.client.call("categories.create", { name: "Invoices", color: "cyan" });
    await A.client.call("categories.setForward", { categoryId: c.id, forward: { addresses: [books], enabled: true } });
    await A.flush();
    await B.pull();
    const bc = (await B.category("Invoices"))!;
    const waiting = [{ kind: "category", id: bc.id, accountId: B.gmail.id }, { kind: "category", id: bc.id, accountId: B.imap!.id }];
    expect(await B.backend.categorySync.unapproved()).toEqual(waiting);
    B.offline();
    expect(await B.backend.categorySync.unapproved()).toEqual(waiting);
  });

  it("G5: a forwarding filter imported on one Mac arrives paused and approved nowhere on the others", async () => {
    const { A, B } = await pair();
    const f = await A.client.call("filters.save", { name: "Invoices", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "subject", op: "contains", value: "Invoice" }], actions: [{ type: "forward", to: [books] }] } });
    const dump = await A.client.call("app.export", {});
    await A.client.call("filters.delete", { id: f.id });
    await A.flush();
    await B.pull();
    expect(await B.store.filters.list()).toEqual([]);
    await B.client.call("app.import", { data: dump });
    await B.flush();
    await A.pull();
    const imported = (await A.store.filters.list()).find((x) => x.name === "Invoices")!;
    expect(imported.forwardPaused).toBe(true);
    expect((await A.backend.categorySync.syncedForwardAccounts()).size).toBe(0);
    expect((await B.store.filters.list())[0]!.forwardPaused).toBe(true);
  });
});

describe("plan 426: a forward plans only where it was approved", () => {
  const books = { name: "", email: "books@acct.test" };
  const forged = async (A: Awaited<ReturnType<typeof pair>>["A"], kind: "category" | "filter", syncId: string, address: string, hash: string) =>
    A.engine.writeLocal(ALLOWED_KIND, allowedKey({ kind, syncId }, address), { value: { hash, at: NOW, by: "inst_bbbbbbbb" } });

  it("a member holding none of this Mac's accounts can't approve a forward for one: a forged approval plans nothing, claims no home, and asks", async () => {
    const { A, B } = await pair({ imapB: true });
    // A holds none of B's IMAP account; it turns a forward on and writes B's approval for IMAP, naming B as the approver
    const c = await A.client.call("categories.create", { name: "All mail", color: "cyan" });
    await A.client.call("categories.setForward", { categoryId: c.id, forward: { addresses: [books], enabled: true } });
    const synced = (await A.category("All mail"))!;
    await forged(A, "category", synced.syncId!, B.imap!.email, A.backend.categorySync.categoryHash(synced.forward)!);
    const f = await A.client.call("filters.save", { name: "Everything", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "subject", op: "contains", value: "e" }], actions: [{ type: "forward", to: [books] }] } });
    const syncedFilter = (await A.store.filters.get(f.id))!;
    await forged(A, "filter", syncedFilter.syncId!, B.imap!.email, "0".repeat(16));
    await A.flush();
    await B.pull();
    const bc = (await B.category("All mail"))!;
    expect((await B.backend.categorySync.unapproved()).filter((u) => u.accountId === B.imap!.id).map((u) => u.kind).sort()).toEqual(["category", "filter"]);
    expect(await B.backend.categorySync.approvedAccounts()).not.toContain(B.imap!.id);
    // no home: the person is asked
    const rules = (await B.client.call("forwards.syncState", {})).rules;
    expect(rules.find((r) => r.kind === "category" && r.id === bc.id)?.unapproved).toContain(B.imap!.id);
  });

  it("a new epoch's seed says only what this Mac approved itself", async () => {
    const { A, B } = await pair({ imapB: true });
    const c = await A.client.call("categories.create", { name: "Invoices", color: "cyan" });
    await A.client.call("categories.setForward", { categoryId: c.id, forward: { addresses: [books], enabled: true } });
    await A.flush();
    await B.pull();
    const allowed = B.backend.categorySync.adapters().find((k) => k.kind === ALLOWED_KIND)!;
    expect(await allowed.localValues!(null)).toEqual([]);
    expect((await A.backend.categorySync.adapters().find((k) => k.kind === ALLOWED_KIND)!.localValues!(null)).length).toBe(1);
    await B.backend.categorySync.approve({ kind: "category", id: (await B.category("Invoices"))!.id });
    expect((await allowed.localValues!(null)).length).toBe(2);
  });

  it("joining asks nothing while the device that approved it forwards; taking it over approves it here", async () => {
    const { A, B } = await pair({ imapB: true });
    const c = await A.client.call("categories.create", { name: "Invoices", color: "cyan" });
    await A.client.call("categories.setForward", { categoryId: c.id, forward: { addresses: [books], enabled: true } });
    await A.flush();
    await B.pull();
    const bc = (await B.category("Invoices"))!;
    // A is Gmail's home: B asks nothing for Gmail; for IMAP, which A doesn't hold, it asks as before
    vi.spyOn(B.backend.forwardHomes, "home").mockImplementation((address) => (address === B.gmail.email ? { self: false, installId: "inst_aaaaaaaa", released: false } as never : null));
    expect((await B.client.call("forwards.syncState", {})).rules.find((r) => r.id === bc.id)?.unapproved).toEqual([B.imap!.id]);
    // the take-over is offered for Gmail, and taking it approves Gmail here (IMAP still asks)
    expect(await B.backend.categorySync.offeredAccounts()).toContain(B.gmail.id);
    // the notice names what the take carries on and to whom (an approval another device wrote proves nothing)
    expect(await B.backend.categorySync.carried(B.gmail.id)).toEqual([{ rule: { kind: "category", id: bc.id }, name: "Invoices", to: [books] }]);
    await B.backend.categorySync.approveTaken(B.gmail.id);
    expect(await B.backend.categorySync.carried(B.gmail.id)).toEqual([]);
    expect(await B.backend.categorySync.unapproved()).toEqual([{ kind: "category", id: bc.id, accountId: B.imap!.id }]);
  });

  it("an update keeps what planned: every rule and account not kept as unapproved is approved here, once, before anything syncs", async () => {
    const { A, B } = await pair({ imapB: true });
    const c = await A.client.call("categories.create", { name: "Invoices", color: "cyan" });
    await A.client.call("categories.setForward", { categoryId: c.id, forward: { addresses: [books], enabled: true } });
    await A.flush();
    await B.pull();
    const bc = (await B.category("Invoices"))!;
    // as the version before kept it: approved for Gmail (by A), waiting for IMAP
    await B.store.syncRecords.state.set("~device", [{ k: "forwardUnapproved", v: JSON.stringify([{ kind: "category", id: bc.id, accountId: B.imap!.id }]) }]);
    const fresh = new CategoriesSync({ store: B.store, sink: () => ({ records: () => B.engine, unrecorded: () => {}, notesUnrecorded: () => false }), uuid: () => crypto.randomUUID(), now: () => NOW, categoriesChanged: async () => {}, categoryDropped: () => {}, rulesChanged: async () => {}, categoryArrived: () => {}, log: () => {} });
    // a standby Mac (another device is Gmail's home) wasn't forwarding it: nothing of Gmail's is kept as approved there
    const homeKept = async (address: string) => (address === B.gmail.email ? { self: false, installId: "inst_aaaaaaaa", released: false } : null);
    const onStandby = new CategoriesSync({ store: B.store, sink: () => ({ records: () => B.engine, unrecorded: () => {}, notesUnrecorded: () => false }), uuid: () => crypto.randomUUID(), now: () => NOW, categoriesChanged: async () => {}, categoryDropped: () => {}, rulesChanged: async () => {}, categoryArrived: () => {}, homeKept, log: () => {} });
    await onStandby.migrateApprovals();
    expect((await onStandby.unapproved()).map((u) => u.accountId).sort()).toEqual([B.gmail.id, B.imap!.id].sort());
    // (as before the update again, on the Mac that forwards it)
    await B.store.syncRecords.state.set("~device", [{ k: "fwd.here.migrated", v: null }, { k: "forwardUnapproved", v: JSON.stringify([{ kind: "category", id: bc.id, accountId: B.imap!.id }]) }]);
    await fresh.migrateApprovals();
    expect(await fresh.unapproved()).toEqual([{ kind: "category", id: bc.id, accountId: B.imap!.id }]);
    // once: a rule that arrives later is never taken for this Mac's
    const d = await A.client.call("categories.create", { name: "Receipts", color: "cyan" });
    await A.client.call("categories.setForward", { categoryId: d.id, forward: { addresses: [books], enabled: true } });
    await A.flush();
    await B.pull();
    await fresh.migrateApprovals();
    const receipts = (await B.category("Receipts"))!.id;
    expect((await fresh.unapproved()).filter((u) => u.id === receipts).length).toBe(2);
  });

  it("a filter for one account asks nothing for the others: it can't match their mail", async () => {
    const { A, B } = await pair({ imapB: true });
    await A.client.call("filters.save", { name: "Gmail invoices", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "account", op: "is", value: A.gmail.id }, { field: "subject", op: "contains", value: "invoice" }], actions: [{ type: "forward", to: [books] }] } });
    await A.flush();
    await B.pull();
    const id = (await B.store.filters.list()).find((f) => f.name === "Gmail invoices")!.id;
    expect((await B.backend.categorySync.unapproved()).filter((u) => u.id === id)).toEqual([{ kind: "filter", id, accountId: B.gmail.id }]);
    // approved here, it's approved and published for Gmail only, and a take-over of IMAP carries none of it (Codex's review)
    expect(await B.backend.categorySync.approve({ kind: "filter", id })).toBe(true);
    const syncId = (await B.store.filters.get(id))!.syncId!;
    expect(await B.engine.current(ALLOWED_KIND, allowedKey({ kind: "filter", syncId }, B.imap!.email))).toBeFalsy();
    expect(await B.engine.current(ALLOWED_KIND, allowedKey({ kind: "filter", syncId }, B.gmail.email))).toBeTruthy();
    expect(await B.backend.categorySync.carried(B.imap!.id)).toEqual([]);
    expect(await B.backend.categorySync.offeredAccounts()).not.toContain(B.imap!.id);
  });

  it("an approval whose write fails grants nothing, and the next try writes it (Codex's review)", async () => {
    const { A, B } = await pair({ imapB: true });
    const c = await A.client.call("categories.create", { name: "Invoices", color: "cyan" });
    await A.client.call("categories.setForward", { categoryId: c.id, forward: { addresses: [books], enabled: true } });
    await A.flush();
    await B.pull();
    const id = (await B.category("Invoices"))!.id;
    const waiting = async () => (await B.backend.categorySync.unapproved()).filter((u) => u.id === id).length;
    expect(await waiting()).toBe(2);
    const set = B.store.syncRecords.state.set.bind(B.store.syncRecords.state);
    const spy = vi.spyOn(B.store.syncRecords.state, "set").mockImplementation(async (scope, edits) => {
      if (edits.some((e) => e.k.startsWith("fwd.here:"))) throw new Error("disk full");
      return set(scope, edits);
    });
    await expect(B.backend.categorySync.approve({ kind: "category", id })).rejects.toThrow("disk full");
    expect(await waiting()).toBe(2);
    spy.mockRestore();
    expect(await B.backend.categorySync.approve({ kind: "category", id })).toBe(true);
    expect(await waiting()).toBe(0);
  });

  it("a save here that leaves another device's forward as it was approves nothing; one that changes it is the person's approval", async () => {
    const { A, B } = await pair({ imapB: true });
    const rule = { match: "all" as const, conditions: [{ field: "subject" as const, op: "contains" as const, value: "invoice" }], actions: [{ type: "forward" as const, to: [books] }] };
    await A.client.call("filters.save", { name: "Invoices", enabled: true, source: "manual", rule });
    await A.flush();
    await B.pull();
    const id = (await B.store.filters.list()).find((f) => f.name === "Invoices")!.id;
    const waiting = async () => (await B.backend.categorySync.unapproved()).filter((u) => u.kind === "filter" && u.id === id).length;
    expect(await waiting()).toBe(2);
    // a rename, and an automatic save (SimilarFilters, a folder follow-up) of the rule as it is
    await B.client.call("filters.save", { id, name: "Bills", enabled: true, source: "manual", rule });
    await B.backend.categorySync.recordedFilters().filters.save({ id, name: "Bills", enabled: true, source: "manual", rule }, NOW);
    expect(await waiting()).toBe(2);
    // the person changes whom it forwards to, here
    await B.client.call("filters.save", { id, name: "Bills", enabled: true, source: "manual", rule: { ...rule, actions: [{ type: "forward" as const, to: [{ name: "", email: "ledger@acct.test" }] }] } });
    expect(await waiting()).toBe(0);
  });
});

describe("plan 321: what a command works out while no engine runs (Decision 7)", () => {
  afterEach(cleanup);
  const rule = (categoryId: number, i: number) => ({ match: "all" as const, conditions: [{ field: "fromDomain" as const, op: "equals" as const, value: `d${i}.example` }], actions: [{ type: "addCategory" as const, categoryId }] });
  function sync(notes: boolean) {
    const store = openStore();
    const unrecorded = vi.fn();
    const categories = new CategoriesSync({ store, sink: () => ({ records: () => null, unrecorded, notesUnrecorded: () => notes }), uuid: () => crypto.randomUUID(), now: () => NOW, categoriesChanged: async () => {}, categoryDropped: () => {}, rulesChanged: async () => {}, categoryArrived: () => {}, log: () => {} });
    return { store, categories, unrecorded, list: vi.spyOn(store.categories, "list") };
  }

  it("a Mac that doesn't sync works none out: its commands never read the names, and still name what they make", async () => {
    const { store, categories, unrecorded, list } = sync(false);
    const c = await categories.recorded.categories.create("Invoices", "cyan");
    await categories.recorded.categories.update(c.id, { name: "Bills" });
    await categories.recorded.categories.reorder([c.id]);
    const [f] = await categories.recorded.filters.saveAll([{ name: "Shop", enabled: true, source: "manual", rule: rule(c.id, 0) }], NOW);
    await categories.recorded.filters.save({ id: f!.id, name: "Shop 2", enabled: true, source: "manual", rule: rule(c.id, 1) }, NOW);
    await categories.recorded.filters.delete(f!.id);
    await categories.recorded.categories.delete(c.id);
    expect(list).not.toHaveBeenCalled();
    expect(unrecorded).not.toHaveBeenCalled();
    expect(c.syncId).toBeTruthy();
    expect(f!.syncId).toBeTruthy();
    expect(await store.categories.list()).toEqual([]);
  });

  it("noted for an engine (a pairing under way): an import's slice of filters reads the names once and notes each", async () => {
    const { categories, unrecorded, list } = sync(true);
    const c = await categories.recorded.categories.create("Invoices", "cyan");
    list.mockClear();
    unrecorded.mockClear();
    const saved = await categories.recorded.filters.saveAll(Array.from({ length: 50 }, (_, i) => ({ name: `F${i}`, enabled: true, source: "manual" as const, rule: rule(c.id, i) })), NOW);
    expect(list).toHaveBeenCalledTimes(1);
    expect(unrecorded).toHaveBeenCalledTimes(50);
    expect(unrecorded.mock.calls.map(([edits]) => edits[0])).toEqual(saved.map((f) => expect.objectContaining({ kind: FILTER_KIND, key: f.syncId, value: expect.objectContaining({ rule: expect.objectContaining({ actions: [{ type: "addCategory", category: c.syncId }] }) }) })));
  });
});
