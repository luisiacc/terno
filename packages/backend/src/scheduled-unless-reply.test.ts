import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryTransportPair, RpcClient, type ScheduledFailure, type ScheduledSnapshot } from "@terno/core/rpc";
import { createAccount, sqlDb } from "@terno/db";
import { demoRegistry } from "@terno/mail";
import { msg } from "@terno/store/conformance";
import type { IncomingMessage } from "@terno/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import { CHECK_AGAIN_MS, FAILED_KEY, realReply, UNCHECKED_MAX_MS } from "./scheduled";

/**
 * Plan 435: a scheduled reply that goes only if nobody replies. A reply coming into its conversation cancels it at once
 * (the draft back, the person told who replied); at its time it goes only once its account's mail was checked since.
 */

const NOW = Date.UTC(2026, 9, 31, 12);
const HOUR = 3_600_000;
const ME = { name: "Me", email: "me@example.com" };
const ANA = { name: "Ana Pérez", email: "ana@friends.com" };
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const c of cleanups.splice(0).reverse()) await c();
});

const turn = () => new Promise((r) => setImmediate(r));
async function settle() {
  for (let i = 0; i < 10; i++) await turn();
}

async function setup() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const clock = { now: NOW };
  const dir = mkdtempSync(join(tmpdir(), "terno-unless-"));
  const backend = new Backend({ dbPath: join(dir, "terno.db"), version: "test", cipher: plaintextCipher, providers: demoRegistry, now: () => clock.now, autoSync: false });
  await backend.store.ready;
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "renderer", origin: "renderer" });
  const client = new RpcClient(c);
  cleanups.push(async () => {
    await backend.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  });
  const account = createAccount(sqlDb(backend.store), { kind: "gmail", email: ME.email, displayName: "Me", color: "brown" }).id;
  const events: ScheduledSnapshot[] = [];
  client.on("scheduled", (e) => events.push(e));
  const checks: number[] = [];
  vi.spyOn(backend as unknown as { syncInBackground(id: number): void }, "syncInBackground").mockImplementation((id) => void checks.push(id));
  const advance = async (ms: number) => {
    clock.now += ms;
    vi.advanceTimersByTime(ms);
    await settle();
  };
  /** mail into the store as a pass would bring it, the windows and the scheduler told */
  const arrive = async (m: Partial<IncomingMessage>) => {
    const r = await backend.store.sync.ingest([msg({ accountId: account, ...m })], { applyFilters: false, now: clock.now, classifier: null });
    backend.notifyChanged(r.touched);
    await settle();
  };
  // Ana's question, two days ago, and the conversation it starts
  await arrive({ rfcMessageId: "q@friends.com", providerMsgId: "q", providerThreadId: "t1", from: ANA, to: [ME], subject: "Contract", date: NOW - 48 * HOUR });
  const threadId = (await threads(backend))[0]!;
  const sourceId = (await messageIds(backend))[0]!;
  const reply = async (o: { unlessReply?: boolean; sendAt?: number } = {}) => {
    const d = (await client.call("drafts.save", { accountId: account, threadId, mode: "reply", inReplyToMessageId: sourceId, to: [ANA], cc: [], subject: "Re: Contract", bodyText: "Any news?" }))!;
    await client.call("compose.schedule", { accountId: account, to: [ANA], subject: d.subject, bodyText: "Any news?", inReplyToMessageId: sourceId, draftId: d.id, draftGeneration: d.generation!, draftRevision: d.revision, sendAt: o.sendAt ?? NOW + 24 * HOUR, ...(o.unlessReply !== false && { unlessReply: true }) });
    await settle();
    return d;
  };
  const sends = async () => (await backend.store.ops.recent(50)).filter((o) => o.kind === "send");
  const failed = () => backend.store.settings.get<ScheduledFailure[]>(FAILED_KEY, []);
  return { backend, client, account, threadId, events, checks, clock, advance, arrive, reply, sends, failed };
}

