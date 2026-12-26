/**
 * Plan 371: Send later kept by every device, between two Macs on one Terno account, one on SQLite and one on IndexedDB,
 * each a real backend against the fake share server (Neon's test list, revision 11): both awake at the send's time and
 * exactly one sends; an edit (Edit message unschedules) tombstones the other's copy; a claimer gone quiet leaves it
 * unknown on both and never resent, until its late report settles it; too large stays here and says so; without Pro,
 * nothing is published; Pro lapsed at its time, it's cancelled there first and goes from here; and the perf line, one
 * record write and one put when scheduled, one claim when due.
 */
import type { ScheduledSnapshot } from "@terno/core/rpc";
import "fake-indexeddb/auto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SENDS_KEEP_MS } from "@terno/cloud-protocol";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { IdbMailStore } from "@terno/idb";
import { demoRegistry } from "@terno/mail";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "../backend";
import type { IncomingMessage } from "@terno/store";
import type { ComposeSendParams } from "../scheduled";
import { RecordsEngine } from "./engine";
import { SCHED_IF_KIND, SCHED_KIND, SCHED_PART_KIND } from "./kinds/scheduled";
import { STUCK_SHOWN_MS, UNCHECKED_MAX_MS } from "../scheduled";
import { msg, threadOf } from "@terno/store/conformance";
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

