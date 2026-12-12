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
import { parseHlc } from "@terno/cloud-protocol";
import { dayKeyOf, HANDED, type Account, type PreparedReply } from "@terno/core";
import { IdbMailStore } from "@terno/idb";
import { demoRegistry } from "@terno/mail";
import type { DatedWrite, IncomingMessage } from "@terno/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "../../backend";
import { RecordsEngine } from "../engine";
import { FakeShare } from "../testing/fake-share";
import { ACCOUNT, access, shareKeys, yieldTurn } from "../testing/fixtures";
import { ShareTransport, TimeSync } from "../transport";
import { ACT_KIND, textHash } from "./acts";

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
      transport: async () => new ShareTransport(acc, time, () => {}),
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
    expect(await store.dated.finish({ messageId: id, threadId: await threadOf(providerMsgId), fromScan: true, rows, settled: over.settled ?? [], moved: over.moved, now: clock(), model: "m", provider: "p", promptVersion: 1, clearGeneration: store.dated.clearGeneration() })).toBe("written");
    if (rows.length) await backend.aiActs.extracted([id]);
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
    // plan 413 (revision 7): eight days on (a new phone reads its backlog over days), the reader writes the other: it lands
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

describe("plan 413: what was decided before syncing (or while it was off) reaches the other devices", () => {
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
    // the next run starts where it ended, never from the start
    await A.pull();
    expect(calls[before]!.after).not.toBeNull();
    expect(calls.slice(before).some((c) => c.after === null)).toBe(false);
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
