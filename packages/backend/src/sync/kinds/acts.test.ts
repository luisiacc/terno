/**
 * Plan 320 §6: the person's acts on AI rows between two Macs on one Terno account, one on SQLite and one on IndexedDB, each
 * a real backend whose commands record and apply in remote mode, against the fake share server. Every act on a dated item, a
 * promise, a wait, an item the words brought and a Reply ready card; an item worded differently found by its kind and day;
 * an act waiting for the reader to write its row (and dropped after a week); the newest act winning across two keys; and no
 * reader's own closing or move ever recorded.
 */
import "fake-indexeddb/auto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatHlc, parseHlc } from "@terno/cloud-protocol";
import { dayKeyOf, HANDED, type Account, type PreparedReply } from "@terno/core";
import { IdbMailStore } from "@terno/idb";
import { demoRegistry } from "@terno/mail";
import type { DatedWrite, FollowupWrite, IncomingMessage, ItemIdentity } from "@terno/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "../../backend";
import { updateSettings } from "../../settings";
import { RecordsEngine } from "../engine";
import { FakeShare } from "../testing/fake-share";
import { ACCOUNT, access, shareKeys, yieldTurn } from "../testing/fixtures";
import { ShareTransport, TimeSync } from "../transport";
import { ACT_KIND, itemHash, matchItem, readAct, textHash } from "./acts";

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
const bob = { name: "Bob", email: "bob@people.test" };
const jess = { name: "Jess Okafor", email: "jess@home.test" };

/** how long past its clock the server keeps a record */
const ttl = (r: { hlc: string; expires?: number }) => (r.expires === undefined ? undefined : r.expires - parseHlc(r.hlc)!.wall);

let seq = 0;
function mail(accountId: number, over: Partial<IncomingMessage>): IncomingMessage {
  seq++;
  return {
    accountId, providerMsgId: `p${seq}`, providerThreadId: null, rfcMessageId: `m${seq}@test`, inReplyTo: null, references: [], from: bob, to: [me], cc: [], bcc: [],
    subject: `Subject ${seq}`, date: NOW - DAY + seq * 1000, snippet: "", bodyText: `body ${seq}`, bodyHtml: null, bodyState: "full", listId: null, isRead: false, isStarred: false,
    inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 100, ...over,
  };
}

const item = (over: Partial<DatedWrite> = {}): DatedWrite => ({ kind: "pay", item: 0, text: "Pay the water bill", quote: "due on the 15th", dueDay: "2026-12-15", dueAt: NOW + 8 * DAY, timed: false, dated: true, actAt: NOW + 5 * DAY, ...over });

