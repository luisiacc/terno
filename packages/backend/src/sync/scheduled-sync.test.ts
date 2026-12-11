/**
 * Plan 371: Send later kept by every device, between two Macs on one Terno account, one on SQLite and one on IndexedDB,
 * each a real backend against the fake share server (Neon's test list, revision 11): both awake at the send's time and
 * exactly one sends; an edit (Edit message unschedules) tombstones the other's copy; a claimer gone quiet leaves it
 * unknown on both and never resent, until its late report settles it; too large stays here and says so; without Pro,
 * nothing is published; Pro lapsed at its time, it's cancelled there first and goes from here; and the perf line, one
 * record write and one put when scheduled, one claim when due.
 */
import "fake-indexeddb/auto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IdbMailStore } from "@terno/idb";
import { demoRegistry } from "@terno/mail";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "../backend";
import type { IncomingMessage } from "@terno/store";
import type { ComposeSendParams } from "../scheduled";
import { RecordsEngine } from "./engine";
import { SCHED_KIND, SCHED_PART_KIND } from "./kinds/scheduled";
import { FakeShare } from "./testing/fake-share";
import { ACCOUNT, access, shareKeys, yieldTurn } from "./testing/fixtures";
import { ShareTransport, TimeSync } from "./transport";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const c of cleanups.splice(0).reverse()) await c();
});

type Kind = "SQL" | "IndexedDB";
const ANA = "ana@example.com";
const NOW = Date.UTC(2026, 11, 11, 9);
const HOUR = 3_600_000;
const bob = { name: "Bob", email: "bob@people.test" };

async function mac(share: FakeShare, keys: Awaited<ReturnType<typeof shareKeys>>, install: string, kind: Kind, clock: { now: number }, o: { pro?: boolean } = {}) {
  const now = () => clock.now;
  const dir = mkdtempSync(join(tmpdir(), "terno-shared-sends-"));
  const platform = { uuid: () => crypto.randomUUID(), yield: () => new Promise<void>((r) => setImmediate(r)) };
  const idb = kind === "IndexedDB" ? await IdbMailStore.open({ name: crypto.randomUUID(), factory: indexedDB, instantSearch: false, platform }) : undefined;
  const backend = new Backend({ dbPath: join(dir, "m.db"), store: idb, platform: idb ? platform : undefined, version: "t", cipher: plaintextCipher, providers: demoRegistry, autoSync: false, now, log: () => {} });
  await backend.store.ready;
  await backend.ready;
  const gmail = (await backend.store.accounts.create({ kind: "gmail", email: ANA, displayName: "Ana", color: "brown", now: 0 })).account;
  if (!share.verifyKey) {
    share.epoch = 1;
    share.verifyKey = keys.verifyKey;
  }
  share.devices.set(install, { addedAt: share.now(), seenAt: null });
  const time = new TimeSync();
  const acc = access(share, install, o);
  const engine = new RecordsEngine({
    acct: ACCOUNT, installId: install, epoch: share.epoch, keys, store: backend.store.syncRecords, registry: backend.syncKinds, time,
    transport: async () => new ShareTransport(acc, time, () => {}, now),
    heldAccounts: async () => (await backend.store.accounts.list()).map((a) => ({ kind: a.kind, email: a.email })),
    stopped: () => {}, now, yieldTurn, log: () => {},
  });
  // Devices, as while paired with syncing on
  const records = vi.spyOn(backend.devices, "records").mockReturnValue(engine);
  vi.spyOn(backend.devices, "homesLink").mockResolvedValue(engine);
  const standing = vi.spyOn(backend.devices, "standing").mockReturnValue("paired");
  backend.scheduledSync.started();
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
  /** a draft scheduled as Send later does (compose.schedule's own path) */
  const schedule = async (sendAt: number, over: Partial<ComposeSendParams> = {}) => {
    const d = (await store.drafts.save({ accountId: gmail.id, to: [bob], cc: [], subject: "Lunch", bodyText: "Friday?" }, clock.now))!;
    const params = { accountId: gmail.id, to: [bob], cc: [], bcc: [], subject: "Lunch", bodyText: "Friday?", draftId: d.id, draftGeneration: d.generation ?? "", draftRevision: d.revision, ...over } as ComposeSendParams & { draftId: number; draftGeneration: string; draftRevision: number };
    expect(await backend.scheduled.schedule(params, sendAt)).toBe("ok");
    return d.id;
  };
  const sends = async () => (await store.ops.recent(50)).filter((op) => op.kind === "send");
  /** the queued send went (the ops worker's success), and its claim reports it */
  const delivered = async () => {
    const [op] = await sends();
    await store.ops.claimReady(clock.now, 20);
    await store.ops.complete(op!.id, { providerMsgId: `g-${install}` }, clock.now);
    backend.scheduledSync.opSettled((await store.ops.get(op!.id))!);
    await vi.waitFor(async () => expect(await store.sharedSends.reports.list()).toEqual([]));
  };
  return { backend, engine, store, gmail, flush, schedule, sends, delivered, records, standing, install };
}

