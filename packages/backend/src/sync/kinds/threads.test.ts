/**
 * Plan 320 §5.2a and plan 348's thread and message records between two Macs on one Terno account, one on SQLite and one
 * on IndexedDB (the web's), each a real backend whose commands record and apply in remote mode, against the fake share
 * server: pins, reminders and Needs you on Gmail threads, and on IMAP threads each Mac formed differently.
 */
import "fake-indexeddb/auto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseHlc } from "@terno/cloud-protocol";
import { PINS_MAX, type Account } from "@terno/core";
import { IdbMailStore } from "@terno/idb";
import { demoRegistry } from "@terno/mail";
import type { IncomingMessage } from "@terno/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "../../backend";
import { RecordsEngine } from "../engine";
import { FakeShare } from "../testing/fake-share";
import { ACCOUNT, access, shareKeys, yieldTurn } from "../testing/fixtures";
import { recordKey } from "../threads";
import { ShareTransport, TimeSync } from "../transport";
import { NEEDS_YOU_KIND, PIN_KIND, REMINDER_KIND } from "./threads";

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

/** how long past its clock the server keeps a record (none: lasting) */
const ttl = (r: { hlc: string; expires?: number }) => (r.expires === undefined ? undefined : r.expires - parseHlc(r.hlc)!.wall);