async function mac(share: FakeShare, keys: Awaited<ReturnType<typeof shareKeys>>, install: string, kind: Kind, clock: () => number) {
  const dir = mkdtempSync(join(tmpdir(), "terno-acts-"));
  const platform = { uuid: () => crypto.randomUUID(), yield: () => new Promise<void>((r) => setImmediate(r)) };
  const idb = kind === "IndexedDB" ? await IdbMailStore.open({ name: crypto.randomUUID(), factory: indexedDB, instantSearch: false, platform }) : undefined;
  const backend = new Backend({ dbPath: join(dir, "m.db"), store: idb, platform: idb ? platform : undefined, version: "t", cipher: plaintextCipher, providers: demoRegistry, autoSync: false, demoAi: true, now: clock, log: () => {} });
  await backend.store.ready;
  await backend.ready;
  const gmail = (await backend.store.accounts.create({ kind: "gmail", email: ANA, displayName: "Ana", color: "brown", now: 0 })).account;
  if (!share.verifyKey) {
    share.epoch = 1;
    share.verifyKey = keys.verifyKey;
  }
  share.devices.set(install, { addedAt: share.now(), seenAt: null });
  const time = new TimeSync();
  const acc = access(share, install);
  const make = () =>
    new RecordsEngine({
      acct: ACCOUNT, installId: install, epoch: share.epoch, keys, store: backend.store.syncRecords, registry: backend.syncKinds, time,
      // the fixture's clock, never the run's date: the server-time offset is learned from it (Astra's review, 8)
      transport: async () => new ShareTransport(acc, time, () => {}, clock),
      heldAccounts: async () => (await backend.store.accounts.list()).map((a) => ({ kind: a.kind, email: a.email })),
      stopped: () => {}, now: clock, yieldTurn, log: () => {},
    });
  let engine = make();
  // the engine Devices would run while paired with syncing on
  const records = vi.spyOn(backend.devices, "records").mockReturnValue(engine);
  /** syncing off (`null`: no engine, as before pairing) or on again with a new engine, as Devices starts one (a restart) */
  const syncing = (on: boolean) => {
    engine.stop();
    if (on) engine = make();
    records.mockReturnValue(on ? engine : null);
  };
  cleanups.push(async () => {
    engine.stop();
    await backend.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  const store = backend.store;
  const flush = async () => {
    await engine.push();
    await vi.waitFor(async () => expect(await store.syncRecords.outbox.count(ACCOUNT)).toBe(0));
  };
  const pull = () => engine.pull();
  const messageId = async (providerMsgId: string) => (await store.debug.snapshot()).messages.find((m) => m.providerMsgId === providerMsgId)!.id;
  const threadOf = async (providerMsgId: string) => (await store.debug.snapshot()).messages.find((m) => m.providerMsgId === providerMsgId)!.threadId;
  const ingest = async (messages: IncomingMessage[]) => void (await backend.ingestSliced(messages, false));
  /** the dated reader's reading of a message, as its worker writes it (then its hook, after the commit) */
  const read = async (providerMsgId: string, rows: DatedWrite[], over: { settled?: { id: number; revision: number }[]; moved?: { id: number; dueDay: string; dueAt: number; timed: boolean; actAt: number; text?: string }[] } = {}) => {
    const id = await messageId(providerMsgId);
    await store.dated.marks.queueScan([id], clock());
    const threadId = await threadOf(providerMsgId);
    expect(await backend.publication.finish(id, rows, new AbortController().signal, () => store.dated.finish({ messageId: id, threadId, fromScan: true, rows, settled: over.settled ?? [], moved: over.moved, now: clock(), model: "m", provider: "p", promptVersion: 1, clearGeneration: store.dated.clearGeneration() }))).toBe("written");
  };
  /** a message's dated items in any state, by their place */
  const items = async (providerMsgId: string) => {
    const ids = (await store.today.identities({ messageIds: [await messageId(providerMsgId)] })).filter((i) => i.source === "dated").sort((a, b) => a.item - b.item);
    return Promise.all(ids.map(async (i) => (await store.dated.get(i.id))!));
  };
  const acts = async () => (await store.syncRecords.listByKind(ACCOUNT, ACT_KIND, null, 100)).filter((r) => r.threadId !== null || r.anchors);
  return {
    backend, store, gmail, flush, pull, ingest, read, items, messageId, threadOf, acts, syncing,
    get engine() {
      return engine;
    },
  };
}

async function pair(clock = () => NOW, o: { pulled?: boolean } = {}) {
  const share = new FakeShare();
  share.now = clock;
  const keys = await shareKeys();
  const A = await mac(share, keys, "inst_aaaaaaaa", "SQL", clock);
  const B = await mac(share, keys, "inst_bbbbbbbb", "IndexedDB", clock);
  if (o.pulled !== false) {
    await A.engine.pull();
    await B.engine.pull();
  }
  return { share, keys, A, B };
}

type Mac = Awaited<ReturnType<typeof mac>>;
const both = async (A: Mac, B: Mac, make: (account: Account) => IncomingMessage[]) => {
  await A.ingest(make(A.gmail));
  await B.ingest(make(B.gmail));
};
const seen = (r: { id: number; revision: number }) => ({ source: "dated" as const, id: r.id, revision: r.revision });

describe("plan 320 §6: the person's acts on AI rows between a SQLite Mac and an IndexedDB one", () => {
  it("Done, Later, Change…, its Undo, the Done's Undo (Reopen) and Remove on a dated item travel both ways through What matters' own commands", async () => {
    const { share, A, B } = await pair();
    await both(A, B, (a) => [mail(a.id, { providerMsgId: "D1", providerThreadId: "TD1" })]);
    const rows = [item(), item({ item: 1, kind: "respond", text: "Send Bob the form", dueDay: "2026-12-12", dueAt: NOW + 5 * DAY })];
    await A.read("D1", rows);
    await B.read("D1", rows);
    let [a0, a1] = await A.items("D1");
    const { undoId: done } = await A.backend.today.act([seen(a0!)], "done");
    await A.flush();
    await B.pull();
    let [b0, b1] = await B.items("D1");
    expect(b0).toMatchObject({ state: "done", closedReason: "user" });
    // applied in remote mode: nothing comes back
    expect(await B.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
    // Later on the other Mac
    await B.backend.today.act([seen(b1!)], "later", NOW + 2 * DAY);
    await B.flush();
    await A.pull();
    [a0, a1] = await A.items("D1");
    expect(a1).toMatchObject({ state: "open", deferredUntil: NOW + 2 * DAY });
    // Change… (its own day; Later cleared), then its Undo: the mail's day back
    const { undoId: changed } = await A.backend.today.schedule(seen(a1!), { day: "2026-12-20", time: null });
    await A.flush();
    await B.pull();
    [b0, b1] = await B.items("D1");
    expect(b1).toMatchObject({ dueDay: "2026-12-20", deferredUntil: null, changedAt: NOW });
    await A.backend.today.undoSchedule(changed);
    await A.flush();
    await B.pull();
    [b0, b1] = await B.items("D1");
    expect(b1).toMatchObject({ dueDay: "2026-12-12", changedAt: null, deferredUntil: NOW + 2 * DAY });
    // the Done's Undo reopens it there too
    await A.backend.today.undoAct(done!);
    await A.flush();
    await B.pull();
    [b0] = await B.items("D1");
    expect(b0).toMatchObject({ state: "open", closedReason: null });
    await B.backend.today.act([seen(b0!)], "dismiss");
    await B.flush();
    await A.pull();
    expect((await A.items("D1"))[0]).toMatchObject({ state: "dismissed", closedReason: "user" });
    // each act expires 120 days after its last write
    expect(share.ofKind(ACT_KIND).every((r) => ttl(r) === 120 * DAY)).toBe(true);
    expect(await A.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
  });

  it("a promise of yours, a wait, an item your words brought and Reply ready", async () => {
    const { A, B } = await pair();
    // a promise of yours and a wait, read from the same sent message
    await both(A, B, (a) => [mail(a.id, { providerMsgId: "S1", providerThreadId: "TS1", from: me, to: [bob], isSent: true, isRead: true, inInbox: false })]);
    for (const m of [A, B]) {
      const id = await m.messageId("S1");
      await m.store.followups.marks.queueScan([id], NOW);
      await m.store.followups.finish({ messageId: id, threadId: await m.threadOf("S1"), fromScan: true, rows: [
        { kind: "promise", item: 0, text: "send the contract", quote: "I'll send the contract", personName: bob.name, personEmail: bob.email, dueAt: NOW + DAY, dated: true },
        { kind: "awaiting", item: 100, text: "", quote: null, personName: bob.name, personEmail: bob.email, dueAt: NOW + 3 * DAY, dated: false },
      ], kept: [], now: NOW, model: "m", provider: "p", promptVersion: 1, clearGeneration: m.store.followups.clearGeneration() });
      await m.backend.aiActs.extracted([id]);
    }
    const rowsOf = async (m: Mac) => {
      const ids = (await m.store.today.identities({ messageIds: [await m.messageId("S1")] })).sort((x, y) => x.item - y.item);
      return Promise.all(ids.map(async (i) => (await m.store.followups.get(i.id))!));
    };
    const [promise, wait] = await rowsOf(A);
    const { undoId } = await A.backend.today.act([{ source: "promise", id: promise!.id, revision: promise!.revision }], "done");
    await A.backend.followups.act(wait!.id, wait!.revision, "later", NOW + 6 * DAY);
    await A.flush();
    await B.pull();
    expect(await rowsOf(B)).toEqual([expect.objectContaining({ kind: "promise", state: "done", closedReason: "user" }), expect.objectContaining({ kind: "awaiting", state: "open", dueAt: NOW + 6 * DAY })]);
    await A.backend.today.undoAct(undoId!);
    await A.flush();
    await B.pull();
    expect((await rowsOf(B))[0]).toMatchObject({ state: "open", closedReason: null });

    // an item the words brought
    await both(A, B, (a) => [mail(a.id, { providerMsgId: "W1", providerThreadId: "TW1" })]);
    for (const m of [A, B]) {
      const id = await m.messageId("W1");
      await m.store.whatMatters.wanted.marks.add({ messageId: id, threadId: await m.threadOf("W1"), arrivedAt: NOW - DAY, source: "live" }, NOW);
      await m.store.whatMatters.wanted.finish({ messageId: id, threadId: await m.threadOf("W1"), senderKey: "bob@people.test", arrivedAt: NOW - DAY, rows: [{ kind: "event", text: "Spin class", quote: "Spin at 6", dueDay: "2026-12-09", dueAt: NOW + 2 * DAY, timed: true, dated: true, actAt: NOW + DAY, rules: ["r1"] }], now: NOW, model: "m", provider: "p", promptVersion: 1, fromLook: false, revision: 0 });
      await m.backend.aiActs.extracted([id]);
    }
    const [wa] = await A.store.whatMatters.wanted.ofThread(await A.threadOf("W1"));
    await A.backend.today.act([{ source: "dated", id: -wa!.id, revision: wa!.revision }], "dismiss");
    await A.flush();
    await B.pull();
    const [wb] = await B.store.today.identities({ messageIds: [await B.messageId("W1")] });
    expect(await B.store.whatMatters.wanted.get(wb!.id)).toMatchObject({ state: "dismissed", closedReason: "user" });

    // Reply ready: dismissed on one Mac, its card goes on the other (the card for the same message)
    await both(A, B, (a) => [mail(a.id, { providerMsgId: "R1", providerThreadId: "TR1" })]);
    const card = async (m: Mac) => {
      const thread = await m.threadOf("R1");
      const stamp = (await m.store.aiSummaries.sources(thread))!.stamp;
      await m.store.replies.finish({ rowId: `row-${m === A ? "a" : "b"}`, expect: null, threadId: thread, sourceStamp: stamp, generationKey: "k", answeringMessageId: await m.messageId("R1"), state: "ready", body: "Sure", used: null, checks: null, to: [], cc: [], model: "m", provider: "p", promptVersion: 1, generatedAt: NOW, clearGeneration: m.store.replies.clearGeneration(), answers: [] });
      return (await m.store.replies.get(thread))!;
    };
    const ca = await card(A);
    await card(B);
    expect(await A.backend.replies.act({ threadId: ca.threadId, rowId: ca.rowId, revision: ca.revision, action: "dismiss", to: [], cc: [], timezone: "UTC" })).toMatchObject({ state: "dismissed" });
    await A.flush();
    await B.pull();
    expect(await B.store.replies.get(await B.threadOf("R1"))).toMatchObject({ state: "dismissed" });
    expect(await B.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
  });

  it("Hand to…: a confirmed forward's items close as handed to whom it went on the other Mac too", async () => {
    const { A, B } = await pair();
    await both(A, B, (a) => [mail(a.id, { providerMsgId: "H1", providerThreadId: "TH1" })]);
    await A.read("H1", [item()]);
    await B.read("H1", [item()]);
    const [a0] = await A.items("H1");
    const source = await A.messageId("H1");
    const d = (await A.store.drafts.save({ accountId: A.gmail.id, mode: "forward", threadId: a0!.threadId, forwardOfMessageId: source, to: [jess], cc: [], subject: "Fwd", bodyText: "x", handoff: { items: [{ source: "dated", id: a0!.id, revision: a0!.revision, named: true }] } }, NOW))!;
    const q = await A.store.compose.queueSend({ accountId: A.gmail.id, to: [jess], cc: [], bcc: [], subject: "Fwd", bodyText: "x", draftId: d.id, draftGeneration: d.generation!, draftRevision: d.revision, recordReply: false, now: NOW });
    await A.store.ops.claimReady(NOW, 20);
    // as the send worker does: the records made before the commit, written in it
    const op = (await A.store.ops.get(q.opId))!;
    expect((await A.store.ops.complete(q.opId, { providerMsgId: "fwd-1" }, NOW, { handed: await A.backend.aiActs.handedMaker(op.target_json) })).handed).toBe(true);
    await A.flush();
    await B.pull();
    expect((await B.items("H1"))[0]).toMatchObject({ state: "done", closedReason: HANDED, handedTo: jess });
  });

  it("an item worded differently on each Mac is found by its kind and due day; two of that kind and day here take nothing", async () => {
    const { A, B } = await pair();
    await both(A, B, (a) => [mail(a.id, { providerMsgId: "F1", providerThreadId: "TF1" }), mail(a.id, { providerMsgId: "F2", providerThreadId: "TF2" })]);
    await A.read("F1", [item()]);
    await B.read("F1", [item({ text: "Pay water bill by the 15th" })]);
    await A.read("F2", [item()]);
    // B read two bills for that day: which one A meant can't be told
    await B.read("F2", [item({ text: "Pay the gas bill" }), item({ item: 1, text: "Pay the phone bill" })]);
    await A.backend.today.act([seen((await A.items("F1"))[0]!)], "done");
    await A.backend.today.act([seen((await A.items("F2"))[0]!)], "done");
    await A.flush();
    await B.pull();
    expect((await B.items("F1"))[0]).toMatchObject({ state: "done" });
    expect((await B.items("F2")).map((r) => r.state)).toEqual(["open", "open"]);
  });

  it("plan 488: a feed read while Done lands only sees the other request from the same message", async () => {
    const { A, B } = await pair();
    await updateSettings(B.store, { ai: { provider: "fake", model: "demo" }, followups: { enabled: false }, today: { show: true } });
    await both(A, B, (a) => [mail(a.id, { providerMsgId: "late", providerThreadId: "Tlate" })]);
    const due = { actAt: NOW, dueAt: NOW + 3600_000, dueDay: dayKeyOf(NOW) };
    const rows = [item(due), item({ ...due, item: 1, text: "Renew the passport", kind: "renew" })];
    await A.read("late", rows);
    await A.backend.today.act([seen((await A.items("late"))[0]!)], "done");
    await A.flush();
    await B.pull();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const extract = B.backend.aiActs.extracted.bind(B.backend.aiActs);
    const landing = vi.spyOn(B.backend.aiActs, "extracted").mockImplementationOnce(async (ids) => { await gate; await extract(ids); });
    const id = await B.messageId("late");
    const threadId = await B.threadOf("late");
    expect((await B.backend.today.list([])).counts.today).toBe(0);
    const writing = B.read("late", rows);
    await vi.waitFor(() => expect(landing).toHaveBeenCalled());
    const read = vi.spyOn(B.backend.publication, "read");
    const active = vi.spyOn(B.store.dated, "active");
    const feed = B.backend.today.list([]);
    const notice = B.backend.today.noticeVerdict([{ id, threadId }]);
    try {
      await vi.waitFor(() => expect(read).toHaveBeenCalled());
      expect(active).not.toHaveBeenCalled();
    } finally {
      release();
      await writing;
    }
    expect((await notice)?.counted).toEqual(new Set([id]));
    const list = await feed;
    expect(list.sections.flatMap((s) => s.items.map((r) => r.why.text))).toEqual(["Renew the passport"]);
    expect(list.counts.today).toBe(1);
    expect((await B.items("late")).map((r) => r.state)).toEqual(["done", "open"]);
  });

  it("plan 488: a look during a due promise's commit never announces it or deadlocks its waiting Done", async () => {
    const { A, B } = await pair();
    await updateSettings(B.store, { ai: { provider: "fake", model: "demo" }, followups: { enabled: true } });
    await B.backend.followups.start({ checks: false });
    await both(A, B, (a) => [mail(a.id, { providerMsgId: "due", providerThreadId: "Tdue", from: me, to: [bob], isSent: true, isRead: true, inInbox: false })]);
    const write = async (m: Mac) => {
      const id = await m.messageId("due");
      const threadId = await m.threadOf("due");
      await m.store.followups.marks.queueScan([id], NOW);
      const rows: FollowupWrite[] = [{ kind: "promise", item: 0, text: "send the contract", quote: "I'll send the contract", personName: bob.name, personEmail: bob.email, dueAt: NOW - 1000, dated: true, timed: true }];
      return m.backend.publication.finish(id, rows, new AbortController().signal, () => m.store.followups.finish({ messageId: id, threadId, fromScan: false, rows, kept: [], now: NOW, model: "m", provider: "p", promptVersion: 1, clearGeneration: m.store.followups.clearGeneration() }));
    };
    await write(A);
    const [row] = await A.store.followups.active();
    await A.backend.today.act([{ source: "promise", id: row!.id, revision: row!.revision }], "done");
    await A.flush();
    await B.pull();
    const claim = vi.spyOn(B.store.followups, "claimNotice");
    const extract = B.backend.aiActs.extracted.bind(B.backend.aiActs);
    let look: ReturnType<typeof B.backend.followups.look> | undefined;
    vi.spyOn(B.backend.aiActs, "extracted").mockImplementationOnce(async (ids) => {
      look = B.backend.followups.look();
      await yieldTurn();
      return extract(ids);
    });
    expect(await write(B)).toBe("written");
    expect(await look).toEqual({ rows: [] });
    expect(claim).not.toHaveBeenCalled();
    expect(await B.store.followups.active()).toEqual([]);
  });

  it("an act waits for the reader to write its row there and lands then, while it lives: a week on still, never past 120 days", async () => {
    let clock = NOW;
    const { A, B } = await pair(() => clock);
    await both(A, B, (a) => [mail(a.id, { providerMsgId: "L1", providerThreadId: "TL1" }), mail(a.id, { providerMsgId: "L2", providerThreadId: "TL2" }), mail(a.id, { providerMsgId: "L3", providerThreadId: "TL3" })]);
    await A.read("L1", [item()]);
    await A.read("L2", [item({ text: "Renew the passport", kind: "renew" })]);
    await A.read("L3", [item({ text: "Answer the dentist", kind: "respond" })]);
    await A.backend.today.act([seen((await A.items("L1"))[0]!)], "done");
    await A.backend.today.act([seen((await A.items("L2"))[0]!)], "later", NOW + 30 * DAY);
    await A.backend.today.act([seen((await A.items("L3"))[0]!)], "done");
    await A.flush();
    await B.pull();
    // B hasn't read any yet: they wait, by their message's key
    expect((await B.store.syncRecords.waiting(ACCOUNT, ["L1", "L2", "L3"])).map((r) => r.kind)).toEqual([ACT_KIND, ACT_KIND, ACT_KIND]);
    await B.read("L1", [item()]);
    expect((await B.items("L1"))[0]).toMatchObject({ state: "done" });
    expect((await B.store.syncRecords.waiting(ACCOUNT, ["L1"])).length).toBe(0);
    // plan 420 (revision 7): eight days on (a new phone reads its backlog over days), the reader writes the other: it lands
    clock = NOW + 8 * DAY;
    await B.read("L2", [item({ text: "Renew the passport", kind: "renew" })]);
    expect((await B.items("L2"))[0]).toMatchObject({ state: "open", deferredUntil: NOW + 30 * DAY });
    // the shared prune (30 days, 10,000) never takes a waiting act; past its 120 days it lands nowhere, and its own prune takes it
    clock = NOW + 121 * DAY;
    await B.store.syncRecords.pruneWaiting(ACCOUNT, { now: clock, max: 0, limit: 100 });
    expect((await B.store.syncRecords.waiting(ACCOUNT, ["L3"])).length).toBe(1);
    await B.read("L3", [item({ text: "Answer the dentist", kind: "respond" })]);
    expect((await B.items("L3"))[0]).toMatchObject({ state: "open" });
    await B.backend.threadSync.prune();
    expect(await B.store.syncRecords.waiting(ACCOUNT, ["L3"])).toEqual([]);
  });

  it("the newest act wins across devices and keys: Done on one, Later on the other later, pushed in either order", async () => {
    let clock = NOW;
    const { A, B } = await pair(() => clock);
    await both(A, B, (a) => [mail(a.id, { providerMsgId: "N1", providerThreadId: "TN1" })]);
    // worded differently: two keys for one item
    await A.read("N1", [item()]);
    await B.read("N1", [item({ text: "Pay the water bill (due 15th)" })]);
    clock += 1000;
    await A.backend.today.act([seen((await A.items("N1"))[0]!)], "done");
    clock += 1000;
    await B.backend.today.act([seen((await B.items("N1"))[0]!)], "later", NOW + 4 * DAY);
    // the newer pushed first, then the older
    await B.flush();
    await A.flush();
    await A.pull();
    await B.pull();
    for (const m of [A, B]) expect((await m.items("N1"))[0]).toMatchObject({ state: "open", deferredUntil: NOW + 4 * DAY });
    // then Done on A, later still: it wins on B, whose own Later is older
    clock += 1000;
    await A.backend.today.act([seen((await A.items("N1"))[0]!)], "done");
    await A.flush();
    await B.pull();
    expect((await B.items("N1"))[0]).toMatchObject({ state: "done", closedReason: "user" });
  });

  it("the reader's own closings and moves are never recorded; neither is its reading", async () => {
    const { A } = await pair();
    await A.ingest([mail(A.gmail.id, { providerMsgId: "M1", providerThreadId: "TM1", rfcMessageId: "m1@x" }), mail(A.gmail.id, { providerMsgId: "M2", providerThreadId: "TM1", rfcMessageId: "m2@x", inReplyTo: "m1@x", date: NOW - 1000 })]);
    await A.read("M1", [item(), item({ item: 1, kind: "respond", text: "Send Bob the form" })]);
    const [r0, r1] = await A.items("M1");
    // a later mail settles one and moves the other
    await A.read("M2", [], { settled: [{ id: r0!.id, revision: r0!.revision }], moved: [{ id: r1!.id, dueDay: "2026-12-22", dueAt: NOW + 15 * DAY, timed: false, actAt: NOW + 12 * DAY }] });
    const [s0, s1] = await A.items("M1");
    expect(s0!.state).toBe("settled");
    expect(s1!.dueDay).toBe("2026-12-22");
    expect(await A.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
    expect(await A.acts()).toEqual([]);
  });
});

describe("plan 320 §6, the final review", () => {
  /** a Reply ready card for a message, as its worker writes it (`replaces`: the card it takes the place of) */
  const card = async (m: Mac, providerMsgId: string, rowId: string, replaces?: PreparedReply) => {
    const thread = await m.threadOf(providerMsgId);
    const stamp = (await m.store.aiSummaries.sources(thread))!.stamp;
    await m.store.replies.finish({ rowId, expect: replaces ? { rowId: replaces.rowId, revision: replaces.revision } : null, threadId: thread, sourceStamp: stamp, generationKey: "k", answeringMessageId: await m.messageId(providerMsgId), state: "ready", body: "Sure", used: null, checks: null, to: [], cc: [], model: "m", provider: "p", promptVersion: 1, generatedAt: NOW, clearGeneration: m.store.replies.clearGeneration(), answers: [] });
    return (await m.store.replies.get(thread))!;
  };
  /** the person's Use, as Reply ready's own transition records it (its other checks are the drafting key's) */
  const uses = async (m: Mac, row: PreparedReply) => {
    const sync = await m.backend.aiActs.reply(row.answeringMessageId, "used");
    expect(await m.store.replies.transition(row.threadId, { rowId: row.rowId, state: row.state, revision: row.revision }, "used", sync)).not.toBeNull();
    m.backend.aiActs.written(sync);
  };

  it("A6: two wanted items of one message with the same words are two keys (day, kind and quote): dismissing one never takes the other", async () => {
    const { A, B } = await pair();
    await both(A, B, (a) => [mail(a.id, { providerMsgId: "W2", providerThreadId: "TW2" })]);
    for (const m of [A, B]) {
      const id = await m.messageId("W2");
      await m.store.whatMatters.wanted.marks.add({ messageId: id, threadId: await m.threadOf("W2"), arrivedAt: NOW - DAY, source: "live" }, NOW);
      await m.store.whatMatters.wanted.finish({ messageId: id, threadId: await m.threadOf("W2"), senderKey: "bob@people.test", arrivedAt: NOW - DAY, rows: [
        { kind: "event", text: "Spin class", quote: "Spin on the 9th", dueDay: "2026-12-09", dueAt: NOW + 2 * DAY, timed: false, dated: true, actAt: NOW + DAY, rules: ["r1"] },
        { kind: "event", text: "Spin class", quote: "and again on the 16th", dueDay: "2026-12-16", dueAt: NOW + 9 * DAY, timed: false, dated: true, actAt: NOW + 8 * DAY, rules: ["r1"] },
      ], now: NOW, model: "m", provider: "p", promptVersion: 1, fromLook: false, revision: 0 });
      await m.backend.aiActs.extracted([id]);
    }
    // every state (a thread's list is its open ones)
    const byDay = async (m: Mac) => new Map(await Promise.all((await m.store.today.identities({ messageIds: [await m.messageId("W2")] })).map(async (i) => [i.day, (await m.store.whatMatters.wanted.get(i.id))!] as const)));
    const sixteenth = (await byDay(A)).get("2026-12-16")!;
    await A.backend.today.act([{ source: "dated", id: -sixteenth.id, revision: sixteenth.revision }], "dismiss");
    await A.flush();
    expect(new Set((await A.acts()).map((r) => r.key)).size).toBe(1);
    await B.pull();
    const b = await byDay(B);
    expect(b.get("2026-12-16")).toMatchObject({ state: "dismissed" });
    expect(b.get("2026-12-09")).toMatchObject({ state: "open" });
  });

  it("A9: Use on one Mac and Dismiss on the other at once end the same on both, the newer winning", async () => {
    let clock = NOW;
    const { A, B } = await pair(() => clock);
    await both(A, B, (a) => [mail(a.id, { providerMsgId: "R2", providerThreadId: "TR2" })]);
    const ca = await card(A, "R2", "row-a");
    const cb = await card(B, "R2", "row-b");
    clock += 1000;
    expect(await A.backend.replies.act({ threadId: ca.threadId, rowId: ca.rowId, revision: ca.revision, action: "dismiss", to: [], cc: [], timezone: "UTC" })).toMatchObject({ state: "dismissed" });
    clock += 1000;
    await uses(B, cb);
    await A.flush();
    await B.flush();
    await A.pull();
    await B.pull();
    expect(await A.store.replies.get(ca.threadId)).toMatchObject({ state: "used" });
    expect(await B.store.replies.get(cb.threadId)).toMatchObject({ state: "used" });
  });

  it("A10: an act lands only on the card it verified; one that replaced it meanwhile is left ready, and the act waits", async () => {
    const { A, B } = await pair();
    await both(A, B, (a) => [mail(a.id, { providerMsgId: "R3", providerThreadId: "TR3", rfcMessageId: "r3@x" }), mail(a.id, { providerMsgId: "R4", providerThreadId: "TR3", rfcMessageId: "r4@x", inReplyTo: "r3@x" })]);
    const ca = await card(A, "R3", "row-a");
    await card(B, "R3", "row-b");
    await A.backend.replies.act({ threadId: ca.threadId, rowId: ca.rowId, revision: ca.revision, action: "dismiss", to: [], cc: [], timezone: "UTC" });
    await A.flush();
    // as B applies it, its worker writes a card for the newer message in the old one's place
    const get = B.store.replies.get.bind(B.store.replies);
    vi.spyOn(B.store.replies, "get").mockImplementationOnce(async (threadId) => {
      const seen = (await get(threadId))!;
      await card(B, "R4", "row-b2", seen);
      return seen;
    });
    await B.pull();
    expect(await B.store.replies.get(await B.threadOf("R3"))).toMatchObject({ rowId: "row-b2", state: "ready" });
    expect((await B.store.syncRecords.waiting(ACCOUNT, ["R3"])).map((r) => r.kind)).toEqual([ACT_KIND]);
  });

  it("A12: a timed Change… lands at its instant, whatever day the other Mac's zone called it", async () => {
    const { B } = await pair();
    await B.ingest([mail(B.gmail.id, { providerMsgId: "Z1", providerThreadId: "TZ1" })]);
    await B.read("Z1", [item()]);
    const [id] = await B.store.today.identities({ messageIds: [await B.messageId("Z1")] });
    const instant = new Date(2026, 11, 20, 0, 30).getTime();
    // made where it was still the 19th
    await B.backend.today.applySyncedAct(async () => ({ item: id!, value: { src: "dated", kind: "pay", day: "2026-12-15", at: NOW, state: "open", until: null, sched: { day: "2026-12-19", at: instant, timed: true, changedAt: NOW } } }));
    expect((await B.items("Z1"))[0]).toMatchObject({ dueAt: instant, dueDay: "2026-12-20", timed: true, changedAt: NOW });
  });

  it("G6: a Change… then a Later after its moment passed still lands: a synced day is placed as when it was made, never checked against the later act's time", async () => {
    let clock = NOW;
    const { A, B } = await pair(() => clock);
    await both(A, B, (a) => [mail(a.id, { providerMsgId: "G1", providerThreadId: "TG1" })]);
    await A.read("G1", [item()]);
    await B.read("G1", [item()]);
    const at = NOW + 3_600_000;
    const d = new Date(at);
    await A.backend.today.schedule(seen((await A.items("G1"))[0]!), { day: dayKeyOf(at), time: `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` });
    clock = NOW + 2 * 3_600_000;
    await A.backend.today.act([seen((await A.items("G1"))[0]!)], "later", NOW + 3 * DAY);
    await A.flush();
    await B.pull();
    expect((await B.items("G1"))[0]).toMatchObject({ dueAt: at, timed: true, changedAt: NOW, deferredUntil: NOW + 3 * DAY });
  });

  it("G7: reopening a promise reopens the request its Done settled as answered there too, even where that request was read otherwise (its own record finds nothing)", async () => {
    const { A, B } = await pair();
    await both(A, B, (a) => [
      mail(a.id, { providerMsgId: "Q1", providerThreadId: "TQ1", rfcMessageId: "q1@x" }),
      mail(a.id, { providerMsgId: "Q2", providerThreadId: "TQ1", rfcMessageId: "q2@x", inReplyTo: "q1@x", references: ["q1@x"], from: me, to: [bob], isSent: true, isRead: true, inInbox: false, gmailLabels: ["SENT"], date: NOW - 1000 }),
    ]);
    const request = async (m: Mac) => (await m.items("Q1"))[0]!;
    for (const m of [A, B]) {
      // B read the request in its own words and day: the Undo's record of it names nothing there
      await m.read("Q1", [m === A ? item({ kind: "respond", text: "Send Bob the signed form" }) : item({ kind: "respond", text: "Get the signed form to Bob", dueDay: "2026-12-13", dueAt: NOW + 6 * DAY })]);
      const asked = await request(m);
      const id = await m.messageId("Q2");
      await m.store.followups.marks.queueScan([id], NOW);
      await m.store.followups.finish({ messageId: id, threadId: await m.threadOf("Q2"), fromScan: true, rows: [{ kind: "promise", item: 0, text: "send the signed form", quote: "I'll send it", personName: bob.name, personEmail: bob.email, dueAt: NOW + DAY, dated: true }], kept: [], verdicts: [{ request: { id: asked.id, revision: asked.revision }, verdict: "promise", item: 0 }], now: NOW, model: "m", provider: "p", promptVersion: 1, clearGeneration: m.store.followups.clearGeneration() });
      await m.backend.aiActs.extracted([id]);
    }
    const promiseOf = async (m: Mac) => (await m.store.followups.ofThread(await m.threadOf("Q2"))).find((p) => p.kind === "promise")!;
    const p = await promiseOf(A);
    expect(p.answers).toBe((await request(A)).id);
    const { undoId } = await A.backend.today.act([{ source: "promise", id: p.id, revision: p.revision }], "done");
    await A.flush();
    await B.pull();
    expect(await request(B)).toMatchObject({ state: "settled" });
    await A.backend.today.undoAct(undoId!);
    expect(await request(A)).toMatchObject({ state: "open" });
    await A.flush();
    await B.pull();
    expect(await promiseOf(B)).toMatchObject({ state: "open" });
    expect(await request(B)).toMatchObject({ state: "open", closedReason: null });
  });

  it("G7: acts waiting for one item land newest first, whatever order their keys have", async () => {
    let clock = NOW;
    const { share, keys, A, B } = await pair(() => clock);
    const C = await mac(share, keys, "inst_cccccccc", "SQL", () => clock);
    await C.engine.pull();
    for (const m of [A, B, C]) await m.ingest([mail(m.gmail.id, { providerMsgId: "K1", providerThreadId: "TK1" })]);
    // worded differently on A and B: two keys; the older act goes under the key that sorts first
    const words = ["Pay the water bill", "Pay water bill by the 15th"];
    await A.read("K1", [item({ text: words[0] })]);
    await B.read("K1", [item({ text: words[1] })]);
    const [first, second] = textHash(words[0]!) < textHash(words[1]!) ? [A, B] : [B, A];
    clock += 1000;
    await first.backend.today.act([seen((await first.items("K1"))[0]!)], "done");
    clock += 1000;
    await second.backend.today.act([seen((await second.items("K1"))[0]!)], "later", NOW + 4 * DAY);
    await first.flush();
    await second.flush();
    await C.pull();
    const waiting = await C.store.syncRecords.waiting(ACCOUNT, ["K1"]);
    expect(waiting).toHaveLength(2);
    const applied: string[] = [];
    const apply = C.backend.today.applySyncedAct.bind(C.backend.today);
    vi.spyOn(C.backend.today, "applySyncedAct").mockImplementation(async (find) =>
      apply(async () => {
        const act = await find();
        if (act) applied.push(act.value.state);
        return act;
      }),
    );
    await C.read("K1", [item({ text: "Pay the bill for water" })]);
    expect(applied[0]).toBe("open");
    expect((await C.items("K1"))[0]).toMatchObject({ state: "open", deferredUntil: NOW + 4 * DAY });
  });
});

describe("plan 420: what was decided before syncing (or while it was off) reaches the other devices", () => {
  /** the act kind's past decisions, as the engine reads them */
  const pastOf = (m: Mac) => m.backend.syncKinds.get(ACT_KIND)!.past!;
  /** a promise of yours read from a sent message, as the follow-ups reader writes it */
  const promise = async (m: Mac, providerMsgId: string) => {
    const id = await m.messageId(providerMsgId);
    await m.store.followups.marks.queueScan([id], NOW);
    await m.store.followups.finish({ messageId: id, threadId: await m.threadOf(providerMsgId), fromScan: true, rows: [{ kind: "promise", item: 0, text: "send the contract", quote: "I'll send the contract", personName: bob.name, personEmail: bob.email, dueAt: NOW + DAY, dated: true }], kept: [], now: NOW, model: "m", provider: "p", promptVersion: 1, clearGeneration: m.store.followups.clearGeneration() });
    await m.backend.aiActs.extracted([id]);
    return (await m.store.followups.ofThread(await m.threadOf(providerMsgId)))[0]!;
  };

  it("Done, Remove and a promise's Done made before syncing reach the other Mac finished, each at the time it was made", async () => {
    let clock = NOW;
    const { share, A, B } = await pair(() => clock, { pulled: false });
    A.syncing(false);
    B.syncing(false);
    await both(A, B, (a) => [mail(a.id, { providerMsgId: "P1", providerThreadId: "TP1" }), mail(a.id, { providerMsgId: "S1", providerThreadId: "TS1", from: me, to: [bob], isSent: true, isRead: true, inInbox: false })]);
    const rows = [item(), item({ item: 1, kind: "respond", text: "Send Bob the form", dueDay: "2026-12-12", dueAt: NOW + 5 * DAY })];
    await A.read("P1", rows);
    await B.read("P1", rows);
    const [pa, pb] = [await promise(A, "S1"), await promise(B, "S1")];
    const [a0, a1] = await A.items("P1");
    await A.backend.today.act([seen(a0!)], "done");
    clock = NOW + 1000;
    await A.backend.today.act([seen(a1!)], "dismiss");
    await A.backend.today.act([{ source: "promise", id: pa.id, revision: pa.revision }], "done");
    // ten days on, syncing starts (the phone added today)
    clock = NOW + 10 * DAY;
    A.syncing(true);
    B.syncing(true);
    await A.pull();
    await A.flush();
    await B.pull();
    expect((await B.items("P1")).map((r) => [r.state, r.closedReason])).toEqual([["done", "user"], ["dismissed", "user"]]);
    expect(await B.store.followups.get(pb.id)).toMatchObject({ state: "done", closedReason: "user" });
    // at their own clocks: a newer act anywhere wins them, and they expire 120 days from when they were made
    expect(share.ofKind(ACT_KIND).map((r) => parseHlc(r.hlc)!.wall).sort()).toEqual([NOW, NOW + 1000, NOW + 1000]);
    expect(share.ofKind(ACT_KIND).every((r) => ttl(r) === 120 * DAY)).toBe(true);
    // what B applied is already the account's: nothing goes back
    expect(await B.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
  });

  it("a past act never reopens or closes over a newer decision, in either order; a recorded Later newer than a past Done wins", async () => {
    let clock = NOW;
    const { A, B } = await pair(() => clock, { pulled: false });
    A.syncing(false);
    B.syncing(false);
    const ids = ["O1", "O2", "O3"];
    await both(A, B, (a) => ids.map((id) => mail(a.id, { providerMsgId: id, providerThreadId: `T${id}` })));
    // worded differently on each Mac: each item is two keys
    for (const id of ids) {
      await A.read(id, [item()]);
      await B.read(id, [item({ text: "Pay water bill by the 15th" })]);
    }
    const one = async (m: Mac, id: string) => seen((await m.items(id))[0]!);
    // O1: A's Done, then B's Remove; O2: B's Done, then A's Remove; O3: A's Done, then B's Later (recorded, syncing on)
    await A.backend.today.act([await one(A, "O1")], "done");
    await A.backend.today.act([await one(A, "O3")], "done");
    clock = NOW + 1000;
    await B.backend.today.act([await one(B, "O1")], "dismiss");
    clock = NOW + 2000;
    await B.backend.today.act([await one(B, "O2")], "done");
    clock = NOW + 3000;
    await A.backend.today.act([await one(A, "O2")], "dismiss");
    clock = NOW + 4000;
    B.syncing(true);
    await B.backend.today.act([await one(B, "O3")], "later", NOW + 4 * DAY);
    clock = NOW + 5000;
    // B's past goes first, then A's
    await B.pull();
    await B.flush();
    A.syncing(true);
    await A.pull();
    await A.flush();
    await B.pull();
    for (const m of [A, B]) {
      expect((await m.items("O1"))[0]).toMatchObject({ state: "dismissed", closedReason: "user" });
      expect((await m.items("O2"))[0]).toMatchObject({ state: "dismissed", closedReason: "user" });
      expect((await m.items("O3"))[0]).toMatchObject({ state: "open", deferredUntil: NOW + 4 * DAY });
    }
  });

  it("a row changed by a command while its page was being uploaded goes up as the command left it", async () => {
    let clock = NOW;
    const { A, B } = await pair(() => clock, { pulled: false });
    A.syncing(false);
    await both(A, B, (a) => [mail(a.id, { providerMsgId: "U1", providerThreadId: "TU1" })]);
    await A.read("U1", [item()]);
    await B.read("U1", [item()]);
    const { undoId } = await A.backend.today.act([seen((await A.items("U1"))[0]!)], "done");
    clock = NOW + DAY;
    A.syncing(true);
    // the person's Undo (Reopen) commits after the page was read, before it's written
    const past = pastOf(A);
    const unchanged = past.unchanged.bind(past);
    vi.spyOn(past, "unchanged").mockImplementationOnce(async (values) => {
      await A.backend.today.undoAct(undoId!);
      return unchanged(values);
    });
    await A.pull();
    await A.flush();
    await B.pull();
    expect((await A.items("U1"))[0]).toMatchObject({ state: "open" });
    expect((await B.items("U1"))[0]).toMatchObject({ state: "open", closedReason: null });
    expect((await A.acts()).map((r) => JSON.parse(r.value!).state)).toEqual(["open"]);
  });

  it("the upload resumes after a restart where its last page ended; a later pass covers what was decided while no engine ran", async () => {
    let clock = NOW;
    const { A, B } = await pair(() => clock, { pulled: false });
    A.syncing(false);
    const ids = ["V1", "V2", "V3", "V4"];
    await both(A, B, (a) => ids.map((id) => mail(a.id, { providerMsgId: id, providerThreadId: `T${id}` })));
    for (const id of ids) {
      await A.read(id, [item()]);
      await B.read(id, [item()]);
    }
    for (const id of ids.slice(0, 3)) {
      clock += 1000;
      await A.backend.today.act([seen((await A.items(id))[0]!)], "done");
    }
    clock = NOW + DAY;
    A.syncing(true);
    // a page of one; the app quits as the second page is read
    const past = pastOf(A);
    const page = past.page.bind(past);
    const calls: { after: string | null; since: number }[] = [];
    let quit = true;
    vi.spyOn(past, "page").mockImplementation(async (after, _limit, since) => {
      calls.push({ after, since });
      if (calls.length === 2 && quit) {
        quit = false;
        A.syncing(true);
      }
      return page(after, 1, since);
    });
    await A.pull();
    const before = calls.length;
    // the next run starts where it ended, never from the start; once through, it reads again only from the stopped pass's
    // start (Astra's review, 4)
    await A.pull();
    expect(calls[before]!.after).not.toBeNull();
    expect(calls.slice(before).some((c) => c.after === null && c.since === 0)).toBe(false);
    expect(calls.slice(before).filter((c) => c.after === null).map((c) => c.since)).toEqual([NOW + DAY]);
    await A.flush();
    await B.pull();
    expect(await Promise.all(ids.map(async (id) => (await B.items(id))[0]!.state))).toEqual(["done", "done", "done", "open"]);

    // syncing off a while: the last item finished meanwhile goes with the next run, which reads only from the last pass's start
    const started = NOW + DAY;
    A.syncing(false);
    clock = NOW + 2 * DAY;
    await A.backend.today.act([seen((await A.items("V4"))[0]!)], "done");
    A.syncing(true);
    calls.length = 0;
    await A.pull();
    expect(calls.every((c) => c.since === started)).toBe(true);
    await A.flush();
    await B.pull();
    expect((await B.items("V4"))[0]).toMatchObject({ state: "done" });
  });

  it("revision 6: an act that looked for its row just before the reader wrote it, during the pull, lands once the pull's slice is written", async () => {
    const { A, B } = await pair();
    await both(A, B, (a) => [mail(a.id, { providerMsgId: "X1", providerThreadId: "TX1" })]);
    await A.read("X1", [item()]);
    await A.backend.today.act([seen((await A.items("X1"))[0]!)], "done");
    await A.flush();
    // B's reader commits its row while the pulled act is looking for it (and finds nothing yet); its landing finds no record yet
    const identities = B.store.today.identities.bind(B.store.today);
    vi.spyOn(B.store.today, "identities").mockImplementationOnce(async (o) => {
      const id = await B.messageId("X1");
      await B.store.dated.marks.queueScan([id], NOW);
      await B.store.dated.finish({ messageId: id, threadId: await B.threadOf("X1"), fromScan: true, rows: [item()], settled: [], now: NOW, model: "m", provider: "p", promptVersion: 1, clearGeneration: B.store.dated.clearGeneration() });
      void B.backend.aiActs.extracted([id]);
      await yieldTurn();
      return (await identities(o)).filter(() => false);
    });
    await B.pull();
    await vi.waitFor(async () => expect((await B.items("X1"))[0]).toMatchObject({ state: "done", closedReason: "user" }));
    expect(await B.store.syncRecords.waiting(ACCOUNT, ["X1"])).toEqual([]);
  });

  it("revision 9: a message's one item of the source takes the act whatever its kind or day; two there wait", async () => {
    const { A, B } = await pair();
    await both(A, B, (a) => [mail(a.id, { providerMsgId: "Y1", providerThreadId: "TY1" }), mail(a.id, { providerMsgId: "Y2", providerThreadId: "TY2" })]);
    await A.read("Y1", [item()]);
    await A.read("Y2", [item()]);
    // read with another prompt on B: another kind, day and words
    await B.read("Y1", [item({ kind: "renew", text: "Renew the water contract", dueDay: "2026-12-20", dueAt: NOW + 13 * DAY })]);
    await B.read("Y2", [item({ kind: "renew", text: "Renew the water contract", dueDay: "2026-12-20", dueAt: NOW + 13 * DAY }), item({ item: 1, kind: "respond", text: "Answer the water company", dueDay: "2026-12-22", dueAt: NOW + 15 * DAY })]);
    for (const id of ["Y1", "Y2"]) await A.backend.today.act([seen((await A.items(id))[0]!)], "done");
    await A.flush();
    await B.pull();
    expect((await B.items("Y1"))[0]).toMatchObject({ state: "done" });
    expect((await B.items("Y2")).map((r) => r.state)).toEqual(["open", "open"]);
    expect((await B.store.syncRecords.waiting(ACCOUNT, ["Y2"])).length).toBe(1);
  });
});

describe("plan 420, Astra's code review", () => {
  const MIN = 60_000;
  /** the act kind's past decisions, as the engine reads them */
  const pastOf = (m: Mac) => m.backend.syncKinds.get(ACT_KIND)!.past!;
  /** a sent message's follow-ups, as the follow-ups reader writes them */
  const follow = async (m: Mac, providerMsgId: string, rows: FollowupWrite[]) => {
    const id = await m.messageId(providerMsgId);
    await m.store.followups.marks.queueScan([id], NOW);
    await m.store.followups.finish({ messageId: id, threadId: await m.threadOf(providerMsgId), fromScan: true, rows, kept: [], now: NOW, model: "m", provider: "p", promptVersion: 1, clearGeneration: m.store.followups.clearGeneration() });
    await m.backend.aiActs.extracted([id]);
    return m.store.followups.ofThread(await m.threadOf(providerMsgId));
  };
  const promiseRow: FollowupWrite = { kind: "promise", item: 0, text: "send the contract", quote: "I'll send the contract", personName: bob.name, personEmail: bob.email, dueAt: NOW + DAY, dated: true };
  const waitRow: FollowupWrite = { kind: "awaiting", item: 100, text: "", quote: null, personName: bob.name, personEmail: bob.email, dueAt: NOW + 3 * DAY, dated: false };
  const sent = (a: Account, providerMsgId: string) => mail(a.id, { providerMsgId, providerThreadId: `T${providerMsgId}`, from: me, to: [bob], isSent: true, isRead: true, inInbox: false });
  /** two Macs on one server clock, A's own clock its own */
  const skewed = async (server: () => number, clockA: () => number) => {
    const share = new FakeShare();
    share.now = server;
    const keys = await shareKeys();
    return { share, A: await mac(share, keys, "inst_aaaaaaaa", "SQL", clockA), B: await mac(share, keys, "inst_bbbbbbbb", "IndexedDB", server) };
  };

  it("1: a Done made while syncing was off, after a recorded one, goes up at its own moment; the other Mac's older Reopen never undoes it", async () => {
    let clock = NOW;
    const { A, B } = await pair(() => clock);
    await both(A, B, (a) => [mail(a.id, { providerMsgId: "AA1", providerThreadId: "TAA1" })]);
    await A.read("AA1", [item()]);
    await B.read("AA1", [item()]);
    clock = NOW + 1000;
    const { undoId } = await A.backend.today.act([seen((await A.items("AA1"))[0]!)], "done");
    await A.flush();
    // B finishes it on its own while syncing is off, after A's Done (and after A's Undo, which it hasn't seen)
    B.syncing(false);
    clock = NOW + 3000;
    await B.backend.today.act([seen((await B.items("AA1"))[0]!)], "done");
    // A's Done lands on a row already done (bound, nothing changed); B's own goes up, though its key holds a Done already
    B.syncing(true);
    await B.pull();
    await B.flush();
    clock = NOW + 2000;
    await A.backend.today.undoAct(undoId!);
    await A.flush();
    await A.pull();
    await B.pull();
    for (const m of [A, B]) expect((await m.items("AA1"))[0]).toMatchObject({ state: "done", closedReason: "user", closedAt: NOW + 3000 });
  });

  it("1: a recorded act stands for the row's own decision only when it was made at the moment the row keeps", async () => {
    let clock = NOW;
    const { B } = await pair(() => clock);
    await B.ingest([mail(B.gmail.id, { providerMsgId: "AB1", providerThreadId: "TAB1" })]);
    await B.read("AB1", [item(), item({ item: 1, kind: "respond", text: "Send Bob the form", dueDay: "2026-12-12", dueAt: NOW + 5 * DAY })]);
    const [r0, r1] = await B.items("AB1");
    // the first closed here at T3, the second at T1 (as the recorded Done at T1 left it)
    clock = NOW + 3000;
    await B.backend.today.act([seen(r0!)], "done");
    clock = NOW + 1000;
    await B.backend.today.act([seen(r1!)], "done");
    const ids = (await B.store.today.identities({ messageIds: [await B.messageId("AB1")] })).sort((a, b) => a.item - b.item);
    const hlc = (wall: number) => formatHlc({ wall, counter: 0, installId: "inst_aaaaaaaa" });
    const base = (i: ItemIdentity) => ({ src: "dated" as const, kind: i.kind, day: i.day });
    // another device's Reopen at T2, beside its Done at T1
    for (const i of ids) {
      const reopen = { ...base(i), at: NOW + 2000, state: "open" as const, until: null, sched: null };
      await B.backend.today.applySyncedAct(async () => ({ item: i, value: reopen, guard: { hlc: hlc(NOW + 2000), records: [{ hlc: hlc(NOW + 2000), value: reopen }, { hlc: hlc(NOW + 1000), value: { ...base(i), at: NOW + 1000, state: "done" } }] } }));
    }
    expect((await B.items("AB1")).map((r) => r.state)).toEqual(["done", "open"]);
  });

  it("2: a message's lone item takes an act only when the act's device read it alone too, and a follow-up only in its own role", async () => {
    const { A, B } = await pair();
    await both(A, B, (a) => [sent(a, "AC1"), sent(a, "AC2"), mail(a.id, { providerMsgId: "AC3", providerThreadId: "TAC3" })]);
    // AC1: A read a promise of yours and a wait, B only the promise, in its words; AC2: A only a wait, B only a promise
    const [, waitA1] = (await follow(A, "AC1", [promiseRow, waitRow])).sort((x, y) => x.item - y.item);
    await follow(B, "AC1", [{ ...promiseRow, text: "get Bob the contract", dueAt: NOW + 2 * DAY }]);
    const [waitA2] = await follow(A, "AC2", [waitRow]);
    await follow(B, "AC2", [{ ...promiseRow, dueAt: NOW + 2 * DAY }]);
    // AC3: A read two bills, B one of another kind and day
    await A.read("AC3", [item(), item({ item: 1, kind: "renew", text: "Renew the passport", dueDay: "2026-12-20", dueAt: NOW + 13 * DAY })]);
    await B.read("AC3", [item({ kind: "respond", text: "Answer the water company", dueDay: "2026-12-22", dueAt: NOW + 15 * DAY })]);
    for (const w of [waitA1!, waitA2!]) await A.backend.followups.act(w.id, w.revision, "dismiss");
    await A.backend.today.act([seen((await A.items("AC3"))[0]!)], "done");
    await A.flush();
    await B.pull();
    for (const id of ["AC1", "AC2"]) expect(await B.store.followups.ofThread(await B.threadOf(id))).toEqual([expect.objectContaining({ kind: "promise", state: "open" })]);
    expect((await B.items("AC3"))[0]).toMatchObject({ state: "open" });
    for (const id of ["AC1", "AC2", "AC3"]) expect((await B.store.syncRecords.waiting(ACCOUNT, [id])).length).toBe(1);
  });

  it("3: another device's Done applied here, under its words, never goes up again under this device's", async () => {
    const { share, A, B } = await pair(() => NOW, { pulled: false });
    await both(A, B, (a) => [mail(a.id, { providerMsgId: "AD1", providerThreadId: "TAD1" }), mail(a.id, { providerMsgId: "AD2", providerThreadId: "TAD2" })]);
    await A.read("AD1", [item()]);
    await A.read("AD2", [item()]);
    // B worded one otherwise (its kind and day find it), the other with another prompt (the lone item finds it)
    await B.read("AD1", [item({ text: "Pay water bill by the 15th" })]);
    await B.read("AD2", [item({ kind: "renew", text: "Renew the water contract", dueDay: "2026-12-20", dueAt: NOW + 13 * DAY })]);
    await A.pull();
    for (const id of ["AD1", "AD2"]) await A.backend.today.act([seen((await A.items(id))[0]!)], "done");
    await A.flush();
    // B's first run: A's Done lands, then B's past pass reads the rows it closed
    await B.pull();
    await B.flush();
    await A.pull();
    await A.flush();
    for (const id of ["AD1", "AD2"]) expect((await B.items(id))[0]).toMatchObject({ state: "done", closedReason: "user" });
    expect(share.ofKind(ACT_KIND)).toHaveLength(2);
  });

  it("4: a pass resumed after a quit reads again from where it began, so what was finished while it was stopped goes in the same run", async () => {
    let clock = NOW;
    const { A, B } = await pair(() => clock, { pulled: false });
    A.syncing(false);
    const ids = ["AE1", "AE2", "AE3", "AE4"];
    await both(A, B, (a) => ids.map((id) => mail(a.id, { providerMsgId: id, providerThreadId: `T${id}` })));
    for (const id of ids) {
      await A.read(id, [item()]);
      await B.read(id, [item()]);
    }
    for (const id of ids.slice(0, 3)) {
      clock += 1000;
      await A.backend.today.act([seen((await A.items(id))[0]!)], "done");
    }
    clock = NOW + DAY;
    A.syncing(true);
    const past = pastOf(A);
    const page = past.page.bind(past);
    let calls = 0;
    vi.spyOn(past, "page").mockImplementation(async (after, _limit, since) => {
      // the app quits as the second page (of one) is read; the last item is finished before it starts again
      if (++calls === 2) {
        A.syncing(false);
        clock = NOW + DAY + 1000;
        await A.backend.today.act([seen((await A.items("AE4"))[0]!)], "done");
        A.syncing(true);
      }
      return page(after, 1, since);
    });
    await A.pull();
    await A.pull();
    await A.flush();
    await B.pull();
    expect(await Promise.all(ids.map(async (id) => (await B.items(id))[0]!.state))).toEqual(["done", "done", "done", "done"]);
  });

  it("5: an act that arrived before its row, whose row was read while syncing was off, lands when the engine starts again", async () => {
    const { A, B } = await pair();
    await both(A, B, (a) => [mail(a.id, { providerMsgId: "AF1", providerThreadId: "TAF1" })]);
    await A.read("AF1", [item()]);
    await A.backend.today.act([seen((await A.items("AF1"))[0]!)], "done");
    await A.flush();
    await B.pull();
    expect((await B.store.syncRecords.waiting(ACCOUNT, ["AF1"])).length).toBe(1);
    B.syncing(false);
    await B.read("AF1", [item()]);
    expect((await B.items("AF1"))[0]).toMatchObject({ state: "open" });
    // the next start (cursors and mirror kept: the record never comes again)
    B.syncing(true);
    await B.pull();
    expect((await B.items("AF1"))[0]).toMatchObject({ state: "done", closedReason: "user" });
    expect(await B.store.syncRecords.waiting(ACCOUNT, ["AF1"])).toEqual([]);
  });

  it("6: linked otherwise on each Mac: an older Done or Change… on one item leaves a linked row with a newer Later of its own", async () => {
    let clock = NOW;
    const { share, keys, A, B } = await pair(() => clock);
    const C = await mac(share, keys, "inst_cccccccc", "SQL", () => clock);
    await C.engine.pull();
    const ids = ["AG1", "AG2", "AG3", "AG4"];
    for (const m of [A, B, C]) {
      await m.ingest(ids.map((id) => mail(m.gmail.id, { providerMsgId: id, providerThreadId: `T${id}` })));
      for (const id of ids) await m.read(id, [item()]);
    }
    // on B only, AG2's item is the same thing as AG1's, and AG4's as AG3's
    for (const [x, z] of [["AG1", "AG2"], ["AG3", "AG4"]] as const) {
      const [bx] = await B.items(x);
      const [bz] = await B.items(z);
      await B.store.today.link({ same: [{ item: { source: "dated", id: bz!.id }, sameAs: `dated:${bx!.id}` }], details: [] });
    }
    // C: Done on AG1 and Change… on AG3, pushed later
    clock = NOW + 1000;
    await C.backend.today.act([seen((await C.items("AG1"))[0]!)], "done");
    await C.backend.today.schedule(seen((await C.items("AG3"))[0]!), { day: "2026-12-20", time: null });
    // A, after: Later on AG2 and AG4 (linked to nothing there), pushed first
    clock = NOW + 2000;
    for (const id of ["AG2", "AG4"]) await A.backend.today.act([seen((await A.items(id))[0]!)], "later", NOW + 4 * DAY);
    await A.flush();
    await B.pull();
    await C.flush();
    await B.pull();
    expect((await B.items("AG1"))[0]).toMatchObject({ state: "done" });
    expect((await B.items("AG2"))[0]).toMatchObject({ state: "open", deferredUntil: NOW + 4 * DAY });
    expect((await B.items("AG3"))[0]).toMatchObject({ dueDay: "2026-12-20" });
    expect((await B.items("AG4"))[0]).toMatchObject({ state: "open", deferredUntil: NOW + 4 * DAY, dueDay: "2026-12-15", changedAt: null });
  });

  for (const skew of [2 * MIN, -2 * MIN])
    for (const first of ["the other Mac's Later", "the past Done"] as const)
      it(`7, 8: a Mac whose clock is two minutes ${skew > 0 ? "fast" : "slow"}: its past Done and a Later a minute ${skew > 0 ? "after" : "before"} it end on the newer, ${first} pushed first`, async () => {
        let server = NOW;
        const { A, B } = await skewed(() => server, () => server + skew);
        await A.pull();
        await B.pull();
        await both(A, B, (a) => [mail(a.id, { providerMsgId: "AH1", providerThreadId: "TAH1" })]);
        await A.read("AH1", [item()]);
        await B.read("AH1", [item()]);
        A.syncing(false);
        // on the server's time: A's Done, and B's Later a minute after it (A fast) or before it (A slow)
        const done = NOW + 10 * MIN;
        const later = done + Math.sign(skew) * MIN;
        const actA = async () => {
          server = done;
          await A.backend.today.act([seen((await A.items("AH1"))[0]!)], "done");
        };
        const actB = async () => {
          server = later;
          await B.backend.today.act([seen((await B.items("AH1"))[0]!)], "later", NOW + 4 * DAY);
        };
        if (later < done) {
          await actB();
          await actA();
        } else {
          await actA();
          await actB();
        }
        server = done + 3 * MIN;
        if (first === "the other Mac's Later") await B.flush();
        A.syncing(true);
        await A.pull();
        await A.flush();
        if (first === "the past Done") await B.flush();
        await A.pull();
        await B.pull();
        const end = skew > 0 ? { state: "open", deferredUntil: NOW + 4 * DAY } : { state: "done", closedReason: "user" };
        for (const m of [A, B]) expect((await m.items("AH1"))[0]).toMatchObject(end);
      });

  it("7: a past decision whose clock is too far ahead takes the server's time alone; the rest of its push keep theirs and their expiry", async () => {
    let server = NOW;
    let ahead = 0;
    const { share, A, B } = await skewed(() => server, () => server + ahead);
    A.syncing(false);
    await both(A, B, (a) => [mail(a.id, { providerMsgId: "AI1", providerThreadId: "TAI1" }), mail(a.id, { providerMsgId: "AI2", providerThreadId: "TAI2" })]);
    for (const id of ["AI1", "AI2"]) {
      await A.read(id, [item()]);
      await B.read(id, [item()]);
    }
    server = NOW + 1000;
    await A.backend.today.act([seen((await A.items("AI1"))[0]!)], "done");
    // the Mac's clock an hour ahead for a while
    ahead = 3_600_000;
    await A.backend.today.act([seen((await A.items("AI2"))[0]!)], "done");
    ahead = 0;
    server = NOW + 2000;
    A.syncing(true);
    await A.pull();
    await A.flush();
    await B.pull();
    for (const id of ["AI1", "AI2"]) expect((await B.items(id))[0]).toMatchObject({ state: "done" });
    const walls = share.ofKind(ACT_KIND).map((r) => parseHlc(r.hlc)!.wall).sort();
    expect(walls[0]).toBe(NOW + 1000);
    expect(walls[1]).toBeGreaterThanOrEqual(NOW + 2000);
    expect(walls[1]).toBeLessThan(NOW + 3_600_000);
    expect(share.ofKind(ACT_KIND).every((r) => ttl(r) === 120 * DAY)).toBe(true);
  });
});

describe("plan 420, Astra's re-check", () => {
  const MIN = 60_000;
  /** two Macs on one server clock, A's on it, B's its own */
  const skewedB = async (server: () => number, clockB: () => number) => {
    const share = new FakeShare();
    share.now = server;
    const keys = await shareKeys();
    return { share, A: await mac(share, keys, "inst_aaaaaaaa", "SQL", server), B: await mac(share, keys, "inst_bbbbbbbb", "IndexedDB", clockB) };
  };
  /** on B only, the item of `z`'s message is the same thing as `x`'s */
  const link = async (B: Mac, x: string, z: string) => {
    const [bx] = await B.items(x);
    const [bz] = await B.items(z);
    await B.store.today.link({ same: [{ item: { source: "dated", id: bz!.id }, sameAs: `dated:${bx!.id}` }], details: [] });
  };

  it("1: a row closed here along with another by another device's act never goes up as this Mac's; the other's newer Later on it wins on both", async () => {
    let server = NOW;
    // B two minutes slow, and alone in taking AJ2's item for AJ1's
    const { A, B } = await skewedB(() => server, () => server - 2 * MIN);
    await A.pull();
    await B.pull();
    await both(A, B, (a) => ["AJ1", "AJ2"].map((id) => mail(a.id, { providerMsgId: id, providerThreadId: `T${id}` })));
    for (const m of [A, B]) for (const id of ["AJ1", "AJ2"]) await m.read(id, [item()]);
    await link(B, "AJ1", "AJ2");
    // A finishes AJ1; B's next start lands it (closing AJ2 with it), then reads its past
    server = NOW + 10 * MIN;
    await A.backend.today.act([seen((await A.items("AJ1"))[0]!)], "done");
    await A.flush();
    B.syncing(true);
    server += 30_000;
    await B.pull();
    await B.flush();
    expect((await B.items("AJ2"))[0]).toMatchObject({ state: "done", closedAt: NOW + 10 * MIN });
    // A puts AJ2 off a minute after its Done
    server = NOW + 11 * MIN;
    await A.backend.today.act([seen((await A.items("AJ2"))[0]!)], "later", NOW + 4 * DAY);
    await A.flush();
    await A.pull();
    await B.pull();
    for (const m of [A, B]) {
      expect((await m.items("AJ1"))[0]).toMatchObject({ state: "done" });
      expect((await m.items("AJ2"))[0]).toMatchObject({ state: "open", deferredUntil: NOW + 4 * DAY });
    }
  });

  it("2: a linked row's day changed by another device's act is weighed by that act's clock, so a newer Done on the row it's linked to closes it", async () => {
    let server = NOW;
    const { A, B } = await skewedB(() => server, () => server - 2 * MIN);
    await A.pull();
    await B.pull();
    await both(A, B, (a) => ["AK1", "AK2"].map((id) => mail(a.id, { providerMsgId: id, providerThreadId: `T${id}` })));
    for (const m of [A, B]) for (const id of ["AK1", "AK2"]) await m.read(id, [item()]);
    await link(B, "AK1", "AK2");
    // A changes AK2's day, then finishes AK1 a minute later
    server = NOW + 10 * MIN;
    await A.backend.today.schedule(seen((await A.items("AK2"))[0]!), { day: "2026-12-20", time: null });
    await A.flush();
    await B.pull();
    expect((await B.items("AK2"))[0]).toMatchObject({ state: "open", dueDay: "2026-12-20" });
    server = NOW + 11 * MIN;
    await A.backend.today.act([seen((await A.items("AK1"))[0]!)], "done");
    await A.flush();
    await B.pull();
    expect((await B.items("AK1"))[0]).toMatchObject({ state: "done" });
    expect((await B.items("AK2"))[0]).toMatchObject({ state: "done", closedReason: "user" });
  });

  it("3: an item's kind and day find it only when the act's device read one of that kind and day too", async () => {
    const { A, B } = await pair();
    await both(A, B, (a) => [mail(a.id, { providerMsgId: "AL1", providerThreadId: "TAL1" })]);
    // A: the water and the electricity bills, due the same day; B: only the electricity, in its own words
    const electricity = item({ item: 1, text: "Pay the electricity bill", quote: "electricity due on the 15th" });
    await A.read("AL1", [item(), electricity]);
    await B.read("AL1", [{ ...electricity, item: 0, text: "Pay electricity by the 15th" }]);
    await A.backend.today.act([seen((await A.items("AL1"))[0]!)], "done");
    await A.flush();
    await B.pull();
    expect((await B.items("AL1"))[0]).toMatchObject({ state: "open" });
    expect((await B.store.syncRecords.waiting(ACCOUNT, ["AL1"])).length).toBe(1);
  });

  it("4: a sweep stopped after saving its cursor walks the keys before it too, so a row read meanwhile for one of them gets its act", async () => {
    const { A, B } = await pair();
    await both(A, B, (a) => [mail(a.id, { providerMsgId: "AM1", providerThreadId: "TAM1" })]);
    await A.read("AM1", [item()]);
    await A.backend.today.act([seen((await A.items("AM1"))[0]!)], "done");
    await A.flush();
    await B.pull();
    const [act] = await B.store.syncRecords.waiting(ACCOUNT, ["AM1"]);
    // a page's worth of other acts waiting after it, for mail that never comes
    await B.store.syncRecords.put(ACCOUNT, Array.from({ length: 500 }, (_, i) => ({ kind: ACT_KIND, key: `${act!.key}~${String(i).padStart(3, "0")}`, hlc: act!.hlc, deleted: false, value: "null", holds: act!.holds, threadId: null, anchors: [`gone${i}`] })), NOW);
    // the next start's sweep stops as it reads its second page, its cursor saved past the first
    B.syncing(true);
    const list = B.store.syncRecords.listByKind.bind(B.store.syncRecords);
    let stopped = false;
    vi.spyOn(B.store.syncRecords, "listByKind").mockImplementation(async (acct, kind, after, limit) => {
      if (kind === ACT_KIND && after !== null && !stopped) {
        stopped = true;
        B.syncing(false);
      }
      return list(acct, kind, after, limit);
    });
    await B.pull();
    expect(stopped).toBe(true);
    // syncing off, the reader writes the row; then the next start
    await B.read("AM1", [item()]);
    expect((await B.items("AM1"))[0]).toMatchObject({ state: "open" });
    B.syncing(true);
    await B.pull();
    expect((await B.items("AM1"))[0]).toMatchObject({ state: "done", closedReason: "user" });
  });

  for (const [before, after] of [[2 * MIN, 0], [0, -2 * MIN]] as const)
    it(`5: a pass's start is kept on the server's time: a pass ${before ? "two minutes fast, the clock corrected" : "on time, the clock two minutes slow"} after it, a Done a minute later still goes up`, async () => {
      let server = NOW;
      let skew: number = before;
      const share = new FakeShare();
      share.now = () => server;
      const keys = await shareKeys();
      const A = await mac(share, keys, "inst_aaaaaaaa", "SQL", () => server + skew);
      const B = await mac(share, keys, "inst_bbbbbbbb", "IndexedDB", () => server);
      await both(A, B, (a) => [mail(a.id, { providerMsgId: "AN1", providerThreadId: "TAN1" })]);
      await A.read("AN1", [item()]);
      await B.read("AN1", [item()]);
      // A's pass completes
      await A.pull();
      await B.pull();
      // its clock changed, it finishes the item a minute later while syncing is off
      skew = after;
      A.syncing(false);
      server = NOW + MIN;
      await A.backend.today.act([seen((await A.items("AN1"))[0]!)], "done");
      server = NOW + 2 * MIN;
      A.syncing(true);
      await A.pull();
      await A.flush();
      await B.pull();
      expect((await B.items("AN1"))[0]).toMatchObject({ state: "done", closedReason: "user" });
    });
});

describe("two promises of one message, worded otherwise on each device (owner, 2026-12-15)", () => {
  it("Done on one and Later on the other reach the device that worded them otherwise", async () => {
    const { A, B } = await pair();
    await both(A, B, (a) => [mail(a.id, { providerMsgId: "TW2", providerThreadId: "TTW2", from: me, to: [bob], isSent: true, isRead: true, inInbox: false })]);
    const promises = (texts: [string, string]) => texts.map((text, item) => ({ kind: "promise" as const, item, text, quote: null, personName: bob.name, personEmail: bob.email, dueAt: NOW + 4 * DAY, dated: false }));
    const words = { A: ["have more team members check the drafts against the product", "get back to Sam Estrin when we've done the things you mentioned"], B: ["have more team members check drafts against the product", "get back to Sam Estrin after completing the things he mentioned"] } as const;
    for (const [m, texts] of [[A, words.A], [B, words.B]] as const) {
      const id = await m.messageId("TW2");
      await m.store.followups.marks.queueScan([id], NOW);
      await m.store.followups.finish({ messageId: id, threadId: await m.threadOf("TW2"), fromScan: true, rows: promises([...texts]), kept: [], now: NOW, model: "m", provider: "p", promptVersion: 1, clearGeneration: m.store.followups.clearGeneration() });
      await m.backend.aiActs.extracted([id]);
    }
    const rowsOf = async (m: Mac) => {
      const ids = (await m.store.today.identities({ messageIds: [await m.messageId("TW2")] })).sort((x, y) => x.item - y.item);
      return Promise.all(ids.map(async (i) => (await m.store.followups.get(i.id))!));
    };
    const [check, sam] = await rowsOf(A);
    await A.backend.today.act([{ source: "promise", id: check!.id, revision: check!.revision }], "done");
    await A.backend.followups.act(sam!.id, sam!.revision, "later", NOW + 3 * DAY);
    await A.flush();
    await B.pull();
    expect(await rowsOf(B)).toEqual([expect.objectContaining({ state: "done", closedReason: "user" }), expect.objectContaining({ state: "open", deferredUntil: NOW + 3 * DAY })]);
  });

  const idOf = (id: number, item: number, text: string, over: Partial<ItemIdentity> = {}): ItemIdentity => ({ source: "dated", id, threadId: 1, messageId: 1, item, kind: "pay", text, day: "2026-12-15", ...over });
  const water = idOf(1, 0, "Pay the water bill");
  const electricity = idOf(2, 1, "Pay the electricity bill");
  const keyOf = (i: ItemIdentity) => ({ src: i.source, item: i.item, hash: itemHash(i) });
  const fallback = { kind: "pay", day: "2026-12-15" };

  it("words tell which of as many items of its kind and day as the act's device read, only clearly (Codex's review)", () => {
    const here = [idOf(11, 0, "Pay water bill by the 15th"), idOf(12, 1, "Pay the electricity bill before the 15th")];
    expect(matchItem(here, keyOf(water), { ...fallback, words: water.text, others: [electricity.text] })).toBe(here[0]);
    expect(matchItem(here, keyOf(electricity), { ...fallback, words: electricity.text, others: [water.text] })).toBe(here[1]);
    // one fewer here than the act's device read, however alike (1: the electricity alone, its sibling paraphrased): it waits
    expect(matchItem([idOf(12, 0, "Pay the electricity bill"), idOf(13, 1, "Renew the passport", { kind: "renew" })], keyOf(water), { ...fallback, words: water.text, others: ["Settle electricity charges"] })).toBeNull();
    // another kind or day here, however alike the words (2: "Dispute the water bill" is not paying it)
    expect(matchItem([idOf(11, 0, "Dispute the water bill", { kind: "respond" }), idOf(12, 1, "Pay the water bill", { day: "2026-12-20" })], keyOf(water), { ...fallback, words: water.text, others: [electricity.text] })).toBeNull();
    // the best reads more as one of the act's device's others than as its own: it waits
    const online = "Pay the water bill online through the portal";
    expect(matchItem([idOf(11, 0, online), idOf(12, 1, "Renew the passport")], keyOf(water), { ...fallback, words: water.text, others: [online] })).toBeNull();
    // two here as alike the act's words as each other
    expect(matchItem([idOf(11, 0, "Pay the water bill now"), idOf(12, 1, "Pay the water bill today")], keyOf(water), { ...fallback, words: water.text, others: ["Pay the gas bill"] })).toBeNull();
    // words too far apart
    expect(matchItem(here, keyOf(water), { ...fallback, words: "Renew the passport", others: [electricity.text] })).toBeNull();
    // an act recorded before words were carried waits as before
    expect(matchItem(here, keyOf(water), fallback)).toBeNull();
  });

  it("an act's words are read back only whole and within bounds", () => {
    const base = { src: "dated", kind: "pay", day: "2026-12-15", at: NOW, state: "done" };
    expect(readAct({ ...base, words: "Pay the water bill", others: ["Pay the electricity bill"] })).toMatchObject({ words: "Pay the water bill", others: ["Pay the electricity bill"] });
    for (const bad of [{ words: "Pay", others: null }, { words: null, others: [] }, { words: "x".repeat(401), others: [] }, { words: "Pay", others: [1] }, { words: "Pay", others: Array(13).fill("a") }]) expect(readAct({ ...base, ...bad })).not.toHaveProperty("words");
  });
});

describe("plan 583: a Done finds its item on another email of the conversation (owner, 2026-12-29)", () => {
  const ALERT = "Your app's access ends on December 31 unless you verify it.";
  const alert = (over: Partial<DatedWrite> = {}) => item({ kind: "alert", text: "App access ends unless verified", quote: "Your app's access ends on December 31 unless you verify it", dueDay: "2026-12-31", ...over });
  /** a service's two emails of one conversation, each with these words */
  const two = async (A: Mac, B: Mac, first: Partial<IncomingMessage> = {}, second: Partial<IncomingMessage> = {}) =>
    both(A, B, (a) => [
      mail(a.id, { providerMsgId: "R1", providerThreadId: "TR", subject: "Verify your app", bodyText: ALERT, date: NOW - 7_200_000, ...first }),
      mail(a.id, { providerMsgId: "R2", providerThreadId: "TR", subject: "Verify your app", bodyText: ALERT, date: NOW - 3_600_000, ...second }),
    ]);
  const waits = async (m: Mac) => (await m.store.syncRecords.waiting(ACCOUNT, ["R1", "R2"])).filter((r) => r.kind === ACT_KIND).length;
  const done = async (m: Mac, id = "R1") => {
    await m.backend.today.act([seen((await m.items(id))[0]!)], "done");
    await m.flush();
  };

  it("lands both ways where each device read the alert from another email, and never goes up again under the other's key", async () => {
    for (const swap of [false, true]) {
      const { share, A: a, B: b } = await pair(() => NOW);
      const [A, B] = swap ? [b, a] : [a, b];
      await two(A, B);
      await A.read("R1", [alert()]);
      await B.read("R2", [alert({ text: "Losing app access December 31" })]);
      await done(A);
      await B.pull();
      expect((await B.items("R2"))[0]).toMatchObject({ state: "done", closedReason: "user" });
      expect(await waits(B)).toBe(0);
      // a new engine's past upload reads the row it closed: it's the other device's
      B.syncing(false);
      B.syncing(true);
      await B.pull();
      await B.flush();
      expect(share.ofKind(ACT_KIND)).toHaveLength(1);
    }
  });

  it("an item read after the act lands too, whichever email it's read from; Remove as Done", async () => {
    const { A, B } = await pair();
    await two(A, B);
    await A.read("R1", [alert()]);
    await A.backend.today.act([seen((await A.items("R1"))[0]!)], "dismiss");
    await A.flush();
    await B.pull();
    expect(await waits(B)).toBe(1);
    await B.read("R2", [alert()]);
    expect((await B.items("R2"))[0]).toMatchObject({ state: "dismissed", closedReason: "user" });
    expect(await waits(B)).toBe(0);
  });

  it("its Undo goes back to the same row, and a newer decision here wins over it, a restart between", async () => {
    let clock = NOW;
    const { A, B } = await pair(() => clock);
    await two(A, B);
    await A.read("R1", [alert()]);
    await B.read("R2", [alert()]);
    const { undoId } = await A.backend.today.act([seen((await A.items("R1"))[0]!)], "done");
    await A.flush();
    await B.pull();
    expect((await B.items("R2"))[0]).toMatchObject({ state: "done" });
    B.syncing(false);
    B.syncing(true);
    clock += 60_000;
    await A.backend.today.undoAct(undoId!);
    await A.flush();
    await B.pull();
    expect((await B.items("R2"))[0]).toMatchObject({ state: "open" });
    // A's Done, then B's newer Later under its own key, pushed first: A's older act changes nothing
    clock += 60_000;
    await done(A);
    clock += 60_000;
    await B.backend.today.act([seen((await B.items("R2"))[0]!)], "later", NOW + 10 * DAY);
    await B.pull();
    expect((await B.items("R2"))[0]).toMatchObject({ state: "open", deferredUntil: NOW + 10 * DAY });
  });

  it("an open state never lands on another email's item by itself", async () => {
    const { A, B } = await pair();
    await two(A, B);
    await A.read("R1", [alert()]);
    await B.read("R2", [alert()]);
    await A.backend.today.act([seen((await A.items("R1"))[0]!)], "later", NOW + 10 * DAY);
    await A.flush();
    await B.pull();
    expect((await B.items("R2"))[0]).toMatchObject({ state: "open", deferredUntil: null });
    expect(await waits(B)).toBe(1);
  });

  const water = "Your water bill of this month is due on December 31.";
  const power = "Your electricity bill of this month is due on December 31.";
  it.each<[string, { first?: Partial<IncomingMessage>; second?: Partial<IncomingMessage>; a?: Partial<DatedWrite>; b?: Partial<DatedWrite> }]>([
    ["another bill, due the same day", { first: { bodyText: water }, second: { bodyText: power }, a: { text: "Pay the water bill", quote: water }, b: { text: "Pay the electricity bill", quote: power } }],
    ["another bill, both named in both", { first: { bodyText: `${water}\n${power}` }, second: { bodyText: `${water}\n${power}` }, a: { text: "Pay the water bill", quote: water }, b: { text: "Pay the electricity bill", quote: power } }],
    ["words the act's email only quotes from earlier", { first: { bodyText: `Any news?\n\n> ${ALERT}` } }],
    ["an alert that came after the act", { second: { date: NOW + 60_000 } }],
    ["another day", { b: { dueDay: "2026-12-30" } }],
    ["another kind", { b: { kind: "respond" } }],
    ["another sender", { second: { from: jess } }],
  ])("leaves the item open: %s", async (_name, o) => {
    const { A, B } = await pair();
    await two(A, B, o.first, o.second);
    await A.read("R1", [alert(o.a)]);
    await B.read("R2", [alert(o.b)]);
    await done(A);
    await B.pull();
    expect((await B.items("R2"))[0]).toMatchObject({ state: "open" });
    expect(await waits(B)).toBe(1);
  });

  it("leaves two like items of the conversation open", async () => {
    const { A, B } = await pair();
    await two(A, B);
    for (const m of [A, B]) await m.ingest([mail(m.gmail.id, { providerMsgId: "R3", providerThreadId: "TR", subject: "Verify your app", bodyText: ALERT, date: NOW - 1_800_000 })]);
    await A.read("R1", [alert()]);
    await B.read("R2", [alert()]);
    await B.read("R3", [alert()]);
    await done(A);
    await B.pull();
    for (const id of ["R2", "R3"]) expect((await B.items(id))[0]).toMatchObject({ state: "open" });
  });

  // Codex's review of the first build, by its numbers
  it("1: an item your words brought never decides a dated item with the same local id", async () => {
    const items: ItemIdentity[] = [];
    const { A, B } = await pair();
    await two(A, B);
    for (const m of [A, B]) {
      await m.read("R1", [alert()]);
      const id = await m.messageId("R1");
      const threadId = await m.threadOf("R1");
      await m.store.whatMatters.wanted.marks.add({ messageId: id, threadId, arrivedAt: NOW - DAY, source: "live" }, NOW);
      await m.store.whatMatters.wanted.finish({ messageId: id, threadId, senderKey: bob.email, arrivedAt: NOW - DAY, rows: [{ kind: "event", text: "Spin class", quote: "Spin at 6 on Friday", dueDay: "2026-12-31", dueAt: NOW + 9 * DAY, timed: false, dated: true, actAt: NOW + DAY, rules: ["r1"] }], now: NOW, model: "m", provider: "p", promptVersion: 1, fromLook: false, revision: 0 });
      items.push(...(await m.store.today.identities({ messageIds: [id] })));
    }
    const wanted = items.filter((i) => i.source === "wanted");
    expect(wanted.map((w) => w.id)).toEqual(items.filter((i) => i.source === "dated").map((d) => d.id));
    await A.backend.today.act([seen((await A.items("R1"))[0]!)], "later", NOW + 5 * DAY);
    const w = (await A.store.whatMatters.wanted.get(wanted[0]!.id))!;
    await A.backend.today.act([{ source: "dated", id: -w.id, revision: w.revision }], "dismiss");
    await A.flush();
    await B.pull();
    expect((await B.items("R1"))[0]).toMatchObject({ state: "open", deferredUntil: NOW + 5 * DAY });
  });

  it("3: a fast clock's Done never closes an alert that came after it on the server's time", async () => {
    const { A, B } = await pair();
    await two(A, B, {}, { date: NOW + 60_000 });
    await A.read("R1", [alert()]);
    await B.read("R2", [alert()]);
    // the act says 12:02; its clock, on the server's time, 12:00
    await done(A);
    const [r] = (await B.pull(), await B.store.syncRecords.waiting(ACCOUNT, ["R1"]));
    const v = JSON.parse(r!.value) as { at: number };
    await B.store.syncRecords.put(ACCOUNT, [{ kind: ACT_KIND, key: r!.key, hlc: formatHlc({ ...parseHlc(r!.hlc)!, counter: 9 }), deleted: false, value: JSON.stringify({ ...v, at: NOW + 120_000 }), holds: r!.holds, threadId: null, anchors: r!.anchors, replace: true }], NOW);
    await B.backend.aiActs.extracted([await B.messageId("R1")]);
    expect((await B.items("R2"))[0]).toMatchObject({ state: "open" });
  });

  it("6: the email the act was made on, read after it closed the other's item, comes finished too; its Undo reopens both", async () => {
    const { share, A, B } = await pair();
    await two(A, B);
    await A.read("R1", [alert()]);
    await B.read("R2", [alert()]);
    const { undoId } = await A.backend.today.act([seen((await A.items("R1"))[0]!)], "done");
    await A.flush();
    await B.pull();
    // nothing open there now, so B's reader lists the alert again
    await B.read("R1", [alert({ text: "Verify the app or lose access" })]);
    for (const id of ["R1", "R2"]) expect((await B.items(id))[0]).toMatchObject({ state: "done" });
    B.syncing(false);
    B.syncing(true);
    await B.pull();
    await B.flush();
    expect(share.ofKind(ACT_KIND)).toHaveLength(1);
    await A.backend.today.undoAct(undoId!);
    await A.flush();
    await B.pull();
    for (const id of ["R1", "R2"]) expect((await B.items(id))[0]).toMatchObject({ state: "open" });
  });

  it("8: an act that came before its email lands once that email is read, though the reading lists nothing new", async () => {
    const { A, B } = await pair();
    await A.ingest([mail(A.gmail.id, { providerMsgId: "R1", providerThreadId: "TR", subject: "Verify your app", bodyText: ALERT, date: NOW - 7_200_000 })]);
    await B.ingest([mail(B.gmail.id, { providerMsgId: "R2", providerThreadId: "TR", subject: "Verify your app", bodyText: ALERT, date: NOW - 3_600_000 })]);
    await A.read("R1", [alert()]);
    await B.read("R2", [alert()]);
    await done(A);
    await B.pull();
    expect((await B.items("R2"))[0]).toMatchObject({ state: "open" });
    await B.ingest([mail(B.gmail.id, { providerMsgId: "R1", providerThreadId: "TR", subject: "Verify your app", bodyText: ALERT, date: NOW - 7_200_000 })]);
    await B.read("R1", []);
    await vi.waitFor(async () => expect((await B.items("R2"))[0]).toMatchObject({ state: "done" }));
  });

  it("5: a newer Remove from another email wins over an older Done's Undo, whatever came first", async () => {
    let clock = NOW;
    const { A, B } = await pair(() => clock);
    await two(A, B);
    // A reads both emails apart (two rows), B only the second
    await A.read("R1", [alert()]);
    await A.read("R2", [alert()]);
    await B.read("R2", [alert()]);
    const { undoId } = await A.backend.today.act([seen((await A.items("R2"))[0]!)], "done");
    await A.flush();
    await B.pull();
    clock += 1_000;
    await A.backend.today.undoAct(undoId!);
    clock += 1_000;
    await A.backend.today.act([seen((await A.items("R1"))[0]!)], "dismiss");
    await A.flush();
    await B.pull();
    await vi.waitFor(async () => expect((await B.items("R2"))[0]).toMatchObject({ state: "dismissed" }));
  });

  // Codex's second look
  it("5 again: the newer Remove pulled before the older Undo, in one page, still wins", async () => {
    let clock = NOW;
    const { A, B } = await pair(() => clock);
    await two(A, B);
    await A.read("R1", [alert()]);
    await A.read("R2", [alert()]);
    await B.read("R2", [alert()]);
    const { undoId } = await A.backend.today.act([seen((await A.items("R2"))[0]!)], "done");
    await A.flush();
    await B.pull();
    clock += 2_000;
    await A.backend.today.act([seen((await A.items("R1"))[0]!)], "dismiss");
    await A.flush();
    clock -= 1_000;
    const undo = (await B.acts()).find((r) => r.threadId !== null)!;
    await A.backend.today.undoAct(undoId!);
    const open = (await A.acts()).find((r) => r.key === undo.key)!;
    const remove = (await A.acts()).find((r) => r.key !== undo.key)!;
    // as one pulled page would hand them over: the Remove, then the Undo older than it, then what's left waiting
    const older = { ...open, hlc: formatHlc({ ...parseHlc(remove.hlc)!, wall: NOW + 1_000 }) };
    const adapter = B.backend.aiActs.adapter();
    const ctx = { acct: ACCOUNT } as Parameters<typeof adapter.applyRemote>[1];
    const writes = [];
    for (const c of [remove, older]) writes.push({ kind: ACT_KIND, key: c.key, hlc: c.hlc, deleted: false, value: c.value, holds: c.holds, anchors: c.anchors, threadId: (await adapter.applyRemote(c, ctx)).threadId, replace: true });
    await B.store.syncRecords.put(ACCOUNT, writes, clock);
    adapter.waited!(writes.filter((w) => w.threadId === null));
    await vi.waitFor(async () => expect((await B.items("R2"))[0]).toMatchObject({ state: "dismissed" }));
  });

  it("an act that went to another email's item never takes a different task its own email turns out to ask", async () => {
    const { A, B } = await pair();
    await two(A, B);
    await A.read("R1", [alert()]);
    await B.read("R2", [alert()]);
    await done(A);
    await B.pull();
    await B.read("R1", [item({ kind: "respond", text: "Return the registration form", quote: "return the form", dueDay: "2026-12-20" })]);
    expect((await B.items("R2"))[0]).toMatchObject({ state: "done" });
    expect((await B.items("R1"))[0]).toMatchObject({ state: "open" });
  });

  it("one act of an email landing leaves the other's wait: its item, read later from another email, is closed", async () => {
    const { A, B } = await pair();
    await two(A, B);
    const form = item({ kind: "respond", item: 1, text: "Return the registration form", quote: "return the form", dueDay: "2026-12-20" });
    await A.read("R1", [alert(), form]);
    await B.read("R1", [form]);
    await A.backend.today.act([seen((await A.items("R1"))[0]!)], "done");
    await A.flush();
    await B.pull();
    await A.backend.today.act([seen((await A.items("R1"))[1]!)], "done");
    await A.flush();
    await B.pull();
    expect((await B.items("R1"))[0]).toMatchObject({ state: "done" });
    await B.read("R2", [alert()]);
    expect((await B.items("R2"))[0]).toMatchObject({ state: "done" });
  });
});