async function threads(backend: Backend): Promise<number[]> {
  return sqlDb(backend.store).all<{ id: number }>("SELECT id FROM threads ORDER BY id").map((r) => r.id);
}
async function messageIds(backend: Backend): Promise<number[]> {
  return sqlDb(backend.store).all<{ id: number }>("SELECT id FROM messages ORDER BY id").map((r) => r.id);
}

describe("scheduled sends: only if they haven't replied (plan 435)", () => {
  it("a reply arriving before its time cancels it: the draft is back and the person is told who replied, once", async () => {
    const { backend, client, events, clock, arrive, reply, sends, failed } = await setup();
    const d = await reply();
    expect(events.at(-1)!.items).toEqual([expect.objectContaining({ draftId: d.id, unlessReply: true })]);
    clock.now += 3 * HOUR;
    await arrive({ rfcMessageId: "a@friends.com", inReplyTo: "q@friends.com", references: ["q@friends.com"], providerThreadId: "t1", from: ANA, to: [ME], subject: "Re: Contract", date: clock.now });
    expect(await backend.store.scheduled.list()).toEqual([]);
    expect((await client.call("drafts.list", {})).map((x) => x.id)).toEqual([d.id]);
    expect(await failed()).toEqual([expect.objectContaining({ draftId: d.id, kind: "replied", who: "Ana Pérez", message: "Ana Pérez replied, so your follow-up wasn’t sent. It’s in Drafts." })]);
    expect(events.at(-1)!.items).toEqual([]);
    expect(await sends()).toEqual([]);
  });

  it("automatic replies, Spam, your own mail and what was already there don't count", async () => {
    const { backend, clock, arrive, reply, failed } = await setup();
    // already there when it was scheduled (read before scheduling), even dated after its question
    await arrive({ rfcMessageId: "early@friends.com", inReplyTo: "q@friends.com", providerThreadId: "t1", from: ANA, to: [ME], subject: "Re: Contract", date: NOW - HOUR });
    const d = await reply();
    clock.now += HOUR;
    const thread: Partial<IncomingMessage> = { inReplyTo: "q@friends.com", references: ["q@friends.com"], providerThreadId: "t1", to: [ME], date: clock.now };
    await arrive({ ...thread, rfcMessageId: "ooo@friends.com", from: ANA, subject: "Automatic reply: Re: Contract" });
    await arrive({ ...thread, rfcMessageId: "bulk@friends.com", from: ANA, subject: "Re: Contract", bulk: true });
    await arrive({ ...thread, rfcMessageId: "bounce@friends.com", from: { name: "Mail Delivery Subsystem", email: "mailer-daemon@googlemail.com" }, subject: "Re: Contract" });
    await arrive({ ...thread, rfcMessageId: "spam@friends.com", from: ANA, subject: "Re: Contract", isSpam: true, inInbox: false });
    await arrive({ ...thread, rfcMessageId: "mine@example.com", from: ME, to: [ANA], subject: "Re: Contract", isSent: true });
    expect((await backend.store.scheduled.list()).map((s) => s.draftId)).toEqual([d.id]);
    expect(await failed()).toEqual([]);
  });

  it("a reply dated before the line but arriving after it was scheduled still counts", async () => {
    const { backend, clock, arrive, reply, failed } = await setup();
    const d = await reply();
    clock.now += HOUR;
    // their clock is behind: dated before Ana's own question
    await arrive({ rfcMessageId: "skewed@friends.com", inReplyTo: "q@friends.com", providerThreadId: "t1", from: ANA, to: [ME], subject: "Re: Contract", date: NOW - 72 * HOUR });
    expect(await backend.store.scheduled.list()).toEqual([]);
    expect(await failed()).toEqual([expect.objectContaining({ draftId: d.id, kind: "replied" })]);
  });

  it("at its time it waits for a check of its mail (a pass asked for), then goes; without the condition it goes at once", async () => {
    const { backend, account, events, checks, advance, reply, sends } = await setup();
    const plain = await reply({ unlessReply: false, sendAt: NOW + HOUR });
    const d = await reply({ sendAt: NOW + HOUR });
    expect(events.at(-1)!.items.find((i) => i.draftId === plain.id)?.unlessReply).toBeUndefined();
    await advance(HOUR);
    expect(await sends()).toHaveLength(1);
    expect((await backend.store.scheduled.list()).map((s) => s.draftId)).toEqual([d.id]);
    expect(checks).toEqual([account]);
    expect(events.at(-1)!.items).toEqual([expect.objectContaining({ draftId: d.id, checking: true })]);
    // a pass that began before its time doesn't count
    backend.mailChecked(account, NOW + HOUR - 1);
    await settle();
    expect(await sends()).toHaveLength(1);
    // one that began after it does
    backend.mailChecked(account, NOW + HOUR + 1_000);
    await settle();
    expect(await sends()).toHaveLength(2);
    expect(await backend.store.scheduled.list()).toEqual([]);
  });

  it("Send now goes at once, without waiting for a check of its mail (the owner's call); a plain new time still waits", async () => {
    const { backend, client, checks, advance, reply, sends } = await setup();
    const d = await reply();
    // a new time, due now, but not Send now: it still waits for a check
    await client.call("scheduled.reschedule", { draftId: d.id, sendAt: NOW });
    await advance(0);
    expect(await sends()).toEqual([]);
    expect(checks).toHaveLength(1);
    await client.call("scheduled.reschedule", { draftId: d.id, sendAt: NOW, now: true });
    await advance(0);
    expect(await sends()).toHaveLength(1);
    expect(await backend.store.scheduled.list()).toEqual([]);
    expect(checks).toHaveLength(1);
  });

  it("at its time, a reply the check brought in cancels it instead of sending it", async () => {
    const { backend, account, clock, advance, reply, sends, failed } = await setup();
    const d = await reply({ sendAt: NOW + HOUR });
    // the reply came in while the scheduler couldn't look (in the store, nothing told yet)
    await backend.store.sync.ingest([msg({ accountId: account, rfcMessageId: "late@friends.com", inReplyTo: "q@friends.com", providerThreadId: "t1", from: ANA, to: [ME], subject: "Re: Contract", date: NOW + 30 * 60_000 })], { applyFilters: false, now: clock.now, classifier: null });
    await advance(HOUR);
    backend.mailChecked(account, clock.now);
    await settle();
    expect(await sends()).toEqual([]);
    expect(await backend.store.scheduled.list()).toEqual([]);
    expect(await failed()).toEqual([expect.objectContaining({ draftId: d.id, kind: "replied" })]);
  });

  it("held a day without a check, it's given back, never sent; the fallback look asks again, not at every look", async () => {
    const { backend, account, checks, advance, reply, sends, failed } = await setup();
    const d = await reply({ sendAt: NOW + HOUR });
    await advance(HOUR);
    expect(checks).toEqual([account]);
    await advance(CHECK_AGAIN_MS);
    expect(checks).toEqual([account, account]);
    for (let held = CHECK_AGAIN_MS; held <= UNCHECKED_MAX_MS; held += CHECK_AGAIN_MS) await advance(CHECK_AGAIN_MS);
    expect(await sends()).toEqual([]);
    expect(await backend.store.scheduled.list()).toEqual([]);
    expect(await failed()).toEqual([expect.objectContaining({ draftId: d.id, kind: "unchecked" })]);
  });

  it("refuses the condition on a message that answers nothing", async () => {
    const { client, account } = await setup();
    const d = (await client.call("drafts.save", { accountId: account, to: [ANA], cc: [], subject: "Hello", bodyText: "Hi" }))!;
    await expect(client.call("compose.schedule", { accountId: account, to: [ANA], subject: "Hello", bodyText: "Hi", draftId: d.id, draftGeneration: d.generation!, draftRevision: d.revision, sendAt: NOW + HOUR, unlessReply: true })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("only if they haven't replied: after the Codex code review (plan 435)", () => {
  it("#1: refuses the condition on a reply sent from another account than its conversation's (the answer would never be seen)", async () => {
    const { backend, client } = await setup();
    const other = createAccount(sqlDb(backend.store), { kind: "gmail", email: "me@work.com", displayName: "Work", color: "teal" }).id;
    const sourceId = (await messageIds(backend))[0]!;
    const d = (await client.call("drafts.save", { accountId: other, threadId: null, mode: "reply", inReplyToMessageId: sourceId, to: [ANA], cc: [], subject: "Re: Contract", bodyText: "Any news?" }))!;
    await expect(client.call("compose.schedule", { accountId: other, to: [ANA], subject: d.subject, bodyText: "Any news?", inReplyToMessageId: sourceId, draftId: d.id, draftGeneration: d.generation!, draftRevision: d.revision, sendAt: NOW + HOUR, unlessReply: true })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await backend.store.scheduled.list()).toEqual([]);
  });

  it("#2: a pass stopped early (a background check out of time) isn't a check of the mail", async () => {
    const { backend, account } = await setup();
    const checked = vi.spyOn(backend, "mailChecked");
    vi.useRealTimers();
    await backend.syncAccount(account, undefined, { signal: AbortSignal.abort() });
    expect(checked).not.toHaveBeenCalled();
    await backend.syncAccount(account);
    expect(checked).toHaveBeenCalledWith(account, expect.any(Number));
  });

  it("#6: a held send moved to a later time waits for that time, never a timer that fires at once again and again", async () => {
    const { backend, client, checks, advance, reply } = await setup();
    const d = await reply({ sendAt: NOW + HOUR });
    await advance(HOUR);
    expect(checks).toHaveLength(1);
    await client.call("scheduled.reschedule", { draftId: d.id, sendAt: NOW + 30 * HOUR });
    await settle();
    const looks = vi.spyOn(backend.store.scheduled, "list");
    await advance(CHECK_AGAIN_MS + 1_000);
    expect(looks.mock.calls.length).toBeLessThan(5);
    expect(checks).toHaveLength(1);
    expect((await client.call("scheduled.list", {})).items).toEqual([expect.objectContaining({ draftId: d.id })]);
    expect((await client.call("scheduled.list", {})).items[0]!.checking).toBeUndefined();
  });

  describe("turned on or off in its own menu (the owner's pick B1)", () => {
    it("turned on for a plain scheduled reply: what came before stays seen, a reply after it cancels; its time unchanged", async () => {
      const { backend, client, events, clock, arrive, reply, failed } = await setup();
      const d = await reply({ unlessReply: false });
      // Ana answered after it was scheduled, before the condition was turned on: the person saw it then
      clock.now += HOUR;
      await arrive({ rfcMessageId: "seen@friends.com", inReplyTo: "q@friends.com", providerThreadId: "t1", from: ANA, to: [ME], subject: "Re: Contract", date: clock.now });
      await client.call("scheduled.unlessReply", { draftId: d.id, on: true });
      await settle();
      expect(events.at(-1)!.items).toEqual([expect.objectContaining({ draftId: d.id, sendAt: NOW + 24 * HOUR, unlessReply: true })]);
      expect((await backend.store.scheduled.get(d.id))!.unlessAfter).toBe(clock.now);
      // again: nothing changes
      await client.call("scheduled.unlessReply", { draftId: d.id, on: true });
      expect((await backend.store.scheduled.list()).map((s) => s.draftId)).toEqual([d.id]);
      clock.now += HOUR;
      await arrive({ rfcMessageId: "after@friends.com", inReplyTo: "q@friends.com", providerThreadId: "t1", from: ANA, to: [ME], subject: "Re: Contract", date: clock.now });
      expect(await backend.store.scheduled.list()).toEqual([]);
      expect(await failed()).toEqual([expect.objectContaining({ draftId: d.id, kind: "replied" })]);
    });

    it("turned off: a reply no longer cancels it, and at its time it goes without waiting for a check, even one already waiting", async () => {
      const { backend, client, events, checks, clock, advance, arrive, reply, sends } = await setup();
      const d = await reply({ sendAt: NOW + HOUR });
      await advance(HOUR);
      // its time came: it waits for a check of the mail
      expect(checks).toHaveLength(1);
      expect(events.at(-1)!.items).toEqual([expect.objectContaining({ draftId: d.id, checking: true })]);
      await client.call("scheduled.unlessReply", { draftId: d.id, on: false });
      await advance(0);
      expect(await sends()).toHaveLength(1);
      expect(checks).toHaveLength(1);
      // and one turned off before its time: a reply in its conversation leaves it scheduled
      const later = await reply({ sendAt: NOW + 24 * HOUR });
      await client.call("scheduled.unlessReply", { draftId: later.id, on: false });
      await settle();
      expect(events.at(-1)!.items.find((i) => i.draftId === later.id)?.unlessReply).toBeUndefined();
      expect((await backend.store.scheduled.get(later.id))!.unlessAfter).toBeNull();
      clock.now += HOUR;
      await arrive({ rfcMessageId: "a@friends.com", inReplyTo: "q@friends.com", providerThreadId: "t1", from: ANA, to: [ME], subject: "Re: Contract", date: clock.now });
      expect((await backend.store.scheduled.list()).map((s) => s.draftId)).toEqual([later.id]);
    });

    it("Codex's code review: an Edit message (or a new time) from another window while it's being turned wins; the draft isn't scheduled again", async () => {
      const { backend, client, reply } = await setup();
      const d = await reply({ unlessReply: false });
      let go: () => void = () => {};
      const turning = backend.scheduled.setUnlessReply(d.id, true, () => new Promise<void>((r) => { go = r; }));
      await settle();
      expect(await client.call("scheduled.cancel", { draftId: d.id })).toEqual({ ok: true });
      go();
      expect(await turning).toBe("gone");
      expect(await backend.store.scheduled.list()).toEqual([]);
      // and a new time meanwhile keeps its time
      const e = await reply({ unlessReply: false });
      const again = backend.scheduled.setUnlessReply(e.id, true, () => new Promise<void>((r) => { go = r; }));
      await settle();
      await client.call("scheduled.reschedule", { draftId: e.id, sendAt: NOW + 30 * HOUR });
      go();
      expect(await again).toBe("gone");
      expect(await backend.store.scheduled.get(e.id)).toMatchObject({ sendAt: NOW + 30 * HOUR, unlessAfter: null });
    });

    it("Codex's code review: turned on, its moment is now (a reply check from before it can't act on it), and a reply that came in before the next look is still seen", async () => {
      const { backend, clock, reply, failed } = await setup();
      const d = await reply({ unlessReply: false });
      clock.now += HOUR;
      const poke = vi.spyOn(backend.scheduled, "poke").mockImplementation(() => {});
      expect(await backend.scheduled.setUnlessReply(d.id, true, async () => {})).toBe("ok");
      expect((await backend.store.scheduled.get(d.id))!.setAt).toBe(clock.now);
      // Ana answers before the scheduler looked again: nothing told it about her conversation
      clock.now += 60_000;
      await backend.store.sync.ingest([msg({ accountId: (await backend.store.accounts.list())[0]!.id, rfcMessageId: "quick@friends.com", inReplyTo: "q@friends.com", providerThreadId: "t1", from: ANA, to: [ME], subject: "Re: Contract", date: clock.now })], { applyFilters: false, now: clock.now, classifier: null });
      poke.mockRestore();
      backend.scheduled.poke();
      await settle();
      expect(await backend.store.scheduled.list()).toEqual([]);
      expect(await failed()).toEqual([expect.objectContaining({ draftId: d.id, kind: "replied" })]);
    });

    it("Codex's code review: a reply whose draft lost its conversation can't wait for an answer: refused, never shown on while it isn't", async () => {
      const { backend, client, account } = await setup();
      const sourceId = (await messageIds(backend))[0]!;
      const d = (await client.call("drafts.save", { accountId: account, threadId: null, mode: "reply", inReplyToMessageId: sourceId, to: [ANA], cc: [], subject: "Re: Contract", bodyText: "Any news?" }))!;
      await client.call("compose.schedule", { accountId: account, to: [ANA], subject: d.subject, bodyText: "Any news?", inReplyToMessageId: sourceId, draftId: d.id, draftGeneration: d.generation!, draftRevision: d.revision, sendAt: NOW + HOUR });
      await settle();
      await expect(client.call("scheduled.unlessReply", { draftId: d.id, on: true })).rejects.toMatchObject({ code: "BAD_REQUEST", message: "Terno can’t tell which conversation this reply belongs to, so it can’t wait for an answer." });
      expect((await backend.store.scheduled.get(d.id))!.unlessAfter).toBeNull();
    });

    it("refused as scheduling with it is: a new message, a send that isn't scheduled", async () => {
      const { client, account } = await setup();
      const d = (await client.call("drafts.save", { accountId: account, threadId: null, mode: "new", to: [ANA], cc: [], subject: "Hello", bodyText: "Hi" }))!;
      await client.call("compose.schedule", { accountId: account, to: [ANA], subject: "Hello", bodyText: "Hi", draftId: d.id, draftGeneration: d.generation!, draftRevision: d.revision, sendAt: NOW + HOUR });
      await settle();
      await expect(client.call("scheduled.unlessReply", { draftId: d.id, on: true })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      // turning off what isn't on is nothing to refuse
      await client.call("scheduled.unlessReply", { draftId: d.id, on: false });
      await expect(client.call("scheduled.unlessReply", { draftId: d.id + 100, on: true })).rejects.toMatchObject({ code: "NOT_FOUND" });
    });
  });
});

it("Codex code review round 2 #3: a pass that leaves more of the mail for the next (a chunk, a resync) isn't a check of it", async () => {
  let owes = true;
  const registry = {
    create: () => ({ async verify() {}, async sync(sink: { again?: () => void }) { if (owes) sink.again?.(); }, async execute() {}, async close() {} }),
    async verifyImap() {}, async connectGmail() { throw new Error("unused"); },
  } as unknown as ConstructorParameters<typeof Backend>[0]["providers"];
  const dir = mkdtempSync(join(tmpdir(), "terno-unless-owes-"));
  const backend = new Backend({ dbPath: join(dir, "t.db"), version: "t", cipher: plaintextCipher, providers: registry, autoSync: false });
  cleanups.push(async () => { await backend.stop().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });
  await backend.store.ready;
  const id = createAccount(sqlDb(backend.store), { kind: "gmail", email: ME.email, displayName: "Me", color: "brown", providerConfig: {} }).id;
  const checked = vi.spyOn(backend, "mailChecked");
  vi.spyOn(backend as unknown as { continueBackfill(id: number): void }, "continueBackfill").mockImplementation(() => {});
  await backend.syncAccount(id);
  expect(checked).not.toHaveBeenCalled();
  owes = false;
  await backend.syncAccount(id);
  expect(checked).toHaveBeenCalledWith(id, expect.any(Number));
});

describe("realReply (plan 435)", () => {
  const m = (subject: string, email = "ana@friends.com", bulk = false) => ({ subject, email, bulk });
  it("is a person's answer, not an out-of-office, a bounce or bulk mail", () => {
    expect(realReply(m("Re: Contract"))).toBe(true);
    expect(realReply(m("Auto: on holiday"))).toBe(false);
    expect(realReply(m("Out of Office: Re: Contract"))).toBe(false);
    expect(realReply(m("Respuesta automática: Re: Contrato"))).toBe(false);
    expect(realReply(m("Undeliverable: Re: Contract"))).toBe(false);
    expect(realReply(m("Re: Contract", "MAILER-DAEMON@example.com"))).toBe(false);
    expect(realReply(m("Re: Contract", "ana@friends.com", true))).toBe(false);
    // words later in a subject aren't a sign
    expect(realReply(m("Re: the auto: reply settings"))).toBe(true);
  });
});