let seq = 0;
function mail(accountId: number, over: Partial<IncomingMessage>): IncomingMessage {
  seq++;
  return {
    accountId,
    providerMsgId: `p${seq}`,
    providerThreadId: null,
    rfcMessageId: `m${seq}@test`,
    inReplyTo: null,
    references: [],
    from: bob,
    to: [me],
    cc: [],
    bcc: [],
    subject: `Subject ${seq}`,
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

async function mac(share: FakeShare, keys: Awaited<ReturnType<typeof shareKeys>>, install: string, kind: Kind, clock: () => number) {
  const dir = mkdtempSync(join(tmpdir(), "terno-threads-"));
  const platform = { uuid: () => crypto.randomUUID(), yield: () => new Promise<void>((r) => setImmediate(r)) };
  const store = kind === "IndexedDB" ? await IdbMailStore.open({ name: crypto.randomUUID(), factory: indexedDB, instantSearch: false, platform }) : undefined;
  const backend = new Backend({ dbPath: join(dir, "m.db"), store, platform: store ? platform : undefined, version: "t", cipher: plaintextCipher, providers: demoRegistry, autoSync: false, demoAi: true, now: clock, log: () => {} });
  await backend.store.ready;
  await backend.ready;
  const gmail = (await backend.store.accounts.create({ kind: "gmail", email: ANA, displayName: "Ana", color: "brown", now: 0 })).account;
  const imap = (await backend.store.accounts.create({ kind: "imap", email: "ana@imap.example", displayName: "Ana", color: "brown", now: 0 })).account;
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
  // the engine Devices would run while paired with "Sync settings" on
  const records = vi.spyOn(backend.devices, "records").mockReturnValue(engine);
  cleanups.push(async () => {
    engine.stop();
    await backend.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  const flush = async () => {
    await engine.push();
    await vi.waitFor(async () => expect(await backend.store.syncRecords.outbox.count(ACCOUNT)).toBe(0));
  };
  /** mail in through the sync's own path (its records hook after the commit), settled */
  const ingest = async (messages: IncomingMessage[]) => {
    const r = await backend.ingestSliced(messages, false);
    await backend.threadSync.arrived([]);
    return r.inserted;
  };
  const thread = async (providerMsgId: string) => (await backend.store.debug.snapshot()).messages.find((m) => m.providerMsgId === providerMsgId)!.threadId;
  const pinned = async () => new Set((await backend.store.pins.list()).map((p) => p.threadId));
  const pull = async () => {
    await engine.pull();
    await backend.threadSync.arrived([]);
  };
  /** syncing off (no engine): a change records nothing */
  const offline = () => records.mockReturnValue(null);
  const online = () => records.mockReturnValue(engine);
  return { backend, engine, store: backend.store, gmail, imap, flush, ingest, thread, pinned, pull, offline, online };
}

async function pair(clock = () => NOW, before?: (A: Awaited<ReturnType<typeof mac>>) => Promise<void>) {
  const share = new FakeShare();
  share.now = clock;
  const keys = await shareKeys();
  const A = await mac(share, keys, "inst_aaaaaaaa", "SQL", clock);
  const B = await mac(share, keys, "inst_bbbbbbbb", "IndexedDB", clock);
  await before?.(A);
  await A.engine.pull();
  await B.engine.pull();
  return { share, A, B };
}

/** the same Gmail conversation on a Mac */
const gmailThread = (account: Account, id: string, n = 2) => Array.from({ length: n }, (_, i) => mail(account.id, { providerMsgId: `${id}-${i}`, providerThreadId: id, rfcMessageId: `${id}-${i}@g`, date: NOW - DAY + i * 1000 }));

describe("plan 348's pins, reminders and Needs you between a SQLite Mac and an IndexedDB one", () => {
  it("a pin and an unpin travel both ways through Pins' own command, under Gmail's thread id; nothing comes back", async () => {
    const { share, A, B } = await pair();
    await A.ingest(gmailThread(A.gmail, "G1"));
    await B.ingest(gmailThread(B.gmail, "G1"));
    const [a, b] = [await A.thread("G1-0"), await B.thread("G1-0")];
    await A.backend.pins.add([a]);
    // Gmail's thread id names it; its anchors are its messages' ids, the earliest first
    expect(await A.store.syncRecords.get(ACCOUNT, PIN_KIND, recordKey({ kind: "gmail", email: ANA }, "t:G1"))).toMatchObject({ holds: `gmail\u0000${ANA}`, anchors: ["G1-0", "G1-1"], threadId: a });
    await A.flush();
    await B.pull();
    expect(await B.pinned()).toEqual(new Set([b]));
    expect(await B.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
    // a pin lasts; an unpin expires on the server after 120 days
    expect(ttl(share.ofKind(PIN_KIND)[0]!)).toBeUndefined();
    await B.backend.pins.remove([b]);
    await B.flush();
    await A.pull();
    expect(await A.pinned()).toEqual(new Set());
    expect(ttl(share.ofKind(PIN_KIND)[0]!)).toBe(120 * DAY);
  });

  it("a reminder set, replaced and cleared; the newest wins whatever order the two Macs pushed in", async () => {
    let clock = NOW;
    const { share, A, B } = await pair(() => clock);
    await A.ingest(gmailThread(A.gmail, "R1"));
    await B.ingest(gmailThread(B.gmail, "R1"));
    const [a, b] = [await A.thread("R1-0"), await B.thread("R1-0")];
    await A.backend.reminders.set([a], NOW + DAY, "always");
    await A.flush();
    await B.pull();
    expect(await B.store.reminders.list()).toEqual([{ threadId: b, dueAt: NOW + DAY, kind: "always", setAt: NOW }]);
    // both change it offline: B later; whichever pushes first, both end with B's
    clock += 1000;
    await A.backend.reminders.set([a], NOW + 2 * DAY, "noReply");
    clock += 1000;
    await B.backend.reminders.clear([b], false);
    await B.flush();
    await A.flush();
    await A.pull();
    await B.pull();
    expect(await A.store.reminders.list()).toEqual([]);
    expect(await B.store.reminders.list()).toEqual([]);
    // a clear expires on the server after 120 days; a set lasts
    expect(ttl(share.ofKind(REMINDER_KIND)[0]!)).toBe(120 * DAY);
  });

  it("Needs you: Done on one Mac clears the waiting fact on the other; its Undo travels as a clear", async () => {
    const { share, A, B } = await pair();
    const talk = (account: Account) => [
      mail(account.id, { providerMsgId: "w-out", providerThreadId: "W", rfcMessageId: "w-out@g", from: me, to: [bob], isSent: true, isRead: true, date: NOW - DAY - 500 }),
      mail(account.id, { providerMsgId: "w-in", providerThreadId: "W", rfcMessageId: "w-in@g", inReplyTo: "w-out@g", references: ["w-out@g"], date: NOW - DAY }),
    ];
    await A.ingest(talk(A.gmail));
    await B.ingest(talk(B.gmail));
    const since = async (m: typeof A, t: number) => (await m.store.threads.summaries([t]))[0]!.waitingSince ?? null;
    const [a, b] = [await A.thread("w-in"), await B.thread("w-in")];
    expect(await since(B, b)).toBe(NOW - DAY);
    const message = (await A.store.debug.snapshot()).messages.find((m) => m.providerMsgId === "w-in")!.id;
    const { undoId } = await A.backend.today.waitingAct({ threadId: a, since: NOW - DAY, message, rev: 0, action: "done" });
    expect(await A.store.syncRecords.get(ACCOUNT, NEEDS_YOU_KIND, recordKey({ kind: "gmail", email: ANA }, "w-in"))).toMatchObject({ anchors: ["w-in"] });
    await A.flush();
    await B.pull();
    expect(await since(B, b)).toBeNull();
    await A.backend.today.waitingUndo(undoId);
    await A.flush();
    await B.pull();
    expect(await since(B, b)).toBe(NOW - DAY);
    // every Needs you record expires 120 days after its last write
    expect(ttl(share.ofKind(NEEDS_YOU_KIND)[0]!)).toBe(120 * DAY);
  });

  it("a record for mail not here yet waits, and applies when the mail arrives; past 30 days it's dropped", async () => {
    let clock = NOW;
    const { A, B } = await pair(() => clock);
    await A.ingest(gmailThread(A.gmail, "L1"));
    await A.ingest(gmailThread(A.gmail, "L2"));
    await A.backend.pins.add([await A.thread("L1-0"), await A.thread("L2-0")]);
    await A.flush();
    await B.pull();
    expect(await B.pinned()).toEqual(new Set());
    expect((await B.store.syncRecords.waiting(ACCOUNT, ["L1-0", "L2-1"])).length).toBe(2);
    await B.ingest(gmailThread(B.gmail, "L1"));
    expect(await B.pinned()).toEqual(new Set([await B.thread("L1-0")]));
    expect((await B.store.syncRecords.get(ACCOUNT, PIN_KIND, recordKey({ kind: "gmail", email: ANA }, "t:L1")))!.threadId).toBe(await B.thread("L1-0"));
    // L2's mail comes 31 days later: its record was dropped by then
    clock += 31 * DAY;
    await B.backend.threadSync.prune();
    expect(await B.store.syncRecords.waiting(ACCOUNT, ["L2-0"])).toEqual([]);
    await B.ingest(gmailThread(B.gmail, "L2"));
    expect(await B.pinned()).toEqual(new Set([await B.thread("L1-0")]));
  });

  it("IMAP threads formed differently: a reply before its parent, a late merge, two ids folded alike on both Macs", async () => {
    let clock = NOW;
    const { A, B } = await pair(() => clock);
    // A has the whole conversation; B has the first and last message, the last naming only the middle one: two threads
    const [x1, x2, x3] = ["x1@i", "x2@i", "x3@i"];
    const conv = (account: Account, which: number[]) =>
      [
        mail(account.id, { providerMsgId: `${account.id}-x1`, rfcMessageId: x1, date: NOW - 3000 }),
        mail(account.id, { providerMsgId: `${account.id}-x2`, rfcMessageId: x2, inReplyTo: x1, references: [x1], date: NOW - 2000 }),
        mail(account.id, { providerMsgId: `${account.id}-x3`, rfcMessageId: x3, inReplyTo: x2, references: [x2], date: NOW - 1000 }),
      ].filter((_, i) => which.includes(i));
    await A.ingest(conv(A.imap, [0, 1, 2]));
    // B: the reply came before its parent, and the middle one never did
    await B.ingest(conv(B.imap, [2]));
    await B.ingest(conv(B.imap, [0]));
    const [b1, b3] = [await B.thread(`${B.imap.id}-x1`), await B.thread(`${B.imap.id}-x3`)];
    expect(b1).not.toBe(b3);
    const a = await A.thread(`${A.imap.id}-x1`);
    // A pins (its key: the earliest message, x1; anchors x1 and the newest)
    await A.backend.pins.add([a]);
    const imapRef = { kind: "imap", email: "ana@imap.example" };
    expect((await A.store.syncRecords.get(ACCOUNT, PIN_KIND, recordKey(imapRef, `m:${x1}`)))!.anchors).toEqual([x1, x3, x2]);
    await A.flush();
    await B.pull();
    // the first anchor B holds: x1's thread
    expect(await B.pinned()).toEqual(new Set([b1]));
    // B unpins x3's conversation, under its own earliest key there (x3), while A, offline, pins again under x1
    clock += 1000;
    B.offline();
    await B.backend.pins.add([b3]);
    B.online();
    clock += 1000;
    await B.backend.pins.remove([b3]);
    expect(await B.store.syncRecords.get(ACCOUNT, PIN_KIND, recordKey(imapRef, `m:${x3}`))).toMatchObject({ value: expect.stringContaining('"pinned":false') });
    await B.flush();
    await A.pull();
    // x3's record names A's thread too (by its anchor): the newest of the thread's two records wins, unpinned
    expect(await A.pinned()).toEqual(new Set());
    // a late merge on B: the middle message joins its two threads; the survivor's records fold (newest: unpinned)
    await B.ingest(conv(B.imap, [1]));
    const merged = await B.thread(`${B.imap.id}-x2`);
    expect(await B.thread(`${B.imap.id}-x1`)).toBe(merged);
    expect(await B.thread(`${B.imap.id}-x3`)).toBe(merged);
    expect(await B.pinned()).toEqual(new Set());
    // A pins again: written under both ids its thread has; both Macs end pinned
    clock += 1000;
    await A.backend.pins.add([a]);
    expect((await A.store.syncRecords.byThread(ACCOUNT, a)).filter((r) => r.kind === PIN_KIND).map((r) => r.key).sort()).toEqual([recordKey(imapRef, `m:${x1}`), recordKey(imapRef, `m:${x3}`)]);
    await A.flush();
    await B.pull();
    expect(await B.pinned()).toEqual(new Set([merged]));
    expect(await A.pinned()).toEqual(new Set([a]));
  });

  it("an IMAP Message-ID two messages share names nothing: the pin stays on this Mac", async () => {
    const { A } = await pair();
    await A.ingest([mail(A.imap.id, { providerMsgId: "d1", rfcMessageId: "dup@i" }), mail(A.imap.id, { providerMsgId: "d2", rfcMessageId: "dup@i", inReplyTo: "dup@i", references: ["dup@i"] })]);
    const t = await A.thread("d1");
    await A.backend.pins.add([t]);
    expect(await A.pinned()).toEqual(new Set([t]));
    expect(await A.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
    expect(await A.backend.threadSync.threadRef(t)).toBeNull();
  });

  it("a full list never refuses a swap that came in one page: clears apply before additions", async () => {
    const { A, B } = await pair();
    const ids = Array.from({ length: PINS_MAX + 1 }, (_, i) => `F${i}`);
    for (const m of [A, B]) await m.ingest(ids.map((id) => mail(m.gmail.id, { providerMsgId: `${id}-0`, providerThreadId: id })));
    const first = await Promise.all(ids.slice(0, PINS_MAX).map((id) => A.thread(`${id}-0`)));
    await A.backend.pins.add(first);
    await A.flush();
    await B.pull();
    expect((await B.pinned()).size).toBe(PINS_MAX);
    // one out, the last in: one push, one page on B
    await A.backend.pins.remove([first[0]!]);
    await A.backend.pins.add([await A.thread(`${ids.at(-1)}-0`)]);
    await A.flush();
    await B.pull();
    const onB = await B.pinned();
    expect(onB.size).toBe(PINS_MAX);
    expect(onB.has(await B.thread(`${ids[0]}-0`))).toBe(false);
    expect(onB.has(await B.thread(`${ids.at(-1)}-0`))).toBe(true);
  });

  it("the first upload: pins and reminders made before syncing go up once, and apply on the other Mac", async () => {
    const { A, B } = await pair(undefined, async (A) => {
      A.offline();
      await A.ingest(gmailThread(A.gmail, "U1"));
      await A.backend.pins.add([await A.thread("U1-0")]);
      await A.backend.reminders.set([await A.thread("U1-0")], NOW + DAY, "always");
      A.online();
      expect(await A.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
    });
    await A.flush();
    await B.ingest(gmailThread(B.gmail, "U1"));
    await B.pull();
    expect(await B.pinned()).toEqual(new Set([await B.thread("U1-0")]));
    expect((await B.store.reminders.list()).map((r) => r.dueAt)).toEqual([NOW + DAY]);
  });

  it("A9: a reminder set after a clear, and Needs you after an Undo, arrive whole: nothing of the clear is kept", async () => {
    let clock = NOW;
    const { A, B } = await pair(() => clock);
    await A.ingest(gmailThread(A.gmail, "W9"));
    await B.ingest(gmailThread(B.gmail, "W9"));
    const [a, b] = [await A.thread("W9-0"), await B.thread("W9-0")];
    await A.backend.reminders.set([a], NOW + DAY, "always");
    clock += 1000;
    await A.backend.reminders.clear([a], false);
    clock += 1000;
    await A.backend.reminders.set([a], NOW + 2 * DAY, "always");
    expect(JSON.parse((await A.store.syncRecords.byThread(ACCOUNT, a)).find((r) => r.kind === REMINDER_KIND)!.value)).toEqual({ due: NOW + 2 * DAY, kind: "always", set: clock });
    await A.flush();
    await B.pull();
    expect((await B.store.reminders.list()).map((r) => [r.threadId, r.dueAt])).toEqual([[b, NOW + 2 * DAY]]);
  });

  it("A11: an exact Undo of two pins clears only the one it took off; the other, pinned again since, stays pinned everywhere", async () => {
    let clock = NOW;
    const { A, B } = await pair(() => clock);
    for (const [writer, reader] of [
      [A, B],
      [B, A],
    ] as const) {
      const id = `X${writer === A ? "a" : "b"}`;
      for (const m of [A, B]) await m.ingest([...gmailThread(m.gmail, `${id}1`), ...gmailThread(m.gmail, `${id}2`)]);
      const [w1, w2] = [await writer.thread(`${id}1-0`), await writer.thread(`${id}2-0`)];
      clock += 1000;
      const made = (await writer.backend.pins.add([w1, w2]))!;
      // the second is unpinned and pinned again (a new pin), then the first act is undone, exactly
      clock += 1000;
      await writer.backend.pins.remove([w2]);
      clock += 1000;
      await writer.backend.pins.add([w2]);
      await writer.backend.pins.restore(made, []);
      expect(await writer.pinned()).toEqual(new Set([w2]));
      await writer.flush();
      await reader.pull();
      expect(await reader.pinned()).toEqual(new Set([await reader.thread(`${id}2-0`)]));
      await writer.backend.pins.remove([w2]);
      await writer.flush();
      await reader.pull();
    }
  });

  it("A12: pins past the cap settle the same on both Macs, the newest kept; a clear brings back the one left out", async () => {
    let clock = NOW;
    const { A, B } = await pair(() => clock);
    const ids = Array.from({ length: PINS_MAX + 1 }, (_, i) => `C${i}`);
    for (const m of [A, B]) await m.ingest(ids.map((id) => mail(m.gmail.id, { providerMsgId: `${id}-0`, providerThreadId: id })));
    // 99 pinned on A, each a moment apart, and on B through the records
    for (const id of ids.slice(0, PINS_MAX - 1)) {
      clock += 1000;
      await A.backend.pins.add([await A.thread(`${id}-0`)]);
    }
    await A.flush();
    await B.pull();
    // each pins one more while apart: A the 100th, B (later) the 101st
    clock += 1000;
    await A.backend.pins.add([await A.thread(`${ids[PINS_MAX - 1]}-0`)]);
    clock += 1000;
    await B.backend.pins.add([await B.thread(`${ids[PINS_MAX]}-0`)]);
    await A.flush();
    await B.flush();
    await A.pull();
    await B.pull();
    const names = async (m: typeof A) => {
      const byThread = new Map(await Promise.all(ids.map(async (id) => [await m.thread(`${id}-0`), id] as const)));
      return new Set([...(await m.pinned())].map((t) => byThread.get(t)));
    };
    const newest = new Set(ids.slice(1));
    expect(await names(A)).toEqual(newest);
    expect(await names(B)).toEqual(newest);
    // A unpins B's: the oldest, left out, comes back on both
    clock += 1000;
    await A.backend.pins.remove([await A.thread(`${ids[PINS_MAX]}-0`)]);
    await vi.waitFor(async () => expect(await names(A)).toEqual(new Set(ids.slice(0, PINS_MAX))));
    await A.flush();
    await B.pull();
    expect(await names(B)).toEqual(new Set(ids.slice(0, PINS_MAX)));
  });

  it("G10c: a pinned conversation whose mail isn't here yet, recorded under two of its ids, takes one place under the cap", async () => {
    let clock = NOW;
    const { A, B } = await pair(() => clock);
    const ids = Array.from({ length: PINS_MAX }, (_, i) => `P${i}`);
    for (const m of [A, B]) await m.ingest(ids.map((id) => mail(m.gmail.id, { providerMsgId: `${id}-0`, providerThreadId: id })));
    for (const id of ids) {
      clock += 1000;
      await A.backend.pins.add([await A.thread(`${id}-0`)]);
    }
    await A.flush();
    await B.pull();
    expect((await B.pinned()).size).toBe(PINS_MAX);
    // an IMAP conversation neither Mac has yet, pinned newest elsewhere: its records under both ids it had there
    clock += 1000;
    const holds = { kind: "imap", email: "ana@imap.example" };
    for (const key of ["m:z1@i", "m:z3@i"]) await A.engine.writeLocal(PIN_KIND, recordKey(holds, key), { value: { pinned: true, at: clock } }, { holds, anchors: ["z1@i", "z3@i"] });
    await A.flush();
    await B.pull();
    // the oldest one of B's makes room for it, and only one
    const onB = await B.pinned();
    expect(onB.size).toBe(PINS_MAX - 1);
    expect(onB.has(await B.thread(`${ids[0]}-0`))).toBe(false);
    expect(onB.has(await B.thread(`${ids[1]}-0`))).toBe(true);
  });

  it("G13: an IMAP Message-ID two messages share here names neither: a record about it waits rather than landing on one", async () => {
    const { A, B } = await pair();
    await A.ingest([mail(A.imap.id, { providerMsgId: "s1", rfcMessageId: "same@i" })]);
    // B holds two messages with that Message-ID, in two conversations
    await B.ingest([mail(B.imap.id, { providerMsgId: "s1", rfcMessageId: "same@i", subject: "One" }), mail(B.imap.id, { providerMsgId: "s2", rfcMessageId: "same@i", subject: "Two" })]);
    await A.backend.pins.add([await A.thread("s1")]);
    await A.flush();
    await B.pull();
    expect(await B.pinned()).toEqual(new Set());
    const key = recordKey({ kind: "imap", email: "ana@imap.example" }, "same@i");
    expect(await B.backend.threadSync.resolveMessage({ key, holds: `imap\u0000ana@imap.example` })).toBeNull();
  });
});