async function mac(share: FakeShare, keys: Awaited<ReturnType<typeof shareKeys>>, install: string, kind: Kind, clock: { now: number }, o: { pro?: boolean; behind?: number; oddTrip?: boolean } = {}) {
  // this Mac's own clock: `behind` the server's by this much
  const now = () => clock.now - (o.behind ?? 0);
  // plan 574: each request's round trip a millisecond long (an odd one: its half is a fraction)
  let trip = 0;
  const tripNow = o.oddTrip ? () => now() + (trip++ % 2) : now;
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
    transport: async () => new ShareTransport(acc, time, () => {}, tripNow),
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
  // the windows' way in: the real handlers
  const [c, srv] = createMemoryTransportPair();
  backend.connect(srv, { clientId: `r-${install}`, origin: "renderer" });
  const client = new RpcClient(c);
  const flush = async () => {
    await engine.push();
    await vi.waitFor(async () => expect(await store.syncRecords.outbox.count(ACCOUNT)).toBe(0));
  };
  /** a draft scheduled as Send later does (compose.schedule's own path) */
  const schedule = async (sendAt: number, over: Partial<ComposeSendParams> = {}) => {
    const d = (await store.drafts.save({ accountId: gmail.id, sendAs: over.sendAs, to: [bob], cc: [], subject: "Lunch", bodyText: "Friday?" }, clock.now))!;
    const params = { accountId: gmail.id, to: [bob], cc: [], bcc: [], subject: "Lunch", bodyText: "Friday?", draftId: d.id, draftGeneration: d.generation ?? "", draftRevision: d.revision, ...over } as ComposeSendParams & { draftId: number; draftGeneration: string; draftRevision: number };
    expect(await backend.scheduled.schedule(params, sendAt)).toBe("ok");
    return d.id;
  };
  /** the sends/* routes refused, as when Terno can't be reached (null: reachable again) */
  const down = (on: boolean) => {
    const others = share.before;
    share.before = on ? (route, body, who) => (who === install && route.startsWith("sends/") ? Response.json({ error: "network" }, { status: 503 }) : others?.(route, body, who)) : null;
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
  return { backend, engine, store, gmail, client, flush, schedule, sends, delivered, down, records, standing, install };
}

async function pair(o: { pro?: boolean; behind?: number; oddTrip?: boolean } = {}) {
  const clock = { now: NOW };
  const share = new FakeShare();
  share.now = () => clock.now;
  const keys = await shareKeys();
  const A = await mac(share, keys, "inst_aaaaaaaa", "SQL", clock, { pro: o.pro, behind: o.behind, oddTrip: o.oddTrip });
  const B = await mac(share, keys, "inst_bbbbbbbb", "IndexedDB", clock, { pro: o.pro });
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
  it("plan 487: a publisher overtaken by an alias replacement cannot share the earlier primary message", async () => {
    const { A, share } = await pair();
    const alias = { name: "Help", email: "help@example.test", isDefault: false };
    await A.store.accounts.update(A.gmail.id, { sendAs: [alias] });
    const threading = A.store.compose.threading;
    vi.spyOn(A.store.compose, "threading").mockImplementationOnce(async (p) => {
      const result = await threading(p);
      const id = p.draftId!;
      const row = (await A.store.scheduled.get(id))!;
      const params = JSON.parse(row.paramsJson) as ComposeSendParams;
      await A.store.scheduled.delete(id);
      const d = (await A.store.drafts.save({ id, generation: params.draftGeneration, baseRevision: params.draftRevision, accountId: A.gmail.id, sendAs: alias.email, to: [bob], cc: [], subject: "Lunch", bodyText: "Friday?" }, NOW))!;
      const paramsJson = JSON.stringify({ ...params, sendAs: alias.email, draftRevision: d.revision });
      await A.store.scheduled.put({ ...row, paramsJson, sendAs: alias.email, accountId: A.gmail.id, revision: d.revision, generation: d.generation! }, { count: 10, bytes: 10000 });
      return result;
    });
    const id = await A.schedule(NOW + HOUR);
    await A.backend.scheduledSync.scheduled(id);
    expect(await A.store.scheduled.get(id)).toMatchObject({ syncId: null, paramsJson: expect.stringContaining(alias.email) });
    expect(share.sends.size).toBe(0);
  });

  it("plan 487: an alias schedule stays here and queues the verified sender at its time", async () => {
    const { share, clock, A } = await pair();
    const alias = { name: "Help", email: "help@example.test", isDefault: false };
    await A.store.accounts.update(A.gmail.id, { sendAs: [alias] });
    const draftId = await A.schedule(NOW + HOUR, { sendAs: alias.email });
    await A.backend.scheduledSync.scheduled(draftId);
    expect(share.sends.size).toBe(0);
    expect((await A.store.scheduled.get(draftId))!.syncId).toBeNull();
    clock.now += HOUR;
    await A.backend.scheduled.refresh();
    const [sent] = await A.sends();
    expect(JSON.parse(sent!.payload_json).from.email).toBe(alias.email);
  });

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
    expect(await A.client.call("scheduled.cancel", { draftId })).toEqual({ ok: true });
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

  it("leaving sync makes each shared send this Mac's alone on the object first; the other's copy goes", async () => {
    const { share, clock, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    await A.backend.scheduledSync.leaveSync();
    expect(share.sends.get(sendId)).toMatchObject({ state: "local", holder: A.install });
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

  it("Pro lapsed at its time: made this Mac's alone on the object first (no Pro needed), it goes from the scheduling Mac alone", async () => {
    const { share, clock, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    // Pro ended: no records engine, a light link for what needs none
    for (const s of share.sessions.values()) s.pro = false;
    A.records.mockReturnValue(null);
    A.standing.mockReturnValue("lapsed");
    clock.now = NOW + HOUR;
    await A.backend.scheduled.refresh();
    expect(share.sends.get(sendId)).toMatchObject({ state: "local", holder: A.install });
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

describe("plan 371, Astra's review: never twice, never after a cancel or an edit, never lost", () => {
  const drafts = async (m: Mac) => (await m.client.call("drafts.list", {})).map((d) => d.id);

  it("1: back after the object's history ran out, the scheduling Mac never sends it again: unsure, until Sent shows it", async () => {
    const { share, clock, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    clock.now = NOW + HOUR;
    await B.backend.scheduledSync.wake();
    expect(await B.sends()).toHaveLength(1);
    // B's send went, but A never heard; a month on the object has swept the send
    clock.now = NOW + HOUR + SENDS_KEEP_MS + HOUR;
    share.sends.delete(sendId);
    await A.backend.scheduledSync.wake();
    expect((await A.backend.scheduled.refresh()).items).toEqual([expect.objectContaining({ draftId, unsure: true })]);
    await A.backend.scheduled.refresh();
    expect(await A.sends()).toEqual([]);
    expect(share.sends.has(sendId)).toBe(false);
    expect(calls(share, "sends/claim", A)).toBe(0);
  });

  it("2: a second window's Send of a shared scheduled draft is refused, and a local send that lost the race to its publication goes through its claim, once", async () => {
    const { share, clock, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    const d = (await A.store.drafts.list()).find((x) => x.id === draftId)!;
    await expect(A.client.call("compose.send", { accountId: A.gmail.id, to: [bob], cc: [], bcc: [], subject: "Lunch", bodyText: "Friday?", draftId, draftGeneration: d.generation ?? "", draftRevision: d.revision })).rejects.toMatchObject({ code: "STALE", details: { reason: "shared" } });
    expect(await A.sends()).toEqual([]);
    expect(await A.store.scheduled.get(draftId)).toMatchObject({ syncId: sendId });
    // its look read it before it was shared: the plain send is refused, and the next look claims it
    clock.now = NOW + HOUR;
    const row = (await A.store.scheduled.get(draftId))!;
    vi.spyOn(A.store.scheduled, "get").mockResolvedValueOnce({ ...row, syncId: null, syncRev: null, messageId: null });
    await A.backend.scheduled.refresh();
    expect(await A.sends()).toEqual([]);
    expect((await A.backend.scheduled.refresh()).failed).toEqual([]);
    // looked at again a moment later
    clock.now += 2_000;
    await A.backend.scheduled.refresh();
    expect(await A.sends()).toHaveLength(1);
    const [sent] = await A.sends();
    expect(JSON.parse(sent!.payload_json)).toMatchObject({ messageId: row.messageId });
    await B.backend.scheduledSync.wake();
    expect(await B.sends()).toEqual([]);
  });

  it("3: Don't send after another Mac claimed it says so and keeps it; unreachable, the cancel waits (nothing sends it) and the draft comes back once it's done", async () => {
    const { share, clock, A, B } = await pair();
    const claimed = await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    clock.now = NOW + HOUR;
    await B.backend.scheduledSync.wake();
    expect(await B.sends()).toHaveLength(1);
    await expect(A.client.call("scheduled.cancel", { draftId: claimed })).rejects.toMatchObject({ code: "STALE", message: "This message is being sent from another of your devices." });
    expect(await A.store.scheduled.get(claimed)).toMatchObject({ syncId: sendId, cancelAt: null });
    expect(await drafts(A)).not.toContain(claimed);
    // another, cancelled while Terno can't be reached
    const draftId = await A.schedule(NOW + 3 * HOUR);
    await vi.waitFor(() => expect(share.sends.size).toBe(2));
    await A.flush();
    await B.engine.pull();
    A.down(true);
    expect(await A.client.call("scheduled.cancel", { draftId })).toEqual({ ok: true, pending: true });
    expect((await A.backend.scheduled.refresh()).items).toContainEqual(expect.objectContaining({ draftId, cancelling: true }));
    expect(await drafts(A)).not.toContain(draftId);
    const d = (await A.store.drafts.list()).find((x) => x.id === draftId)!;
    await expect(A.client.call("compose.send", { accountId: A.gmail.id, to: [bob], cc: [], bcc: [], subject: "Lunch", bodyText: "Friday?", draftId, draftGeneration: d.generation ?? "", draftRevision: d.revision })).rejects.toMatchObject({ code: "STALE" });
    // its time comes: A never claims it
    clock.now = NOW + 3 * HOUR;
    await A.backend.scheduled.refresh();
    expect(calls(share, "sends/claim", A)).toBe(0);
    // back online: cancelled there, a draft again here; the other Mac never sends it
    A.down(false);
    await A.backend.scheduledSync.wake();
    await vi.waitFor(async () => expect(await drafts(A)).toContain(draftId));
    const other = [...share.sends.values()].find((x) => x.id !== sendId)!;
    expect(other).toMatchObject({ state: "cancelled" });
    await B.backend.scheduledSync.wake();
    expect(await B.sends()).toHaveLength(1);
    expect((await A.backend.scheduled.refresh()).failed).toEqual([]);
  });

  it("4: cancelled from another Mac, a send taken back to this one (syncing off, Pro lapsed) is never sent here", async () => {
    const { share, clock, A, B } = await pair();
    const off = await A.schedule(NOW + HOUR);
    const offId = await published(share, A, B);
    expect(await B.backend.scheduledSync.cancelElsewhere(offId)).toBe(true);
    // A leaves sync before it heard: the object says it's cancelled, not A's
    await A.backend.scheduledSync.leaveSync();
    expect(share.sends.get(offId)).toMatchObject({ state: "cancelled" });
    expect(await A.store.scheduled.get(off)).toBeNull();
    expect(await drafts(A)).toContain(off);
    A.records.mockReturnValue(null);
    A.standing.mockReturnValue("off");
    clock.now = NOW + HOUR;
    await A.backend.scheduled.refresh();
    expect(await A.sends()).toEqual([]);
  });

  it("4: Pro lapsed at its time, one cancelled from the other Mac stays cancelled", async () => {
    const { share, clock, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    expect(await B.backend.scheduledSync.cancelElsewhere(sendId)).toBe(true);
    for (const s of share.sessions.values()) s.pro = false;
    A.records.mockReturnValue(null);
    A.standing.mockReturnValue("lapsed");
    clock.now = NOW + HOUR;
    await A.backend.scheduled.refresh();
    await A.backend.scheduled.refresh();
    expect(await A.sends()).toEqual([]);
    expect(share.sends.get(sendId)).toMatchObject({ state: "cancelled" });
    expect(await drafts(A)).toContain(draftId);
  });

  it("5: a send shared under one Terno account is never sent under another: given back, unchecked; the other Mac drops the first account's copies", async () => {
    const { share, clock, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    await published(share, A, B);
    // both now signed in to another Terno account
    for (const m of [A, B]) {
      vi.spyOn(m.engine, "acct", "get").mockReturnValue("acct-other");
    }
    clock.now = NOW + HOUR;
    await A.backend.scheduled.refresh();
    await B.backend.scheduledSync.wake();
    expect([...(await A.sends()), ...(await B.sends())]).toEqual([]);
    expect(calls(share, "sends/claim", A) + calls(share, "sends/claim", B)).toBe(0);
    expect(await A.store.scheduled.get(draftId)).toBeNull();
    expect((await A.backend.scheduled.refresh()).failed).toEqual([expect.objectContaining({ draftId, message: "This message wasn’t sent: Terno couldn’t check that another of your devices hadn’t sent it." })]);
    expect(await B.store.sharedSends.list()).toEqual([]);
  });

  it("5: signing out takes this Mac's shared sends back while the account can still be asked", async () => {
    const { share, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    (A.backend.devices as unknown as { acct: string }).acct = ACCOUNT;
    await A.backend.devices.beforeLeaving("acct-another");
    expect(share.sends.get(sendId)).toMatchObject({ state: "scheduled" });
    await A.backend.devices.beforeLeaving(ACCOUNT);
    expect(share.sends.get(sendId)).toMatchObject({ state: "local", holder: A.install });
    expect(await A.store.scheduled.get(draftId)).toMatchObject({ syncId: null });
  });

  it("6: an edit or a deletion of a shared scheduled draft (another window, an agent) cancels it on the object at once; the old words never go", async () => {
    const { share, clock, A, B } = await pair();
    const edited = await A.schedule(NOW + HOUR);
    const editedId = await published(share, A, B);
    const d = (await A.store.drafts.list()).find((x) => x.id === edited)!;
    await A.client.call("drafts.save", { id: edited, generation: d.generation, baseRevision: d.revision, accountId: A.gmail.id, to: [bob], cc: [], subject: "Lunch", bodyText: "Saturday, not Friday" });
    await vi.waitFor(() => expect(share.sends.get(editedId)).toMatchObject({ state: "cancelled" }));
    expect(await A.store.sharedSends.cancels.list()).toEqual([]);
    const deleted = await A.schedule(NOW + HOUR);
    await vi.waitFor(() => expect(share.sends.size).toBe(2));
    const deletedId = [...share.sends.keys()].find((k) => k !== editedId)!;
    await A.flush();
    await B.engine.pull();
    const e = (await A.store.drafts.list()).find((x) => x.id === deleted)!;
    await A.client.call("drafts.delete", { id: deleted, generation: e.generation ?? "", revision: e.revision });
    await vi.waitFor(() => expect(share.sends.get(deletedId)).toMatchObject({ state: "cancelled" }));
    clock.now = NOW + HOUR;
    await B.backend.scheduledSync.wake();
    await A.backend.scheduled.refresh();
    expect([...(await A.sends()), ...(await B.sends())]).toEqual([]);
  });

  it("6: offline when edited, the cancel is kept and goes on the next wake, before the other Mac's claim", async () => {
    const { share, clock, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    A.down(true);
    const d = (await A.store.drafts.list()).find((x) => x.id === draftId)!;
    await A.client.call("drafts.save", { id: draftId, generation: d.generation, baseRevision: d.revision, accountId: A.gmail.id, to: [bob], cc: [], subject: "Lunch", bodyText: "Saturday" });
    expect(await A.store.sharedSends.cancels.list()).toEqual([{ sendId, acct: ACCOUNT }]);
    A.down(false);
    await A.backend.scheduledSync.wake();
    expect(share.sends.get(sendId)).toMatchObject({ state: "cancelled" });
    expect(await A.store.sharedSends.cancels.list()).toEqual([]);
    clock.now = NOW + HOUR;
    await B.backend.scheduledSync.wake();
    expect(await B.sends()).toEqual([]);
  });

  it("7: a new time whose put was lost is put again before the claim, and goes once at the new time", async () => {
    const { share, clock, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    expect(await A.store.scheduled.get(draftId)).toMatchObject({ syncRev: 1, pubRev: 1 });
    A.down(true);
    expect(await A.backend.scheduled.reschedule(draftId, NOW + 2 * HOUR)).toBe(true);
    await vi.waitFor(async () => expect(await A.store.scheduled.get(draftId)).toMatchObject({ syncRev: 2, pubRev: 1 }));
    expect(share.sends.get(sendId)).toMatchObject({ revision: 1, sendAt: NOW + HOUR });
    // plan 449 (Codex 5, 12): until the server takes it, what's shown says another device may still send the old time,
    // and once it has, a snapshot says so unasked
    let shown: ScheduledSnapshot | null = null;
    A.client.on("scheduled", (snap: ScheduledSnapshot) => void (shown = snap));
    expect((await A.backend.scheduled.refresh()).items[0]).toMatchObject({ draftId, publishing: true });
    shown = null;
    A.down(false);
    await A.backend.scheduledSync.wake();
    await vi.waitFor(async () => expect(await A.store.scheduled.get(draftId)).toMatchObject({ syncRev: 2, pubRev: 2 }));
    await vi.waitFor(() => expect(shown?.items[0]).toMatchObject({ draftId }));
    expect(shown!.items[0]).not.toHaveProperty("publishing");
    clock.now = NOW + 2 * HOUR;
    await A.backend.scheduled.refresh();
    await vi.waitFor(async () => expect(await A.sends()).toHaveLength(1));
    expect(share.sends.get(sendId)).toMatchObject({ revision: 2, state: "claimed", holder: A.install });
  });

  it("plan 449 (Codex 12): a first schedule made offline isn't a change another device could send the old way of", async () => {
    const { A } = await pair();
    A.down(true);
    const draftId = await A.schedule(NOW + HOUR);
    await vi.waitFor(async () => expect(await A.store.scheduled.get(draftId)).toMatchObject({ syncRev: 1, pubRev: null }));
    const item = (await A.backend.scheduled.refresh()).items.find((x) => x.draftId === draftId)!;
    expect(item).toBeDefined();
    expect(item).not.toHaveProperty("publishing");
  });

  it("8: a granted claim whose answer was lost is asked again with the same attempt, and goes once", async () => {
    const { share, clock, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    clock.now = NOW + HOUR;
    let lost = 0;
    share.after = (route) => (route === "sends/claim" && lost++ === 0 ? Response.json({ error: "network" }, { status: 503 }) : undefined);
    await B.backend.scheduledSync.wake();
    expect(share.sends.get(sendId)).toMatchObject({ state: "claimed", holder: B.install });
    expect(await B.sends()).toEqual([]);
    // well past the lapse: granted again to the same attempt
    clock.now += 15 * 60_000;
    await B.backend.scheduledSync.wake();
    expect(await B.sends()).toHaveLength(1);
    await B.delivered();
    expect(share.sends.get(sendId)).toMatchObject({ state: "sent" });
    await A.backend.scheduledSync.wake();
    await vi.waitFor(async () => expect(await A.store.scheduled.get(draftId)).toBeNull());
    expect(await A.sends()).toEqual([]);
  });

  it("9: a send that went before its report was heard (a quit) reports it on the next start", async () => {
    const { share, clock, A, B } = await pair();
    await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    clock.now = NOW + HOUR;
    await B.backend.scheduledSync.wake();
    const [op] = await B.sends();
    await B.store.ops.claimReady(clock.now, 20);
    // the op's end is kept; the hook that would report it never ran
    await B.store.ops.complete(op!.id, { providerMsgId: "g-1" }, clock.now);
    await B.backend.scheduledSync.wake();
    expect(share.sends.get(sendId)).toMatchObject({ state: "sent" });
    expect(await B.store.sharedSends.reports.list()).toEqual([]);
  });

  it("10: a Mac that can't send now (offline, its account held) never claims it; the other one sends it", async () => {
    const { share, clock, A, B } = await pair();
    await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    clock.now = NOW + HOUR;
    const offline = vi.spyOn((A.backend as unknown as { connectivity: { online: boolean } }).connectivity, "online", "get").mockReturnValue(false);
    await A.backend.scheduled.refresh();
    expect(calls(share, "sends/claim", A)).toBe(0);
    offline.mockRestore();
    const held = await A.backend.accountStatus(A.gmail.id);
    vi.spyOn(held, "holds").mockReturnValue(true);
    await A.backend.scheduled.refresh();
    expect(calls(share, "sends/claim", A)).toBe(0);
    const peer = vi.spyOn((B.backend as unknown as { connectivity: { online: boolean } }).connectivity, "online", "get").mockReturnValue(false);
    await B.backend.scheduledSync.wake();
    expect(calls(share, "sends/claim", B)).toBe(0);
    peer.mockRestore();
    await B.backend.scheduledSync.wake();
    expect(await B.sends()).toHaveLength(1);
    expect(share.sends.get(sendId)).toMatchObject({ state: "claimed", holder: B.install });
  });

  it("11: an old send's outcome leaves the draft's new schedule and words alone", async () => {
    const { share, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    const oldId = await published(share, A, B);
    expect(await A.client.call("scheduled.cancel", { draftId })).toEqual({ ok: true });
    const d = (await A.store.drafts.list()).find((x) => x.id === draftId)!;
    const params = { accountId: A.gmail.id, to: [bob], cc: [], bcc: [], subject: "Lunch", bodyText: "Saturday?", draftId, draftGeneration: d.generation ?? "", draftRevision: d.revision } as ComposeSendParams & { draftId: number; draftGeneration: string; draftRevision: number };
    expect(await A.backend.scheduled.schedule(params, NOW + 2 * HOUR)).toBe("ok");
    await vi.waitFor(async () => expect((await A.store.scheduled.get(draftId))?.pubRev).toBe(1));
    const replacement = (await A.store.scheduled.get(draftId))!.syncId;
    expect(replacement).not.toBe(oldId);
    // the first send's word arrives late
    await A.backend.scheduled.settledElsewhere(draftId, oldId, { kind: "sent" });
    expect(await A.store.scheduled.get(draftId)).toMatchObject({ syncId: replacement, sendAt: NOW + 2 * HOUR });
    expect((await A.store.drafts.list()).map((x) => x.id)).toContain(draftId);
  });

  it("12: the scheduling Mac's clock behind the server's: it's due on the server's clock, and goes from there at its time", async () => {
    const behind = 5 * 60_000;
    const { share, clock, A, B } = await pair({ behind });
    const draftId = await A.schedule(NOW + HOUR);
    await published(share, A, B);
    expect(A.backend.scheduled.nextAt).toBe(NOW + HOUR - behind);
    clock.now = NOW + HOUR;
    await A.backend.scheduled.refresh();
    expect(await A.sends()).toHaveLength(1);
    expect(await A.store.scheduled.get(draftId)).toBeNull();
  });

  it("13: put off past its parts' keeping, its parts are sent again to be kept as long; a nearer time sends none", async () => {
    const { share, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    await published(share, A, B);
    const before = share.ofKind(SCHED_PART_KIND).map((r) => r.hlc);
    expect(await A.backend.scheduled.reschedule(draftId, NOW + 3 * 24 * HOUR)).toBe(true);
    await vi.waitFor(async () => expect(await A.store.scheduled.get(draftId)).toMatchObject({ syncRev: 2, pubRev: 2 }));
    await A.flush();
    const after = share.ofKind(SCHED_PART_KIND).map((r) => r.hlc);
    expect(after).not.toEqual(before);
    const rec = share.ofKind(SCHED_KIND)[0]!;
    expect(rec).toBeDefined();
    expect(await A.backend.scheduled.reschedule(draftId, NOW + 2 * 24 * HOUR)).toBe(true);
    await vi.waitFor(async () => expect(await A.store.scheduled.get(draftId)).toMatchObject({ syncRev: 3, pubRev: 3 }));
    await A.flush();
    expect(share.ofKind(SCHED_PART_KIND).map((r) => r.hlc)).toEqual(after);
  });

  it("14: a Mac asleep over a weekend still sends one nobody claimed, after asking the object", async () => {
    const { share, clock, A, B } = await pair();
    await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    clock.now = NOW + HOUR + 3 * 24 * HOUR;
    await B.backend.scheduledSync.wake();
    expect(await B.sends()).toHaveLength(1);
    expect(share.sends.get(sendId)).toMatchObject({ state: "claimed", holder: B.install });
  });

  it("15: the other Mac that lost the claim says it's unsure once the claimer goes quiet", async () => {
    const { share, clock, A, B } = await pair();
    await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    clock.now = NOW + HOUR;
    await A.backend.scheduled.refresh();
    expect(await A.sends()).toHaveLength(1);
    await B.backend.scheduledSync.wake();
    expect((await B.backend.scheduled.refresh()).elsewhere).toEqual([expect.not.objectContaining({ unsure: true })]);
    // A never reports; past the lapse, B asks again and says so
    clock.now += 11 * 60_000;
    await B.backend.scheduledSync.wake();
    expect((await B.backend.scheduled.refresh()).elsewhere).toEqual([expect.objectContaining({ sendId, unsure: true })]);
    expect(await B.sends()).toEqual([]);
  });
});

describe("plan 435: only if they haven't replied, across devices", () => {
  const bobsQuestion = { rfcMessageId: "q@people.test", providerMsgId: "q", providerThreadId: "t1", subject: "Lunch", date: NOW - 48 * HOUR };
  const bobsReply = { rfcMessageId: "r@people.test", providerMsgId: "r", providerThreadId: "t1", inReplyTo: "q@people.test", references: ["q@people.test"], subject: "Re: Lunch", date: NOW + 10 * 60_000 };
  /** mail into a Mac's store as a pass brings it; `told`: the scheduler hears of it (as notifyChanged tells it) */
  const arrive = async (m: Mac, clock: { now: number }, over: Partial<IncomingMessage>, told = true) => {
    const r = await m.store.sync.ingest([msg({ accountId: m.gmail.id, from: bob, to: [{ name: "Ana", email: ANA }], ...over })], { applyFilters: false, now: clock.now, classifier: null });
    if (told) m.backend.notifyChanged(r.touched);
    return r.inserted[0]!;
  };
  /** both Macs hold Bob's question; A schedules a reply that goes only if he doesn't answer first */
  async function conditional(question: Partial<IncomingMessage> = bobsQuestion, subject = "Re: Lunch") {
    const p = await pair();
    const { clock, A, B } = p;
    for (const m of [A, B]) vi.spyOn(m.backend as unknown as { syncInBackground(id: number): void }, "syncInBackground").mockImplementation(() => {});
    const source = await arrive(A, clock, question);
    await arrive(B, clock, question);
    const d = (await A.store.drafts.save({ accountId: A.gmail.id, threadId: await threadOf(A.store, "q"), mode: "reply", inReplyToMessageId: source, to: [bob], cc: [], subject, bodyText: "Still on?", replyContext: { subject: "Lunch", sourceId: source, sourceAccountId: A.gmail.id } }, clock.now))!;
    const params = { accountId: A.gmail.id, to: [bob], cc: [], bcc: [], subject, bodyText: "Still on?", inReplyToMessageId: source, draftId: d.id, draftGeneration: d.generation ?? "", draftRevision: d.revision } as ComposeSendParams & { draftId: number; draftGeneration: string; draftRevision: number };
    expect(await A.backend.scheduled.schedule(params, NOW + HOUR, false, true)).toBe("ok");
    const sendId = await published(p.share, A, B);
    return { ...p, draftId: d.id, sendId };
  }

  it("travels as its own kind (a build from before never holds it), and the other Mac lists it with its condition", async () => {
    const { share, B, sendId } = await conditional();
    expect(share.ofKind(SCHED_IF_KIND)).toHaveLength(1);
    expect(share.ofKind(SCHED_KIND)).toHaveLength(0);
    expect((await B.backend.scheduled.refresh()).elsewhere).toEqual([expect.objectContaining({ sendId, unlessReply: true })]);
  });

  it("the other Mac claims it only once its own mail was checked since its time", async () => {
    const { share, clock, B, sendId } = await conditional();
    clock.now = NOW + HOUR;
    await B.backend.scheduledSync.wake();
    expect(await B.sends()).toEqual([]);
    expect(share.sends.get(sendId)).toMatchObject({ state: "scheduled" });
    B.backend.mailChecked(B.gmail.id, NOW + HOUR - 1);
    await B.backend.scheduledSync.wake();
    expect(await B.sends()).toEqual([]);
    B.backend.mailChecked(B.gmail.id, clock.now);
    await vi.waitFor(async () => expect(await B.sends()).toHaveLength(1));
  });

  it("the other Mac sees the reply: cancelled on the object for every device; the scheduling Mac gets its draft back saying who replied", async () => {
    const { share, clock, A, B, draftId, sendId } = await conditional();
    await arrive(B, clock, bobsReply);
    clock.now = NOW + HOUR;
    // its time: B asks for a check of its mail first, and the pass that ends finds the reply
    await B.backend.scheduledSync.wake();
    expect(share.sends.get(sendId)).toMatchObject({ state: "scheduled" });
    B.backend.mailChecked(B.gmail.id, clock.now);
    await vi.waitFor(() => expect(share.sends.get(sendId)).toMatchObject({ state: "cancelled" }));
    await vi.waitFor(async () => expect(await B.store.sharedSends.list()).toEqual([]));
    // A has the reply too, synced but not yet looked at: the tombstone makes it ask the object, and it says who replied
    await arrive(A, clock, bobsReply, false);
    await B.flush();
    await A.engine.pull();
    await vi.waitFor(async () => expect(await A.store.scheduled.get(draftId)).toBeNull());
    expect((await A.store.drafts.list()).map((d) => d.id)).toContain(draftId);
    expect(await A.store.settings.get("scheduled:failed", [])).toEqual([expect.objectContaining({ draftId, kind: "replied", who: "Bob" })]);
    expect([...(await A.sends()), ...(await B.sends())]).toEqual([]);
  });

  it("the scheduling Mac sees the reply first: cancelled on the object, the draft back with who replied; the other Mac never claims it", async () => {
    const { share, clock, A, B, draftId, sendId } = await conditional();
    await arrive(A, clock, bobsReply);
    await vi.waitFor(() => expect(share.sends.get(sendId)).toMatchObject({ state: "cancelled" }));
    await vi.waitFor(async () => expect(await A.store.scheduled.get(draftId)).toBeNull());
    expect(await A.store.settings.get("scheduled:failed", [])).toEqual([expect.objectContaining({ draftId, kind: "replied", who: "Bob" })]);
    clock.now = NOW + HOUR;
    B.backend.mailChecked(B.gmail.id, clock.now);
    await B.backend.scheduledSync.wake();
    expect([...(await A.sends()), ...(await B.sends())]).toEqual([]);
  });

  it("Codex code review #7: given back unchecked while Terno can't be reached, it says so only once the cancel is done (the draft back then)", async () => {
    const { share, clock, A, draftId, sendId } = await conditional();
    A.down(true);
    clock.now = NOW + HOUR;
    await A.backend.scheduled.refresh();
    clock.now = NOW + HOUR + UNCHECKED_MAX_MS + 60_000;
    await A.backend.scheduled.refresh();
    // the cancel waits: nothing sends it, and nothing says it's in Drafts yet
    expect(await A.store.scheduled.get(draftId)).toMatchObject({ syncId: sendId });
    expect(await A.store.settings.get("scheduled:failed", [])).toEqual([]);
    A.down(false);
    await A.backend.scheduledSync.wake();
    await vi.waitFor(async () => expect(await A.store.scheduled.get(draftId)).toBeNull());
    expect(share.sends.get(sendId)).toMatchObject({ state: "cancelled" });
    expect(await A.store.settings.get("scheduled:failed", [])).toEqual([expect.objectContaining({ draftId, kind: "unchecked" })]);
  });

  it("Codex code review #9: another Mac looks in the conversation it answers, not an ancestor's other branch", async () => {
    const root = { rfcMessageId: "root@people.test", providerMsgId: "root", providerThreadId: "t0", subject: "Plans", date: NOW - 72 * HOUR };
    const { share, clock, B, sendId } = await conditional({ ...bobsQuestion, references: ["root@people.test"] });
    // on B, the root sits in a thread of its own, where someone answers it after the line
    await arrive(B, clock, root);
    await arrive(B, clock, { rfcMessageId: "branch@people.test", providerMsgId: "branch", providerThreadId: "t0", inReplyTo: "root@people.test", references: ["root@people.test"], subject: "Re: Plans", date: NOW + 10 * 60_000 });
    clock.now = NOW + HOUR;
    await B.backend.scheduledSync.wake();
    B.backend.mailChecked(B.gmail.id, clock.now);
    await vi.waitFor(async () => expect(await B.sends()).toHaveLength(1));
    expect(share.sends.get(sendId)?.state).not.toBe("cancelled");
  });

  it("Codex code review #12: a send gone while another Mac waited for its mail check leaves nothing waiting there", async () => {
    const { clock, A, B, draftId } = await conditional();
    clock.now = NOW + HOUR;
    await B.backend.scheduledSync.wake();
    const waiting = (B.backend.scheduledSync as unknown as { awaitingCheck: Map<string, number> }).awaitingCheck;
    expect(waiting.size).toBe(1);
    expect(await A.client.call("scheduled.cancel", { draftId })).toEqual({ ok: true });
    await A.flush();
    await B.engine.pull();
    await B.backend.scheduledSync.wake();
    await vi.waitFor(async () => expect(await B.store.sharedSends.list()).toEqual([]));
    await B.backend.scheduledSync.wake();
    expect(waiting.size).toBe(0);
  });

  it("Codex code review #8: when the scheduling Mac can't cancel after a reply, the reason it reports names nobody", async () => {
    const { clock, A, B } = await conditional();
    clock.now = NOW + HOUR;
    await B.backend.scheduledSync.wake();
    B.backend.mailChecked(B.gmail.id, clock.now);
    await vi.waitFor(async () => expect(await B.sends()).toHaveLength(1));
    const failed = vi.spyOn(A.backend.scheduledSync, "failed");
    // the reply reaches A after B claimed it: A's cancel is refused, and what it reports names nobody
    await arrive(A, clock, bobsReply);
    await vi.waitFor(() => expect(failed).toHaveBeenCalled());
    const reason = String((failed.mock.calls[0]![1] as Error).message);
    expect(reason).not.toContain("Bob");
    expect(reason).toBe("They replied, so your follow-up wasn’t sent. It’s in Drafts.");
  });

  it("Codex code review round 2 #4: with its subject changed (the outgoing threading names nothing), another Mac still finds the conversation it answers", async () => {
    const { share, clock, B, sendId } = await conditional(bobsQuestion, "A new plan");
    // (plan 392: a new subject sends it apart from the conversation, so its threading names nothing)
    expect(share.ofKind(SCHED_IF_KIND)).toHaveLength(1);
    clock.now = NOW + HOUR;
    await B.backend.scheduledSync.wake();
    B.backend.mailChecked(B.gmail.id, clock.now);
    await vi.waitFor(async () => expect(await B.sends()).toHaveLength(1));
    expect(share.sends.get(sendId)?.state).not.toBe("cancelled");
  });

  it("Codex code review round 2 #6: leaving sync leaves nothing waiting for a mail check", async () => {
    const { clock, B } = await conditional();
    clock.now = NOW + HOUR;
    await B.backend.scheduledSync.wake();
    const waiting = (B.backend.scheduledSync as unknown as { awaitingCheck: Map<string, number> }).awaitingCheck;
    expect(waiting.size).toBe(1);
    await B.backend.scheduledSync.leaveSync();
    expect(waiting.size).toBe(0);
  });

  it("the owner's pick B1: turned off in its menu, it's shared anew as a plain send (the conditional one cancelled on the object), listed so on the other Mac, and goes once; never said to be replied to", async () => {
    const { share, clock, A, B, draftId, sendId } = await conditional();
    expect(await A.client.call("scheduled.unlessReply", { draftId, on: false })).toEqual({ ok: true });
    await vi.waitFor(() => expect(share.sends.get(sendId)).toMatchObject({ state: "cancelled" }));
    await vi.waitFor(() => expect(share.sends.size).toBe(2));
    const plain = [...share.sends.keys()].find((k) => k !== sendId)!;
    await A.flush();
    expect(share.ofKind(SCHED_KIND)).toHaveLength(1);
    await B.engine.pull();
    await vi.waitFor(async () => expect((await B.backend.scheduled.refresh()).elsewhere).toEqual([expect.objectContaining({ sendId: plain })]));
    expect((await B.backend.scheduled.refresh()).elsewhere![0]!.unlessReply).toBeUndefined();
    // its time: no mail check needed, and one Mac alone sends it
    clock.now = NOW + HOUR;
    await A.backend.scheduled.refresh();
    await B.backend.scheduledSync.wake();
    await vi.waitFor(async () => expect([...(await A.sends()), ...(await B.sends())]).toHaveLength(1));
    expect(await A.store.settings.get("scheduled:failed", [])).toEqual([]);
  });

  it("Codex's code review: turned while Terno can't be reached, or once another Mac claimed it, it's refused and left as it was: never two sends", async () => {
    const { share, clock, A, B, draftId, sendId } = await conditional();
    A.down(true);
    await expect(A.client.call("scheduled.unlessReply", { draftId, on: false })).rejects.toMatchObject({ code: "UNAVAILABLE" });
    expect(await A.store.scheduled.get(draftId)).toMatchObject({ syncId: sendId, cancelAt: null });
    expect((await A.store.scheduled.get(draftId))!.unlessAfter).not.toBeNull();
    expect(share.sends.get(sendId)).toMatchObject({ state: "scheduled" });
    A.down(false);
    // its time: B checked its mail and claimed it
    clock.now = NOW + HOUR;
    B.backend.mailChecked(B.gmail.id, clock.now);
    await B.backend.scheduledSync.wake();
    await vi.waitFor(() => expect(share.sends.get(sendId)?.state).toMatch(/claimed|sent/));
    await expect(A.client.call("scheduled.unlessReply", { draftId, on: false })).rejects.toMatchObject({ code: "STALE" });
    expect(share.sends.size).toBe(1);
    expect(await A.store.scheduled.get(draftId)).toMatchObject({ syncId: sendId });
  });

  it("Codex's code review, round 2: settled on the object before the switch is pressed (another Mac's Don't send, or sent), it stays settled: never revived as a new send; a sent one leaves the list", async () => {
    for (const state of ["cancelled", "sent"] as const) {
      const { share, A, draftId, sendId } = await conditional();
      share.sends.get(sendId)!.state = state;
      await expect(A.client.call("scheduled.unlessReply", { draftId, on: false })).rejects.toMatchObject({ code: state === "sent" ? "STALE" : "NOT_FOUND" });
      expect(share.sends.size).toBe(1);
      expect(share.sends.get(sendId)!.state).toBe(state);
      expect(await A.store.scheduled.get(draftId)).toBeNull();
      expect(share.ofKind(SCHED_KIND)).toHaveLength(0);
    }
  });

  it("Codex's code review, round 2: a new time from another window while the switch waits on Terno is kept, shared anew, and goes once at that time", async () => {
    const { share, clock, A, B, draftId, sendId } = await conditional();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let asked = false;
    share.before = async (route, body) => {
      if (route !== "sends/set" || (body as { op?: string }).op !== "cancel") return;
      asked = true;
      await gate;
    };
    const turning = A.client.call("scheduled.unlessReply", { draftId, on: false });
    await vi.waitFor(() => expect(asked).toBe(true));
    expect(await A.client.call("scheduled.reschedule", { draftId, sendAt: NOW + 2 * HOUR })).toEqual({ ok: true });
    release();
    share.before = null;
    await expect(turning).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(share.sends.get(sendId)).toMatchObject({ state: "cancelled" });
    await A.flush();
    await vi.waitFor(async () => expect((await A.store.scheduled.get(draftId))?.syncId).toBeTruthy());
    const row = (await A.store.scheduled.get(draftId))!;
    expect(row.syncId).not.toBe(sendId);
    expect(row.sendAt).toBe(NOW + 2 * HOUR);
    await vi.waitFor(() => expect(share.sends.get(row.syncId!)).toMatchObject({ state: "scheduled", sendAt: NOW + 2 * HOUR }));
    await A.flush();
    await B.engine.pull();
    clock.now = NOW + 2 * HOUR;
    await A.backend.scheduled.refresh();
    await B.backend.scheduledSync.wake();
    B.backend.mailChecked(B.gmail.id, clock.now);
    A.backend.mailChecked(A.gmail.id, clock.now);
    await vi.waitFor(async () => expect([...(await A.sends()), ...(await B.sends())]).toHaveLength(1));
  });

  it("plan 575: a reply at its time while Terno can't be reached asks for the cancel at its own pace, never in a loop", async () => {
    const { share, clock, A, draftId } = await conditional();
    await arrive(A, clock, bobsReply, false);
    A.down(true);
    clock.now = NOW + HOUR;
    A.backend.mailChecked(A.gmail.id, clock.now);
    const before = calls(share, "sends/set", A);
    await A.backend.scheduled.refresh();
    await new Promise((r) => setTimeout(r, 150));
    expect((await A.store.scheduled.get(draftId))!.cancelAt).not.toBeNull();
    expect(calls(share, "sends/set", A) - before).toBeLessThanOrEqual(2);
    expect(await A.sends()).toEqual([]);
  });

  it("Codex's second review: a reply seen here after another Mac claimed the send doesn't ask for its cancel in a loop", async () => {
    const { share, clock, A, B } = await conditional();
    clock.now = NOW + HOUR;
    await B.backend.scheduledSync.wake();
    B.backend.mailChecked(B.gmail.id, clock.now);
    await vi.waitFor(async () => expect(await B.sends()).toHaveLength(1));
    await arrive(A, clock, bobsReply, false);
    const before = calls(share, "sends/set", A);
    A.backend.mailChecked(A.gmail.id, clock.now);
    await A.backend.scheduled.refresh();
    await new Promise((r) => setTimeout(r, 150));
    expect(calls(share, "sends/set", A) - before).toBeLessThanOrEqual(2);
    expect(await A.sends()).toEqual([]);
  });

  it("Don't send on a conditional one never says someone replied", async () => {
    const { share, clock, A, draftId, sendId } = await conditional();
    // the reply is here but not looked at yet; the person cancels it themselves
    await arrive(A, clock, bobsReply, false);
    expect(await A.client.call("scheduled.cancel", { draftId })).toEqual({ ok: true });
    expect(share.sends.get(sendId)).toMatchObject({ state: "cancelled" });
    expect(await A.store.settings.get("scheduled:failed", [])).toEqual([]);
  });
});

describe("plan 574: a shared send minted at a fraction of a millisecond", () => {
  it("an odd round trip mints it at whole milliseconds: the object takes it, and it goes at its time", async () => {
    const { share, clock, A, B } = await pair({ oddTrip: true, behind: 1_000 });
    // the offset learned from an answer first (a half millisecond in it before the fix)
    await A.engine.pull();
    expect(A.engine.offset).toBe(1_000);
    const draftId = await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    const row = (await A.store.scheduled.get(draftId))!;
    expect(row).toMatchObject({ syncId: sendId, syncRev: 1, pubRev: 1, mintedAt: NOW });
    clock.now = NOW + HOUR;
    await A.backend.scheduled.refresh();
    await vi.waitFor(async () => expect(await A.sends()).toHaveLength(1));
    expect(share.sends.get(sendId)).toMatchObject({ state: "claimed", holder: A.install });
  });

  it("one kept with a fractional mint (before the fix) is published at its time and goes, instead of waiting forever", async () => {
    const { share, clock, A } = await pair();
    A.down(true);
    const draftId = await A.schedule(NOW + HOUR);
    await vi.waitFor(async () => expect(await A.store.scheduled.get(draftId)).toMatchObject({ syncRev: 1, pubRev: null }));
    // its first publication over (serialized behind it), so none of it can land later with the whole mint
    await A.backend.scheduledSync.wake();
    // as the offset's half millisecond left it on the user's Mac
    const row = (await A.store.scheduled.get(draftId))!;
    expect(await A.store.scheduled.share(draftId, { expected: row, syncId: row.syncId!, syncRev: 1, messageId: row.messageId!, acct: row.syncAcct!, mintedAt: row.mintedAt! + 0.5 })).toBe(true);
    expect((await A.store.scheduled.get(draftId))!.mintedAt! % 1).toBe(0.5);
    A.down(false);
    clock.now = NOW + HOUR;
    await A.backend.scheduled.refresh();
    await vi.waitFor(async () => expect(await A.sends()).toHaveLength(1));
    // put (it was never on the object) and claimed: the row went with the send it queued
    expect(share.sends.get(row.syncId!)).toMatchObject({ state: "claimed", holder: A.install, revision: 1 });
  });

  it("Codex's code review: one whose reply can't be threaded any more (its source gone) is made local and goes from here, never waits forever", async () => {
    const { share, clock, A } = await pair();
    A.down(true);
    const draftId = await A.schedule(NOW + HOUR);
    await vi.waitFor(async () => expect(await A.store.scheduled.get(draftId)).toMatchObject({ syncRev: 1, pubRev: null }));
    await A.backend.scheduledSync.wake();
    const sendId = (await A.store.scheduled.get(draftId))!.syncId!;
    vi.spyOn(A.store.compose, "threading").mockRejectedValue(new Error("the message it answers is gone"));
    A.down(false);
    clock.now = NOW + HOUR;
    await A.backend.scheduled.refresh();
    await vi.waitFor(async () => expect(share.sends.get(sendId)).toMatchObject({ state: "local", holder: A.install }));
    await A.backend.scheduled.refresh();
    await vi.waitFor(async () => expect(await A.sends()).toHaveLength(1));
  });
});

describe("plan 575: a shared send the server refuses never waits in silence", () => {
  /** A's requests the server refuses as they are (a 400), every time */
  const refuse = (share: FakeShare, m: Mac, which: (route: string, body: Record<string, unknown>) => boolean) => {
    share.before = (route, body, who) => {
      if (who === m.install && which(route, body as Record<string, unknown>)) return Response.json({ error: "bad_request" }, { status: 400 });
    };
  };
  const failures = (m: Mac) => m.store.settings.get<{ draftId: number; message: string }[]>("scheduled:failed", []);

  it("its claim refused: made this Mac's alone on the object, it goes from here once, and no other device can send it", async () => {
    const { share, clock, A, B } = await pair();
    await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    refuse(share, A, (route) => route === "sends/claim");
    clock.now = NOW + HOUR;
    await A.backend.scheduled.refresh();
    await vi.waitFor(async () => expect(await A.sends()).toHaveLength(1));
    expect(share.sends.get(sendId)).toMatchObject({ state: "local", holder: A.install });
    expect(await A.store.sharedSends.reports.list()).toEqual([]);
    await B.backend.scheduledSync.wake();
    expect(await B.sends()).toEqual([]);
  });

  it("its put refused: it's this Mac's alone from then, says so, and goes at its time", async () => {
    const { share, clock, A } = await pair();
    refuse(share, A, (route, body) => route === "sends/set" && body.op === "put");
    const draftId = await A.schedule(NOW + HOUR);
    await vi.waitFor(async () => expect([...share.sends.values()]).toEqual([expect.objectContaining({ state: "local", holder: A.install })]));
    await vi.waitFor(async () => expect((await A.store.scheduled.get(draftId))!.syncId).toBeNull());
    expect((await A.backend.scheduled.refresh()).items[0]).toMatchObject({ draftId, here: true });
    clock.now = NOW + HOUR;
    await A.backend.scheduled.refresh();
    expect(await A.sends()).toHaveLength(1);
  });

  it("everything refused, so no one can say another device won't send it: a draft again, warning so, never sent; its cancel is kept and the other Mac drops its copy", async () => {
    const { share, clock, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    refuse(share, A, (route) => route === "sends/claim" || route === "sends/set");
    clock.now = NOW + HOUR;
    await A.backend.scheduled.refresh();
    await vi.waitFor(async () => expect(await failures(A)).toEqual([expect.objectContaining({ draftId, message: expect.stringContaining("may already have been sent") })]));
    expect(await A.store.scheduled.get(draftId)).toBeNull();
    expect((await A.store.drafts.list()).map((d) => d.id)).toContain(draftId);
    expect(await A.sends()).toEqual([]);
    // the claim's attempt has nothing to report, and the cancel is still owed
    await vi.waitFor(async () => expect(await A.store.sharedSends.reports.list()).toEqual([]));
    expect(await A.store.sharedSends.cancels.list()).toEqual([expect.objectContaining({ sendId })]);
    // the other Mac hears it's gone from its records alone
    await A.flush();
    await B.engine.pull();
    await vi.waitFor(async () => expect(await B.store.sharedSends.list()).toEqual([]));
    await B.backend.scheduledSync.wake();
    expect(await B.sends()).toEqual([]);
    // and the object as soon as it takes the cancel
    share.before = null;
    await A.backend.scheduledSync.wake();
    expect(share.sends.get(sendId)).toMatchObject({ state: "cancelled" });
    expect(await A.store.sharedSends.cancels.list()).toEqual([]);
  });

  it("not made this Mac's alone, but cancelled there: a draft again, and no other device can send it", async () => {
    const { share, clock, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    refuse(share, A, (route, body) => route === "sends/claim" || body.op === "local");
    clock.now = NOW + HOUR;
    await A.backend.scheduled.refresh();
    await vi.waitFor(async () => expect(await failures(A)).toEqual([expect.objectContaining({ draftId, message: expect.stringContaining("wasn’t sent") })]));
    expect(share.sends.get(sendId)).toMatchObject({ state: "cancelled" });
    expect(await A.store.sharedSends.reports.list()).toEqual([]);
    await B.backend.scheduledSync.wake();
    expect([...(await A.sends()), ...(await B.sends())]).toEqual([]);
  });

  it("Codex's code review: Don't send while the send is being taken back to this Mac cancels what it became", async () => {
    const { share, clock, A } = await pair();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let asked = false;
    share.before = async (route, body) => {
      if (route !== "sends/set" || (body as { op?: string }).op !== "put") return;
      asked = true;
      await gate;
      return Response.json({ error: "bad_request" }, { status: 400 });
    };
    const draftId = await A.schedule(NOW + HOUR);
    await vi.waitFor(() => expect(asked).toBe(true));
    // asked of the shared send, whose put is about to be refused
    const cancelling = A.client.call("scheduled.cancel", { draftId });
    await new Promise((r) => setTimeout(r, 20));
    release();
    expect(await cancelling).toEqual({ ok: true });
    expect(await A.store.scheduled.get(draftId)).toBeNull();
    clock.now = NOW + HOUR;
    await A.backend.scheduled.refresh();
    expect(await A.sends()).toEqual([]);
    expect(await failures(A)).toEqual([]);
  });

  it("Codex's code review: its claim granted but the answer lost, then refused: given back everywhere, never left unsure", async () => {
    const { share, clock, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    share.after = (route) => (route === "sends/claim" ? Response.json({ error: "network" }, { status: 503 }) : undefined);
    clock.now = NOW + HOUR;
    await A.backend.scheduled.refresh();
    expect(share.sends.get(sendId)).toMatchObject({ state: "claimed", holder: A.install });
    share.after = null;
    refuse(share, A, (route) => route === "sends/claim");
    clock.now += 2 * HOUR;
    await A.backend.scheduled.refresh();
    await vi.waitFor(async () => expect(await failures(A)).toEqual([expect.objectContaining({ draftId })]));
    expect(await A.store.scheduled.get(draftId)).toBeNull();
    expect(share.sends.get(sendId)).toMatchObject({ state: "givenBack" });
    expect([...(await A.sends()), ...(await B.sends())]).toEqual([]);
  });

  it("Codex's second review: Don't send refused while the send is being queued under this Mac's claim never says it was cancelled, nor reports it given back", async () => {
    const { share, clock, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    let queue!: () => void;
    const gate = new Promise<void>((r) => (queue = r));
    const queueSend = A.store.compose.queueSend.bind(A.store.compose);
    vi.spyOn(A.store.compose, "queueSend").mockImplementationOnce(async (c) => {
      await gate;
      return queueSend(c);
    });
    share.before = async (route, body) => {
      if (route !== "sends/set" || (body as { op?: string }).op !== "cancel") return;
      queue();
      await vi.waitFor(async () => expect(await A.sends()).toHaveLength(1));
      return Response.json({ error: "bad_request" }, { status: 400 });
    };
    clock.now = NOW + HOUR;
    const looking = A.backend.scheduled.refresh();
    await vi.waitFor(() => expect(share.sends.get(sendId)).toMatchObject({ state: "claimed" }));
    await expect(A.client.call("scheduled.cancel", { draftId })).rejects.toThrow();
    await looking;
    expect(await A.sends()).toHaveLength(1);
    expect(share.sends.get(sendId)).toMatchObject({ state: "claimed", holder: A.install });
    expect(await A.store.sharedSends.reports.get(sendId)).toMatchObject({ outcome: null, opId: expect.any(String) });
    expect(await failures(A)).toEqual([]);
    await A.delivered();
    expect(share.sends.get(sendId)).toMatchObject({ state: "sent" });
  });

  it("Codex's second review: given back while its report can't go: the draft's back at once, and the report goes later under its own attempt", async () => {
    const { share, clock, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    share.after = (route) => (route === "sends/claim" ? Response.json({ error: "network" }, { status: 503 }) : undefined);
    clock.now = NOW + HOUR;
    await A.backend.scheduled.refresh();
    const attempt = (await A.store.sharedSends.reports.get(sendId))!.attempt;
    share.after = null;
    share.before = (route, _body, who) => (who !== A.install ? undefined : route === "sends/claim" ? Response.json({ error: "bad_request" }, { status: 400 }) : route === "sends/report" ? Response.json({ error: "network" }, { status: 503 }) : undefined);
    clock.now += 2 * HOUR;
    await A.backend.scheduled.refresh();
    expect(await A.store.scheduled.get(draftId)).toBeNull();
    expect(await failures(A)).toEqual([expect.objectContaining({ draftId })]);
    await A.backend.scheduledSync.wake();
    expect(await A.store.sharedSends.reports.get(sendId)).toMatchObject({ attempt, outcome: "givenBack" });
    share.before = null;
    await A.backend.scheduledSync.wake();
    expect(share.sends.get(sendId)).toMatchObject({ state: "givenBack" });
    expect(await A.store.sharedSends.reports.list()).toEqual([]);
    expect([...(await A.sends()), ...(await B.sends())]).toEqual([]);
  });

  it("Codex's code review: a change refused while another Mac holds the claim is looked at again at the claim's lapse", async () => {
    const { share, clock, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    await published(share, A, B);
    // a new time A couldn't publish; B claims the one it knows
    A.down(true);
    await A.backend.scheduled.reschedule(draftId, NOW + HOUR + 60_000);
    await A.backend.scheduledSync.wake();
    clock.now = NOW + HOUR + 60_000;
    await B.backend.scheduledSync.wake();
    expect(await B.sends()).toHaveLength(1);
    share.before = null;
    refuse(share, A, (_route, body) => body.op === "put");
    await A.backend.scheduled.refresh();
    expect(await A.sends()).toEqual([]);
    // (ten minutes for the claim, not the hour a stuck send waits, nor for good)
    expect(A.backend.scheduled.nextAt).toBeGreaterThan(clock.now);
    expect(A.backend.scheduled.nextAt! - clock.now).toBeLessThanOrEqual(11 * 60_000);
  });

  it("Codex's code review: a stuck send taken back as this Mac leaves sync goes at once, and drops its note", async () => {
    const { share, clock, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    await published(share, A, B);
    share.before = (route, _body, who) => (who === A.install && route === "sends/claim" ? Response.json({ error: "network" }, { status: 503 }) : undefined);
    clock.now = NOW + 3 * HOUR;
    expect((await A.backend.scheduled.refresh()).items[0]).toMatchObject({ draftId, error: expect.stringContaining("can’t be reached") });
    await A.backend.scheduledSync.leaveSync();
    await A.backend.scheduled.refresh();
    expect(await A.sends()).toHaveLength(1);
  });

  it("Codex's code review: one cancel refused holds back none behind it", async () => {
    const { share, A } = await pair();
    const ids: string[] = [];
    for (let i = 0; i < 2; i++) {
      const draftId = await A.schedule(NOW + HOUR);
      await vi.waitFor(async () => expect((await A.store.scheduled.get(draftId))?.pubRev).toBe(1));
      const row = (await A.store.scheduled.get(draftId))!;
      ids.push(row.syncId!);
      // each draft's cancel left behind (an edit of it while Terno couldn't be reached)
      await A.store.scheduled.delete(draftId, row);
    }
    const first = (await A.store.sharedSends.cancels.list())[0]!.sendId;
    refuse(share, A, (_route, body) => body.op === "cancel" && body.sendId === first);
    await A.backend.scheduledSync.wake();
    expect(share.sends.get(ids.find((id) => id !== first)!)).toMatchObject({ state: "cancelled" });
    expect((await A.store.sharedSends.cancels.list()).map((c) => c.sendId)).toEqual([first]);
  });

  it("Codex's code review: Don't send refused by the server gives the draft back, its cancel kept", async () => {
    const { share, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    refuse(share, A, (_route, body) => body.op === "cancel");
    expect(await A.client.call("scheduled.cancel", { draftId })).toEqual({ ok: true });
    expect(await A.store.scheduled.get(draftId)).toBeNull();
    expect(await failures(A)).toEqual([expect.objectContaining({ message: expect.stringContaining("may already have been sent") })]);
    expect((await A.store.sharedSends.cancels.list()).map((c) => c.sendId)).toEqual([sendId]);
  });

  it("Codex's code review: another device's due send this Mac can't claim yet is never asked about in a loop", async () => {
    const { share, clock, A, B } = await pair();
    await A.schedule(NOW + HOUR);
    const sendId = await published(share, A, B);
    // the object has a revision whose record hasn't come here yet
    share.sends.get(sendId)!.revision = 2;
    clock.now = NOW + HOUR;
    await B.backend.scheduledSync.wake();
    await new Promise((r) => setTimeout(r, 150));
    expect(calls(share, "sends/claim", B)).toBe(1);
    // claimed by A, gone quiet, and its status can't be read
    share.sends.get(sendId)!.revision = 1;
    await A.backend.scheduled.refresh();
    await B.backend.scheduledSync.wake();
    clock.now += 11 * 60_000;
    B.down(true);
    const before = calls(share, "sends/status", B);
    await B.backend.scheduledSync.wake();
    await new Promise((r) => setTimeout(r, 150));
    expect(calls(share, "sends/status", B) - before).toBeLessThanOrEqual(3);
  });

  it("due and not reachable: ten minutes on, its row says so and when it's tried again; reachable, it goes at once", async () => {
    const { share, clock, A, B } = await pair();
    const draftId = await A.schedule(NOW + HOUR);
    await published(share, A, B);
    A.down(true);
    clock.now = NOW + HOUR;
    expect((await A.backend.scheduled.refresh()).items[0]).toMatchObject({ draftId, error: null });
    clock.now = NOW + HOUR + STUCK_SHOWN_MS;
    const item = (await A.backend.scheduled.refresh()).items[0]!;
    expect(item).toMatchObject({ draftId, error: expect.stringContaining("can’t be reached") });
    expect(item.retryAt).toBeGreaterThan(clock.now);
    A.down(false);
    await A.backend.scheduledSync.wake();
    await A.backend.scheduled.refresh();
    await vi.waitFor(async () => expect(await A.sends()).toHaveLength(1));
  });

  it("a report refused doesn't hold back the ones behind it", async () => {
    const { share, A } = await pair();
    const reports = A.store.sharedSends.reports;
    const ids = ["a", "b"].map((c) => c.repeat(22));
    for (const [i, sendId] of ids.entries()) {
      await reports.begin({ sendId, acct: ACCOUNT, accountId: A.gmail.id, revision: 1, attempt: `attempt-${i}`, at: NOW + i });
      await reports.settle(sendId, "givenBack", "no");
    }
    refuse(share, A, (route, body) => route === "sends/report" && body.sendId === ids[0]);
    await A.backend.scheduledSync.wake();
    // the second reached the object, which has no such send: done with; the first stays
    expect((await reports.list()).map((r) => r.sendId)).toEqual([ids[0]]);
  });
});