async function pair(o: { pro?: boolean } = {}) {
  const clock = { now: NOW };
  const share = new FakeShare();
  share.now = () => clock.now;
  const keys = await shareKeys();
  const A = await mac(share, keys, "inst_aaaaaaaa", "SQL", clock, o);
  const B = await mac(share, keys, "inst_bbbbbbbb", "IndexedDB", clock, o);
  return { share, clock, A, B };
}

type Mac = Awaited<ReturnType<typeof mac>>;
const calls = (share: FakeShare, route: string, m: Mac) => share.calls.filter((c) => c.route === route && c.installId === m.install).length;
/** A's send published, taken in by B */
async function published(share: FakeShare, A: Mac, B: Mac) {
  await vi.waitFor(() => expect(share.sends.size).toBe(1));
  await A.flush();
  await B.engine.pull();
  await vi.waitFor(async () => expect(await B.store.sharedSends.list()).toHaveLength(1));
  return [...share.sends.keys()][0]!;
}

describe("plan 371: Send later kept by every device, a SQLite Mac and an IndexedDB one", () => {
  it("both awake at its time, the scheduling Mac first: it alone sends, with its Message-ID; the other drops its copy; one put and one claim", async () => {
    const { share, clock, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    const row = (await A.store.scheduled.get(draftId))!;
    expect(row).toMatchObject({ syncId: sendId, syncRev: 1, messageId: expect.stringMatching(/@example\.com$/) });
    // the perf line: one record and one part written, one put
    expect(share.ofKind(SCHED_KIND)).toHaveLength(1);
    expect(share.ofKind(SCHED_PART_KIND)).toHaveLength(1);
    expect(calls(share, "sends/set", A)).toBe(1);
    // B lists it as another device's (Cancel only), and A's own as shared (nothing more to say)
    expect((await B.backend.scheduled.refresh()).elsewhere).toEqual([expect.objectContaining({ sendId, subject: "Lunch", to: [bob], accountId: B.gmail.id })]);
    expect((await A.backend.scheduled.refresh()).items[0]).not.toHaveProperty("here");
    // early on B: nothing is claimed
    await B.backend.scheduledSync.wake();
    expect(calls(share, "sends/claim", B)).toBe(0);
    clock.now = NOW + HOUR;
    await A.backend.scheduled.refresh();
    const [sent] = await A.sends();
    expect(JSON.parse(sent!.payload_json)).toMatchObject({ messageId: row.messageId, to: [bob], subject: "Lunch" });
    expect(calls(share, "sends/claim", A)).toBe(1);
    // B, awake too, is refused: it never sends
    await B.backend.scheduledSync.wake();
    expect(await B.sends()).toEqual([]);
    expect(share.sends.get(sendId)).toMatchObject({ state: "claimed", holder: A.install });
    // A's send went: reported (sealed), its records tombstoned, and B's copy goes with them
    await A.delivered();
    expect(share.sends.get(sendId)).toMatchObject({ state: "sent" });
    await A.flush();
    await B.engine.pull();
    await vi.waitFor(async () => expect(await B.store.sharedSends.list()).toEqual([]));
    expect(await B.sends()).toEqual([]);
    expect(calls(share, "sends/claim", A)).toBe(1);
  });

  it("both awake, the other Mac first: it sends the same message, threaded as scheduled, and the scheduling Mac's draft goes once it reads the outcome", async () => {
    const { share, clock, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR, { bodyHtml: "<p>Friday?</p>" });
    const sendId = await published(share, A, B);
    const row = (await A.store.scheduled.get(draftId))!;
    clock.now = NOW + HOUR;
    await B.backend.scheduledSync.wake();
    const [sent] = await B.sends();
    expect(JSON.parse(sent!.payload_json)).toMatchObject({ messageId: row.messageId, to: [bob], subject: "Lunch", text: "Friday?", html: "<p>Friday?</p>" });
    // queued without a draft: the row the claim held went with it
    expect(await B.store.sharedSends.list()).toEqual([]);
    // A, awake too, is refused and keeps its draft until it knows
    await A.backend.scheduled.refresh();
    expect(await A.sends()).toEqual([]);
    expect(await A.store.scheduled.get(draftId)).not.toBeNull();
    await B.delivered();
    await B.flush();
    // the tombstone B wrote makes A ask the object: sent, so its draft goes
    await A.engine.pull();
    await vi.waitFor(async () => expect(await A.store.scheduled.get(draftId)).toBeNull());
    expect((await A.store.drafts.list()).map((d) => d.id)).not.toContain(draftId);
    expect(await A.sends()).toEqual([]);
    expect(share.sends.get(sendId)).toMatchObject({ state: "sent", holder: B.install });
  });

  it("Edit message (it unschedules) tombstones the other Mac's copy, and the object refuses any claim from then", async () => {
    const { share, clock, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    expect(await A.backend.scheduled.cancel(draftId)).toBe(true);
    expect(share.sends.get(sendId)).toMatchObject({ state: "cancelled" });
    await A.flush();
    await B.engine.pull();
    await vi.waitFor(async () => expect(await B.store.sharedSends.list()).toEqual([]));
    expect(share.ofKind(SCHED_KIND)).toHaveLength(1);
    clock.now = NOW + HOUR;
    await B.backend.scheduledSync.wake();
    await A.backend.scheduled.refresh();
    expect([...(await A.sends()), ...(await B.sends())]).toEqual([]);
    // the draft is a draft again on A
    expect((await A.store.drafts.list()).map((d) => d.id)).toContain(draftId);
  });

  it("a new time raises the revision and puts it again; no part is sent twice", async () => {
    const { share, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    const parts = share.ofKind(SCHED_PART_KIND).map((r) => r.hlc);
    expect(await A.backend.scheduled.reschedule(draftId, NOW + 2 * HOUR)).toBe(true);
    await vi.waitFor(() => expect(share.sends.get(sendId)).toMatchObject({ revision: 2, sendAt: NOW + 2 * HOUR }));
    await A.flush();
    expect(share.ofKind(SCHED_PART_KIND).map((r) => r.hlc)).toEqual(parts);
    await B.engine.pull();
    await vi.waitFor(async () => expect(await B.store.sharedSends.get(sendId)).toMatchObject({ revision: 2, sendAt: NOW + 2 * HOUR }));
  });

  it("the claimer goes quiet after queueing: unknown on both, never sent again, until its late report settles it", async () => {
    const { share, clock, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    clock.now = NOW + HOUR;
    await B.backend.scheduledSync.wake();
    expect(await B.sends()).toHaveLength(1);
    // B is never heard from again for 10 minutes
    clock.now = NOW + HOUR + 11 * 60_000;
    await A.backend.scheduled.refresh();
    const snapshot = await A.backend.scheduled.refresh();
    expect(snapshot.items).toEqual([expect.objectContaining({ draftId, unsure: true })]);
    expect(await A.sends()).toEqual([]);
    expect(share.sends.get(sendId)).toMatchObject({ state: "claimed", holder: B.install });
    // later looks and wakes claim nothing more
    clock.now += HOUR;
    await A.backend.scheduledSync.wake();
    await A.backend.scheduled.refresh();
    expect(calls(share, "sends/claim", A)).toBe(1);
    expect(await A.sends()).toEqual([]);
    // B's send did go: its late report settles it, and A's draft goes
    await B.delivered();
    await A.backend.scheduledSync.wake();
    await vi.waitFor(async () => expect(await A.store.scheduled.get(draftId)).toBeNull());
    expect(await A.sends()).toEqual([]);
  });

  it("unknown, then its Message-ID turns up in Sent after a sync: it was sent after all, and the draft goes", async () => {
    const { share, clock, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    await published(share, A, B);
    clock.now = NOW + HOUR;
    await B.backend.scheduledSync.wake();
    expect(await B.sends()).toHaveLength(1);
    clock.now = NOW + HOUR + 11 * 60_000;
    expect((await A.backend.scheduled.refresh()).items).toEqual([expect.objectContaining({ draftId, unsure: true })]);
    // not in Sent yet: still unknown, never taken as not sent
    await A.backend.scheduledSync.wake();
    expect(await A.store.scheduled.get(draftId)).not.toBeNull();
    const { messageId } = (await A.store.scheduled.get(draftId))!;
    const copy: IncomingMessage = {
      accountId: A.gmail.id, providerMsgId: "sent-1", providerThreadId: null, rfcMessageId: messageId!, inReplyTo: null, references: [], from: { name: "Ana", email: ANA }, to: [bob], cc: [], bcc: [],
      subject: "Lunch", date: NOW + HOUR, snippet: "", bodyText: "Friday?", bodyHtml: null, bodyState: "full", listId: null, isRead: true, isStarred: false,
      inInbox: false, isSent: true, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 100,
    };
    await A.backend.ingestSliced([copy], false);
    await A.backend.scheduledSync.wake();
    await vi.waitFor(async () => expect(await A.store.scheduled.get(draftId)).toBeNull());
    expect((await A.store.drafts.list()).map((d) => d.id)).not.toContain(draftId);
    expect(await A.sends()).toEqual([]);
  });

  it("leaving sync cancels each shared send on the object first; it's then this Mac's alone, and the other's copy goes", async () => {
    const { share, clock, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    await A.backend.scheduledSync.leaveSync();
    expect(share.sends.get(sendId)).toMatchObject({ state: "cancelled" });
    expect(await A.store.scheduled.get(draftId)).toMatchObject({ syncId: null });
    await A.flush();
    await B.engine.pull();
    await vi.waitFor(async () => expect(await B.store.sharedSends.list()).toEqual([]));
    // no longer syncing: at its time it goes from here, asking no one
    A.records.mockReturnValue(null);
    A.standing.mockReturnValue("off");
    const claims = calls(share, "sends/claim", A);
    clock.now = NOW + HOUR;
    await A.backend.scheduled.refresh();
    expect(await A.sends()).toHaveLength(1);
    expect(calls(share, "sends/claim", A)).toBe(claims);
    await B.backend.scheduledSync.wake();
    expect(await B.sends()).toEqual([]);
  });

  it("a claim granted but not queued (a store hiccup) is asked again with its own attempt and granted again: it goes once, late", async () => {
    const { share, clock, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    clock.now = NOW + HOUR;
    vi.spyOn(B.store.compose, "queueSend").mockRejectedValueOnce(new Error("disk full"));
    await B.backend.scheduledSync.wake();
    expect(share.sends.get(sendId)).toMatchObject({ state: "claimed", holder: B.install });
    expect(await B.sends()).toEqual([]);
    // past the lapse: unsure on A, which never claims it
    clock.now += 11 * 60_000;
    expect((await A.backend.scheduled.refresh()).items).toEqual([expect.objectContaining({ draftId, unsure: true })]);
    // B, asked again with the attempt it kept, is granted again and sends it once
    await B.backend.scheduledSync.wake();
    expect(await B.sends()).toHaveLength(1);
    expect(calls(share, "sends/claim", B)).toBe(2);
    await B.delivered();
    expect(share.sends.get(sendId)).toMatchObject({ state: "sent" });
    await A.backend.scheduledSync.wake();
    await vi.waitFor(async () => expect(await A.store.scheduled.get(draftId)).toBeNull());
    expect(await A.sends()).toEqual([]);
  });

  it("a claim queued here that can't go for good reports it given back, and the scheduling Mac gets its draft back saying why", async () => {
    const { share, clock, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    clock.now = NOW + HOUR;
    await B.backend.scheduledSync.wake();
    const [op] = await B.sends();
    await B.store.ops.claimReady(clock.now, 20);
    await B.store.ops.fail(op!.id, "The recipient's server refused it.", false, clock.now);
    B.backend.scheduledSync.opSettled((await B.store.ops.get(op!.id))!);
    await vi.waitFor(() => expect(share.sends.get(sendId)).toMatchObject({ state: "givenBack" }));
    await A.backend.scheduledSync.wake();
    await vi.waitFor(async () => expect(await A.store.scheduled.get(draftId)).toBeNull());
    expect((await A.store.drafts.list()).map((d) => d.id)).toContain(draftId);
    expect((await A.backend.scheduled.refresh()).failed).toEqual([expect.objectContaining({ draftId, message: "The recipient's server refused it." })]);
  });

  it("over 4 MB it stays on this Mac and says so; nothing is published", async () => {
    const { share, A } = await pair();
    const size = 4_500_000;
    const ref = await A.store.attachments.create({ accountId: A.gmail.id, filename: "big.bin", mime: "application/octet-stream", size, now: NOW });
    const chunk = 48 * 1024;
    for (let i = 0, at = 0; at < size; i++, at += chunk) await A.store.attachments.append(A.gmail.id, ref.assetId, i, Buffer.alloc(Math.min(chunk, size - at)).toString("base64"));
    await A.store.attachments.seal(A.gmail.id, ref.assetId);
    const draftId = await A.schedule(NOW + HOUR, { attachments: [ref] });
    await vi.waitFor(async () => expect((await A.backend.scheduled.refresh()).items).toEqual([expect.objectContaining({ draftId, here: true })]));
    expect(await A.store.scheduled.get(draftId)).toMatchObject({ syncId: null });
    expect(share.sends.size).toBe(0);
    expect(await A.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
  });

  it("without Pro (no records engine) nothing is published, and nothing is said of it", async () => {
    const { share, A } = await pair({ pro: false });
    A.records.mockReturnValue(null);
    A.standing.mockReturnValue("notPro");
    const draftId = await A.schedule(NOW + HOUR);
    await A.backend.scheduled.refresh();
    await A.backend.scheduledSync.wake();
    expect(await A.store.scheduled.get(draftId)).toMatchObject({ syncId: null });
    expect((await A.backend.scheduled.refresh()).items[0]).not.toHaveProperty("here");
    expect(share.calls.filter((c) => c.route.startsWith("sends/"))).toEqual([]);
    expect(await A.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
  });

  it("Pro lapsed at its time: cancelled on the object first (no Pro needed), it goes from the scheduling Mac alone", async () => {
    const { share, clock, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    // Pro ended: no records engine, a light link for what needs none
    for (const s of share.sessions.values()) s.pro = false;
    A.records.mockReturnValue(null);
    A.standing.mockReturnValue("lapsed");
    clock.now = NOW + HOUR;
    await A.backend.scheduled.refresh();
    expect(share.sends.get(sendId)).toMatchObject({ state: "cancelled" });
    const [sent] = await A.sends();
    expect(JSON.parse(sent!.payload_json)).toMatchObject({ subject: "Lunch" });
    expect(await A.store.scheduled.get(draftId)).toBeNull();
    // the other Mac's claim is refused
    await B.backend.scheduledSync.wake();
    expect(await B.sends()).toEqual([]);
  });

  it("another device's send cancelled from here: Cancel only, and the scheduling Mac gets its draft back quietly", async () => {
    const { share, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    expect(await B.backend.scheduledSync.cancelElsewhere(sendId)).toBe(true);
    expect(share.sends.get(sendId)).toMatchObject({ state: "cancelled" });
    expect((await B.backend.scheduled.refresh()).elsewhere).toBeUndefined();
    await B.flush();
    await A.engine.pull();
    await vi.waitFor(async () => expect(await A.store.scheduled.get(draftId)).toBeNull());
    expect((await A.store.drafts.list()).map((d) => d.id)).toContain(draftId);
    expect((await A.backend.scheduled.refresh()).failed).toEqual([]);
    // cancelling again is the same success
    expect(await B.backend.scheduledSync.cancelElsewhere(sendId)).toBe(true);
  });
});

