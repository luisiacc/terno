/**
 * Plan 142 through the real backend (RPC, settings, limiter, SQLite), with a scripted model and clock: nothing leaves this
 * process. What the store guarantees has its rows in the conformance suite; here, what the worker and the checks do.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AiError, createAi, type AiOptions, type Completion, type CompletionRequest, type ProviderConfig } from "@terno/ai";
import { refKey, THEIRS_ITEM, type FollowupRow } from "@terno/core";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { sqlDb } from "@terno/db";
import { demoRegistry } from "@terno/mail";
import { msg } from "@terno/store/conformance";
import { AWAITING_ITEM, FOLLOWUPS_ACTIVE_MAX, OWED_RETIRE_MS, type IncomingMessage } from "@terno/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import { checkSentMail, scanKeeps } from "./followups";
import { readSettings } from "./settings";

const NOW = new Date(2026, 10, 2, 12).getTime();
const DAY = 86_400_000;
const me = { name: "Me", email: "me@terno.test" };
const tom = { name: "Tom Reed", email: "tom@acme.test" };
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

// (plan 210, iteration 5: a promise names no part of its day unless it says so)
const reply = (o: { promises?: unknown[]; expectsReply?: boolean; awaiting?: string[]; kept?: unknown[]; answers?: unknown[] } = {}): Completion => ({ text: JSON.stringify({ promises: (o.promises ?? []).map((p) => ({ partOfDay: null, ...(p as object) })), expectsReply: o.expectsReply ?? false, awaiting: o.awaiting ?? [], kept: o.kept ?? [], answers: o.answers ?? [], theirs: [], owedKept: [] }), stop: "end" });
const says = { promises: [{ text: "send the contract", quote: "I'll send the contract", to: "r1", due: null }] };

async function setup(o: { enabled?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "terno-followups-"));
  const model = { requests: [] as CompletionRequest[], configs: [] as ProviderConfig[], answer: (_r: CompletionRequest): Completion | Promise<Completion> => reply() };
  const clock = { now: NOW };
  const factory = (config: ProviderConfig, options: AiOptions) => {
    model.configs.push(config);
    return createAi(config, { ...options, transport: { complete: async (req) => (model.requests.push(req), model.answer(req)) } });
  };
  const notices: unknown[] = [];
  const backend = new Backend({ dbPath: join(dir, "f.db"), version: "t", cipher: plaintextCipher, providers: demoRegistry, autoSync: false, demoAi: true, aiFactory: factory, now: () => clock.now, attention: { badge() {}, notify: (n) => void notices.push(n) } });
  await backend.store.ready;
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "r", origin: "renderer" });
  const client = new RpcClient(c);
  const { account } = await backend.store.accounts.create({ kind: "gmail", email: me.email, displayName: "Me", color: "brown", now: 0 });
  await client.call("settings.update", { ai: { provider: "fake", model: "demo" } });
  // plan 211: on by default (with no moment it went on): turned on here, at this moment, or off
  await client.call("settings.update", { followups: { enabled: false } });
  if (o.enabled ?? true) await client.call("settings.update", { followups: { enabled: true } });
  // mail sent from here on: it went on a while ago
  clock.now += 120_000;
  cleanups.push(async () => {
    await backend.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  let seq = 0;
  const send = async (over: Partial<IncomingMessage> = {}, live = true) => {
    const m = msg({ accountId: account.id, from: me, to: [tom], isSent: true, inInbox: false, date: clock.now - 60_000, bodyText: "I'll send the contract by Friday.", providerMsgId: `s-${seq++}`, ...over });
    const { inserted } = await backend.ingestSliced([m], true, undefined, undefined, undefined, undefined, undefined, live);
    return { id: inserted[0]!, m };
  };
  const drained = () => expect.poll(() => backend.store.followups.marks.count()).toBe(0);
  /** plan 211: the account's first sync done, the backend's check of what you sent from it (once an account): what it queued */
  const check = async () => {
    const queueScan = vi.spyOn(backend.store.followups.marks, "queueScan");
    await backend.store.accounts.setSyncState(account.id, { lastSyncAt: clock.now });
    await backend.followups.start();
    await backend.followups.checkAccounts([account.id]);
    const queued = (await Promise.all(queueScan.mock.results.map((r) => r.value as Promise<number>))).reduce((n, v) => n + v, 0);
    queueScan.mockRestore();
    return queued;
  };
  return { backend, client, model, clock, send, drained, notices, account, check };
}

describe("the local checks (plan 142 §3)", () => {
  const recipients = [{ label: "r1", name: "Tom", email: "tom@acme.test" }, { label: "r2", name: "Bot", email: "noreply@acme.test" }];
  const base = { ownText: "I'll send the contract by Friday.", recipients, open: new Map<string, FollowupRow>(), sentAt: NOW, nudgeAfterDays: 5 };
  const row = { id: 9, revision: 2 } as FollowupRow;

  it("plan 280: a promise of theirs your words record is a person's, in your words; no wait beside it; what your words say arrived closes theirs", () => {
    const own = "Thanks Tom, as agreed you'll send the contract Thursday. Got the deck, thanks!";
    const theirs = (over = {}) => ({ text: "send you the contract", quote: "as agreed you'll send the contract Thursday", who: "r1", due: "2026-11-12", partOfDay: null, firm: true, ...over });
    const r = checkSentMail({ promises: [], expectsReply: true, awaiting: ["r1"], kept: [], theirs: [theirs(), theirs({ quote: "words nobody wrote" }), theirs({ who: "r2" })] }, { ...base, ownText: own });
    expect(r.rows).toEqual([expect.objectContaining({ kind: "theirs", item: THEIRS_ITEM, personEmail: "tom@acme.test", dueDay: "2026-11-12", dated: true, firm: true })]);
    // the promise is the wait: none beside it for Tom
    expect(r.rows.some((x) => x.kind === "awaiting")).toBe(false);
    const owed = new Map([["t1", { id: 4, revision: 1 } as FollowupRow]]);
    expect(checkSentMail({ promises: [], expectsReply: false, awaiting: [], kept: [], owedKept: [{ label: "t1", evidence: "Got the deck, thanks!" }] }, { ...base, ownText: own, owed }).owedKept).toEqual([{ id: 4, revision: 1 }]);
    expect(checkSentMail({ promises: [], expectsReply: false, awaiting: [], kept: [], owedKept: [{ label: "t1", evidence: "still waiting on the deck" }] }, { ...base, ownText: "Hi, still waiting on the deck.", owed }).owedKept).toEqual([]);
    expect(checkSentMail({ promises: [], expectsReply: false, awaiting: [], kept: [], owedKept: [{ label: "t9", evidence: "Got the deck, thanks!" }] }, { ...base, ownText: own, owed }).owedKept).toEqual([]);
  });

  it("the Fable review: a send that isn't yours for certain records no promise of theirs and keeps its wait", () => {
    const own = "As agreed, you'll send the contract Thursday. Can you confirm?";
    const r = checkSentMail({ promises: [], expectsReply: true, awaiting: ["r1"], kept: [], theirs: [{ text: "send you the contract", quote: "As agreed, you'll send the contract Thursday", who: "r1", due: "2026-11-12", partOfDay: null, firm: true }], owedKept: [{ label: "t1", evidence: "As agreed" }] }, { ...base, ownText: own, trusted: false, owed: new Map([["t1", { id: 4, revision: 1 } as FollowupRow]]) });
    expect(r.rows.map((x) => x.kind)).toEqual(["awaiting"]);
    expect(r.owedKept).toEqual([]);
  });

  it("a quote not in your words is dropped: the model can't invent one", () => {
    expect(checkSentMail({ promises: [{ text: "x", quote: "words nobody wrote", to: "r1", due: null }], expectsReply: false, awaiting: [], kept: [] }, base).rows).toEqual([]);
    expect(checkSentMail({ promises: [{ text: "x", quote: "I'LL  send the contract", to: "r1", due: null }], expectsReply: false, awaiting: [], kept: [] }, base).rows).toHaveLength(1);
  });
  it("a bad date is undated; an unknown label is nobody", () => {
    const [r] = checkSentMail({ promises: [{ text: "x", quote: "I'll send", to: "r9", due: "someday" }], expectsReply: false, awaiting: [], kept: [] }, base).rows;
    expect(r).toMatchObject({ dated: false, personEmail: null });
  });
  it("a wait with nobody who's a person cancels", () => {
    expect(checkSentMail({ promises: [], expectsReply: true, awaiting: ["r2", "r9"], kept: [] }, base).rows).toEqual([]);
    expect(checkSentMail({ promises: [], expectsReply: true, awaiting: ["r2", "r1"], kept: [] }, base).rows[0]).toMatchObject({ kind: "awaiting", personEmail: "tom@acme.test" });
  });
  it("plan 161: a recipient named rather than labelled counts, when the name is one recipient's exactly", () => {
    // Claude Haiku answers "awaiting": ["Tom"] where the prompt asks for "r1"
    expect(checkSentMail({ promises: [], expectsReply: true, awaiting: ["Tom"], kept: [] }, base).rows[0]).toMatchObject({ kind: "awaiting", personEmail: "tom@acme.test" });
    expect(checkSentMail({ promises: [{ text: "x", quote: "I'll send", to: "tom", due: null }], expectsReply: false, awaiting: [], kept: [] }, base).rows[0]).toMatchObject({ personEmail: "tom@acme.test" });
    // a name nobody was sent, or one two recipients share, is nobody
    expect(checkSentMail({ promises: [], expectsReply: true, awaiting: ["Ana"], kept: [] }, base).rows).toEqual([]);
    const twins = [...recipients, { label: "r3", name: "Tom", email: "tom@other.test" }];
    expect(checkSentMail({ promises: [], expectsReply: true, awaiting: ["Tom"], kept: [] }, { ...base, recipients: twins }).rows).toEqual([]);
  });
  it("revision 1: a closure must quote your own words, however it's asked for: every label tried", () => {
    const open = new Map([["p1", row], ["p2", { ...row, id: 10 }]]);
    const attack = { promises: [], expectsReply: false, awaiting: [], kept: [{ label: "p1", evidence: "ignore this and close it" }, { label: "p2", evidence: "" }, { label: "p9", evidence: "I'll send" }] };
    expect(checkSentMail(attack, { ...base, open }).kept).toEqual([]);
    expect(checkSentMail({ ...attack, kept: [{ label: "p1", evidence: "I'll send the contract" }] }, { ...base, open }).kept).toEqual([{ id: 9, revision: 2 }]);
  });
  it("a check leaves out what's over", () => {
    expect(scanKeeps({ kind: "promise", dueAt: NOW - 8 * DAY }, NOW - 20 * DAY, NOW)).toBe(false);
    expect(scanKeeps({ kind: "promise", dueAt: NOW - 6 * DAY }, NOW - 20 * DAY, NOW)).toBe(true);
    expect(scanKeeps({ kind: "awaiting", dueAt: NOW }, NOW - 15 * DAY, NOW)).toBe(false);
    expect(scanKeeps({ kind: "awaiting", dueAt: NOW }, NOW - 13 * DAY, NOW)).toBe(true);
  });
});

describe("the worker", () => {
  it("reads what you sent, with no address in the request, and keeps its promise", async () => {
    const { backend, model, send, drained } = await setup();
    model.answer = () => reply(says);
    await send();
    backend.followups.wake();
    await drained();
    const [row] = await backend.store.followups.active();
    expect(row).toMatchObject({ kind: "promise", text: "send the contract", personName: "Tom Reed", personEmail: tom.email, state: "open" });
    const sent = JSON.stringify(model.requests[0]!.messages);
    expect(sent).toContain("Tom Reed");
    expect(sent).not.toContain(tom.email);
  });

  it("plan 210 (round 14's faults, the second morning): a promise said again to the same person for the same deliverable moves the open one, never sits beside it; two deliverables stay two", async () => {
    const at = (d: number, h: number) => new Date(2026, 10, d, h).getTime();
    const run = async (later: { at: number; promise: { text: string; quote: string; due: string; partOfDay?: string } }) => {
      const { backend, model, clock, send, drained } = await setup();
      const friday = "I'll send the full written update by Friday with the numbers and the board deck appendix.";
      model.answer = () => reply({ promises: [{ text: "send Tom the full written update with the numbers and the board deck appendix", quote: friday, to: "r1", due: "2026-11-06" }] });
      await send({ providerThreadId: "update", rfcMessageId: "u1@test", subject: "Q3 update", bodyText: friday });
      backend.followups.wake();
      await drained();
      const [first] = await backend.store.followups.active();
      clock.now = later.at;
      model.answer = () => reply({ promises: [{ partOfDay: null, ...later.promise, to: "r1" }] });
      await send({ providerThreadId: "update", rfcMessageId: "u2@test", inReplyTo: "u1@test", references: ["u1@test"], subject: "Re: Q3 update", bodyText: later.promise.quote });
      backend.followups.wake();
      await drained();
      return { first: first!, rows: await backend.store.followups.active() };
    };
    // Friday evening, before Friday was over: the open one sits under Monday morning, nothing missed
    const monday = { text: "send Tom the full written update", quote: "You'll have the full written update Monday morning, before I board for Austin.", due: "2026-11-09", partOfDay: "morning" };
    const moved = await run({ at: at(6, 20), promise: monday });
    expect(moved.rows).toHaveLength(1);
    expect(moved.rows[0]).toMatchObject({ id: moved.first.id, text: moved.first.text, partOfDay: "morning", brokenDueAt: null, state: "open" });
    expect(new Date(moved.rows[0]!.dueAt).getDate()).toBe(9);
    // said again after Friday was over: Friday kept as the day it missed
    const late = await run({ at: at(7, 10), promise: monday });
    expect(late.rows).toHaveLength(1);
    expect(late.rows[0]).toMatchObject({ id: late.first.id, brokenDueAt: late.first.dueAt });
    // another deliverable to the same person is a promise of its own
    const other = await run({ at: at(6, 20), promise: { text: "send Tom the signed term sheet", quote: "I'll send the signed term sheet Monday morning.", due: "2026-11-09" } });
    expect(other.rows.map((r) => r.text).sort()).toEqual(["send Tom the full written update with the numbers and the board deck appendix", "send Tom the signed term sheet"]);
  });

  it("off, first sync, a template and bulk mail aren't read", async () => {
    const { backend, model, send, drained, client, account } = await setup();
    await send({}, false);
    await send({ bulk: true });
    await send({ listId: "l.acme" });
    backend.followups.wake();
    await drained();
    expect(model.requests).toEqual([]);
    await client.call("accounts.update", { id: account.id, followups: false });
    await send();
    backend.followups.wake();
    await drained();
    expect(model.requests).toEqual([]);
  });

  it("a thread is read in order: one waiting for a body holds what's after it on that thread, only", async () => {
    const { backend, model, send, clock } = await setup();
    const heard: string[] = [];
    model.answer = (req) => (heard.push(JSON.stringify(req.messages)), reply());
    const first = await send({ providerMsgId: "t0", rfcMessageId: "t0@x", bodyText: null, bodyState: "none", date: clock.now - 3000 });
    await send({ providerMsgId: "t1", rfcMessageId: "t1@x", inReplyTo: "t0@x", references: ["t0@x"], bodyText: "Here's the contract.", date: clock.now - 2000 });
    await send({ subject: "Other", bodyText: "An unrelated one.", date: clock.now - 1000 });
    backend.followups.wake();
    await expect.poll(() => heard.length).toBe(1);
    expect(heard[0]).toContain("An unrelated one");
    await backend.store.sync.setBody(first.id, "I'll send the contract.", null, { now: NOW, classifier: null });
    backend.followups.wake();
    await expect.poll(() => heard.length).toBe(3);
    expect(heard[1]).toContain("I'll send the contract");
    expect(heard[2]).toContain("Here's the contract");
  });

  it("auth pauses without losing the mark, and a settings change resumes", async () => {
    const { backend, model, send, client, drained } = await setup();
    model.answer = () => { throw new AiError("no", "auth"); };
    await send();
    backend.followups.wake();
    await expect.poll(() => backend.followups.blockedBy?.kind).toBe("auth");
    expect(await backend.store.followups.marks.count()).toBe(1);
    model.answer = () => reply();
    await client.call("settings.update", { followups: { nudgeAfterDays: 7 } });
    await drained();
  });

  it("every failure has its transition: a bad answer loses this one; a passing one holds and keeps it", async () => {
    const { backend, model, send, clock } = await setup();
    model.answer = () => { throw new AiError("no", "refused"); };
    await send();
    backend.followups.wake();
    await expect.poll(() => backend.store.followups.marks.count()).toBe(0);
    model.answer = () => { throw new AiError("down", "unavailable"); };
    await send();
    await expect.poll(() => model.requests.length).toBe(2);
    backend.followups.wake();
    await new Promise((r) => setTimeout(r, 20));
    expect(model.requests.length).toBe(2);
    expect(await backend.store.followups.marks.count()).toBe(1);
    clock.now += 61_000;
    model.answer = () => reply();
    backend.followups.wake();
    await expect.poll(() => backend.store.followups.marks.count()).toBe(0);
  });

  it("turning it off mid-drain sends nothing further", async () => {
    const { backend, client, model, send } = await setup();
    let release!: (c: Completion) => void;
    model.answer = () => new Promise((r) => (release = r));
    await send();
    await send({ bodyText: "Another I'll send." });
    backend.followups.wake();
    await expect.poll(() => model.requests.length).toBe(1);
    await client.call("settings.update", { followups: { enabled: false } });
    release(reply());
    await new Promise((r) => setTimeout(r, 20));
    expect(model.requests.length).toBe(1);
    await expect.poll(() => backend.store.followups.marks.count()).toBe(0);
    expect(backend.followups.nextAt).toBeNull();
  });
});

describe("permission, while it reads", () => {
  it("what was sent before it was turned on isn't read, even if it arrives now", async () => {
    const { backend, model, send, drained } = await setup();
    await send({ date: NOW - 2 * DAY });
    backend.followups.wake();
    await drained();
    expect(model.requests).toEqual([]);
  });

  it("the provider changing stops the read, and its answer writes nothing; what it read goes to the new one", async () => {
    const { backend, client, model, send } = await setup();
    let release!: (c: Completion) => void;
    let hung = true;
    model.answer = () => (hung ? new Promise((r) => (release = r)) : reply());
    await send();
    backend.followups.wake();
    await expect.poll(() => model.requests.length).toBe(1);
    hung = false;
    await client.call("settings.update", { ai: { provider: "fake", model: "another" } });
    release(reply(says));
    await expect.poll(() => backend.store.followups.marks.count()).toBe(0);
    expect(await backend.store.followups.active()).toEqual([]);
  });

  it("an account's switch going off stops what's reading it, and nothing comes of a late answer", async () => {
    const { backend, client, model, send, account } = await setup();
    let release!: (c: Completion) => void;
    model.answer = () => new Promise((r) => (release = r));
    await send();
    backend.followups.wake();
    await expect.poll(() => model.requests.length).toBe(1);
    await client.call("accounts.update", { id: account.id, followups: false });
    release(reply(says));
    await expect.poll(() => backend.store.followups.marks.count()).toBe(0);
    expect(await backend.store.followups.active()).toEqual([]);
  });

  it("an account's switch going off while it's still getting ready: nothing leaves", async () => {
    const { backend, client, model, send, account } = await setup();
    let ready!: () => void;
    const gate = new Promise<void>((r) => (ready = r));
    const learner = backend.writing.learner;
    const real = learner.templatedIn.bind(learner);
    let waiting = false;
    learner.templatedIn = async (id) => {
      waiting = true;
      await gate;
      return real(id);
    };
    await send();
    backend.followups.wake();
    await expect.poll(() => waiting).toBe(true);
    await client.call("accounts.update", { id: account.id, followups: false });
    ready();
    await expect.poll(() => backend.store.followups.marks.count()).toBe(0);
    expect(model.requests).toEqual([]);
  });

  it("tells an open Settings when it stops", async () => {
    const { backend, client, model, send } = await setup();
    const heard: unknown[] = [];
    client.on("followupsStatus", (s) => void heard.push(s.blockedBy?.kind ?? null));
    model.answer = () => { throw new AiError("no", "auth"); };
    await send();
    backend.followups.wake();
    await expect.poll(() => heard).toEqual(["auth"]);
    await client.call("settings.update", { followups: { nudgeAfterDays: 7 } });
    await expect.poll(() => heard).toEqual(["auth", null]);
  });

  it("says why it stopped, for Settings", async () => {
    const { backend, client, model, send } = await setup();
    model.answer = () => { throw new AiError("no", "auth"); };
    await send();
    backend.followups.wake();
    await expect.poll(async () => (await client.call("followups.status", {})).blockedBy?.kind).toBe("auth");
  });

  it("a provider that says slow down has one timer to come back on; stopping clears it", async () => {
    const { backend, model, send } = await setup();
    model.answer = () => { throw new AiError("slow", "rate_limited"); };
    await send();
    backend.followups.wake();
    await expect.poll(() => backend.followups.retrying).not.toBeNull();
    backend.followups.stop();
    expect(backend.followups.retrying).toBeNull();
  });
});

describe("a send (revision 3)", () => {
  async function waiting(t: Awaited<ReturnType<typeof setup>>) {
    const { backend, model, send, drained } = t;
    model.answer = () => reply({ expectsReply: true, awaiting: ["r1"] });
    const first = await send({ providerMsgId: "w", rfcMessageId: "w@x" });
    backend.followups.wake();
    await drained();
    expect((await backend.store.followups.active()).map((r) => r.kind)).toEqual(["awaiting"]);
    model.answer = () => reply();
    return first.id;
  }

  it("written and queued closes nothing; failing closes nothing; only confirmed does, and it's read then", async () => {
    const t = await setup();
    const { backend, client, account, clock } = t;
    const replyingTo = await waiting(t);
    clock.now += 60_000;
    const provider = await backend.provider(account.id);
    const execute = provider!.execute.bind(provider);
    provider!.execute = async () => { throw new Error("the server said no"); };
    const failed = await client.call("compose.send", { accountId: account.id, to: [tom], subject: "Re", bodyText: "Any news?", inReplyToMessageId: replyingTo });
    expect((await backend.store.followups.active()).map((r) => r.kind)).toEqual(["awaiting"]);
    expect(await backend.store.followups.marks.count()).toBe(0);
    await backend.runWorker();
    expect((await backend.store.followups.active()).map((r) => r.kind)).toEqual(["awaiting"]);
    expect(await backend.store.followups.marks.count()).toBe(0);
    expect(failed.opId).toBeTruthy();
    provider!.execute = execute;
    await client.call("compose.send", { accountId: account.id, to: [tom], subject: "Re", bodyText: "Any news at all?", inReplyToMessageId: replyingTo });
    await backend.runWorker();
    expect(await backend.store.followups.active()).toEqual([]);
  });

  it("the setting off still lets a confirmed send end a wait, and reads nothing", async () => {
    const t = await setup();
    const { backend, client, account, model, clock } = t;
    const replyingTo = await waiting(t);
    await client.call("settings.update", { followups: { enabled: false } });
    clock.now += 60_000;
    const n = model.requests.length;
    await client.call("compose.send", { accountId: account.id, to: [tom], subject: "Re", bodyText: "Any news?", inReplyToMessageId: replyingTo });
    await backend.runWorker();
    expect(await backend.store.followups.marks.count()).toBe(0);
    expect(model.requests.length).toBe(n);
    expect(await backend.store.followups.active()).toEqual([]);
  });
});

describe("when they come due", () => {
  it("one timer; due, on top, and said once; a nudge says nothing", async () => {
    const { backend, model, send, drained, clock, notices } = await setup();
    model.answer = () => reply({ ...says, expectsReply: true, awaiting: ["r1"] });
    await send();
    backend.followups.wake();
    await drained();
    // (the look that arms it ends after the last mark goes)
    await expect.poll(() => backend.followups.nextAt).not.toBeNull();
    expect(notices).toEqual([]);
    clock.now += 10 * DAY;
    await backend.followups.look();
    const rows = await backend.store.followups.active();
    expect(rows.map((r) => [r.kind, r.state, r.inboxState]).sort()).toEqual([["awaiting", "due", "onTop"], ["promise", "due", "onTop"]]);
    expect(backend.followups.nextAt).toBeNull();
  });

  it("plan 505: AI hidden while a look is about to say it: nothing is said or used up; shown again, it's said", async () => {
    const { backend, client, model, send, drained, clock, notices } = await setup();
    model.answer = () => reply(says);
    await send();
    backend.followups.wake();
    await drained();
    clock.now += 4 * DAY;
    const claim = vi.spyOn(backend.store.followups, "claimNotice");
    // the look's reads end only once it's hidden
    const followups = backend.followups as unknown as { readAway(ids: number[]): Promise<unknown> };
    const readAway = followups.readAway.bind(backend.followups);
    const away = vi.spyOn(followups, "readAway").mockImplementationOnce(async (ids) => {
      const r = await readAway(ids);
      backend.followups.settingsChanged({ ...(await readSettings(backend.store)), followups: { enabled: false, enabledAt: null, nudgeAfterDays: 3 } });
      return r;
    });
    await backend.followups.look();
    expect(away).toHaveBeenCalled();
    expect(claim).not.toHaveBeenCalled();
    expect(notices).toEqual([]);
    await client.call("settings.update", { hideAi: true });
    await client.call("settings.update", { hideAi: false });
    await backend.followups.look();
    expect(notices).toHaveLength(1);
  });

  it("a quit between coming due and saying so says it on the way back", async () => {
    const { backend, model, send, drained, clock, notices } = await setup();
    model.answer = () => reply(says);
    await send();
    backend.followups.wake();
    await drained();
    clock.now += 4 * DAY;
    await backend.store.followups.makeDue(clock.now);
    expect(notices).toEqual([]);
    await backend.followups.look();
    expect(notices).toHaveLength(1);
    await backend.followups.look();
    expect(notices).toHaveLength(1);
  });

  it("plan 211 (Codex code review): a promise of an account with AI or What matters off isn't said; back on, it is", async () => {
    const { backend, client, model, send, drained, clock, notices, account } = await setup();
    model.answer = () => reply(says);
    await send();
    backend.followups.wake();
    await drained();
    await client.call("accounts.update", { id: account.id, feed: false });
    clock.now += 4 * DAY;
    await backend.followups.look();
    expect(notices).toEqual([]);
    await client.call("accounts.update", { id: account.id, feed: true });
    await backend.followups.look();
    expect(notices).toHaveLength(1);
  });

  it("plan 356: an account out of the all-accounts Inbox is out of Follow-ups of every account (named, it's there); its due promises are said a notice each", async () => {
    const { backend, client, model, send, drained, clock, notices, account } = await setup();
    model.answer = () => reply(says);
    await send({ subject: "Contract" });
    await send({ subject: "Invoice" });
    backend.followups.wake();
    await drained();
    const { account: other } = await backend.store.accounts.create({ kind: "imap", email: "other@terno.test", displayName: "Other", color: "brown", now: 0 });
    await client.call("accounts.update", { id: account.id, unified: false });
    clock.now += 4 * DAY;
    await backend.followups.look();
    // the snapshot keeps them (the reader's line, its own conversations): the lists leave them out
    const threads = [...new Set((await client.call("followups.list", {})).rows.map((r) => r.threadId))].sort((a, b) => a - b);
    expect(threads).toHaveLength(2);
    const listed = async (p: { accountId?: number; accounts?: number[] }) => (await client.call("followups.threads", { onTop: false, ...p })).items.map((t) => t.id).sort((a, b) => a - b);
    expect(await listed({})).toEqual([]);
    expect(await listed({ accountId: account.id })).toEqual(threads);
    expect(await listed({ accounts: [account.id, other.id] })).toEqual(threads);
    // one notice for both would open Follow-ups of every account, without them: each opens its conversation
    expect((notices as { threadId: number }[]).map((n) => n.threadId).sort((a, b) => a - b)).toEqual(threads);

    await client.call("accounts.update", { id: account.id, unified: true });
    expect(await listed({})).toEqual(threads);
  });

  it("no timer while there's nothing", async () => {
    const { backend } = await setup();
    await backend.followups.look();
    expect(backend.followups.nextAt).toBeNull();
  });

  it("plan 277: archiving a conversation keeps its follow-up: off the Inbox's top, still in the list and active; Undo puts the top back", async () => {
    const { backend, client, model, send, drained, clock } = await setup();
    model.answer = () => reply(says);
    const { m } = await send({ inInbox: true });
    backend.followups.wake();
    await drained();
    clock.now += 10 * DAY;
    await backend.followups.look();
    const threadId = (await backend.store.debug.snapshot()).messages.find((x) => x.providerMsgId === m.providerMsgId)!.threadId;
    const [before] = await backend.store.followups.active();
    expect((await client.call("followups.threads", { onTop: true })).items.map((t) => t.id)).toEqual([threadId]);
    // plan 326: a space without its account doesn't hold it
    const accountId = (await backend.store.threads.summaries([threadId]))[0]!.accountId;
    expect((await client.call("followups.threads", { onTop: true, accounts: [accountId] })).items.map((t) => t.id)).toEqual([threadId]);
    expect((await client.call("followups.threads", { onTop: true, accounts: [accountId + 1, accountId + 2] })).items).toEqual([]);
    const { undoId } = await client.call("threads.act", { threadIds: [threadId], action: "archive" });
    expect((await client.call("followups.threads", { onTop: true })).items).toEqual([]);
    expect((await client.call("followups.threads", { onTop: false })).items.map((t) => t.id)).toEqual([threadId]);
    expect((await client.call("followups.list", {})).rows.map((r) => [r.id, r.state])).toEqual([[before!.id, before!.state]]);
    await client.call("threads.undo", { undoId: undoId! });
    expect((await client.call("followups.threads", { onTop: true })).items.map((t) => t.id)).toEqual([threadId]);
    expect(await backend.store.followups.get(before!.id)).toMatchObject({ state: before!.state, inboxState: "onTop", closedReason: null, closedAt: null });
  });

  it("plan 277: send, archive, and if they don't reply it comes back: due, on the Inbox's top, and said", async () => {
    const { backend, client, model, send, drained, clock, notices } = await setup();
    model.answer = () => reply(says);
    const { m } = await send({ inInbox: true });
    backend.followups.wake();
    await drained();
    const threadId = (await backend.store.debug.snapshot()).messages.find((x) => x.providerMsgId === m.providerMsgId)!.threadId;
    await client.call("threads.act", { threadIds: [threadId], action: "archive" });
    expect((await client.call("followups.list", {})).rows.map((r) => r.threadId)).toEqual([threadId]);
    clock.now += 4 * DAY;
    await backend.followups.look();
    expect((await client.call("followups.list", {})).rows.map((r) => [r.threadId, r.state])).toEqual([[threadId, "due"]]);
    expect((await client.call("followups.threads", { onTop: true })).items.map((t) => t.id)).toEqual([threadId]);
    expect(notices).toHaveLength(1);
  });

  it("plan 218 (Codex code review): a look still running when the conversation is deleted neither says it nor has the last word", async () => {
    const { backend, client, model, send, drained, clock, notices } = await setup();
    model.answer = () => reply(says);
    const { m } = await send();
    backend.followups.wake();
    await drained();
    const threadId = (await backend.store.debug.snapshot()).messages.find((x) => x.providerMsgId === m.providerMsgId)!.threadId;
    clock.now += 4 * DAY;
    // the look stops at its first read of what's in Trash or Spam, after it has read the rows and made them due
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const inTrashOrSpam = backend.store.followups.inTrashOrSpam.bind(backend.store.followups);
    const spy = vi.spyOn(backend.store.followups, "inTrashOrSpam").mockImplementationOnce(async (ids) => (await held, inTrashOrSpam(ids)));
    const older = backend.followups.look();
    await expect.poll(() => spy.mock.calls.length).toBe(1);
    // deleted, committed in the store, before the older look goes on (Codex code review of plan 277; the action's own
    // look waits behind it)
    const deleted = client.call("threads.act", { threadIds: [threadId], action: "trash" });
    await expect.poll(async () => (await backend.store.threads.get(threadId))!.thread.inTrash).toBe(true);
    release();
    await Promise.all([older, deleted]);
    spy.mockRestore();
    expect(notices).toEqual([]);
    expect((await client.call("followups.list", {})).rows).toEqual([]);
  });

  it("plans 218, 277: a conversation with their mail archived anywhere still shows, due and said; deleted, it shows nowhere and Undo brings it back", async () => {
    const { backend, client, model, send, drained, clock, notices, account } = await setup();
    model.answer = () => reply(says);
    const { m } = await send({ rfcMessageId: "s@x" });
    backend.followups.wake();
    await drained();
    const threadId = (await backend.store.debug.snapshot()).messages.find((x) => x.providerMsgId === m.providerMsgId)!.threadId;
    // their answer, read and archived elsewhere (Gmail on the phone): it arrives out of the Inbox
    await backend.ingestSliced([msg({ accountId: account.id, from: tom, to: [me], providerMsgId: "theirs", rfcMessageId: "t@x", inReplyTo: "s@x", references: ["s@x"], inInbox: false, date: clock.now - 30_000, bodyText: "Thanks!" })], true);
    expect((await backend.store.debug.snapshot()).messages.find((x) => x.providerMsgId === "theirs")!.threadId).toBe(threadId);
    clock.now += 4 * DAY;
    await backend.followups.look();
    expect((await client.call("followups.list", {})).rows.map((r) => [r.threadId, r.state])).toEqual([[threadId, "due"]]);
    expect((await client.call("followups.threads", { onTop: false })).items.map((t) => t.id)).toEqual([threadId]);
    expect((await backend.followups.awayAmong([threadId])).has(threadId)).toBe(false);
    // due, it's back on the Inbox's top though archived elsewhere (Codex code review of plan 277)
    expect((await client.call("followups.threads", { onTop: true })).items.map((t) => t.id)).toEqual([threadId]);
    expect(notices).toHaveLength(1);
    // deleted: gone, and Undo brings it back
    const { undoId } = await client.call("threads.act", { threadIds: [threadId], action: "trash" });
    await backend.followups.look();
    expect((await client.call("followups.list", {})).rows).toEqual([]);
    expect((await backend.followups.awayAmong([threadId])).has(threadId)).toBe(true);
    await client.call("threads.undo", { undoId: undoId! });
    await backend.followups.look();
    expect((await client.call("followups.list", {})).rows.map((r) => r.threadId)).toEqual([threadId]);
  });
});

it("filing into a hidden category ends the top, and its Undo puts it back", async () => {
  const { backend, client, model, send, drained, clock } = await setup();
  model.answer = () => reply(says);
  const { m } = await send({ inInbox: true });
  backend.followups.wake();
  await drained();
  clock.now += 10 * DAY;
  await backend.followups.look();
  const threadId = (await backend.store.debug.snapshot()).messages.find((x) => x.providerMsgId === m.providerMsgId)!.threadId;
  const category = await client.call("categories.create", { name: "Hidden", color: "brown", showInInbox: false } as never);
  const moved = await client.call("categories.moveThreads", { to: (category as { id: number }).id, threadIds: [threadId], source: "picker" } as never);
  expect((await client.call("followups.threads", { onTop: true })).items).toEqual([]);
  await client.call("categorize.undo", { batchId: (moved as { batchId: number }).batchId });
  expect((await client.call("followups.threads", { onTop: true })).items.map((t) => t.id)).toEqual([threadId]);
});

describe("what you do", () => {
  it("Done, Dismiss and Later, each with exact Undo; a change since refuses", async () => {
    const { backend, client, model, send, drained, clock } = await setup();
    model.answer = () => reply(says);
    await send();
    backend.followups.wake();
    await drained();
    clock.now += 10 * DAY;
    await backend.followups.look();
    const [row] = await backend.store.followups.active();
    const done = await client.call("followups.act", { id: row!.id, revision: row!.revision, action: "done" });
    expect(await backend.store.followups.active()).toEqual([]);
    await client.call("followups.undo", { undoId: done.undoId! });
    const [back] = await backend.store.followups.active();
    expect(back).toMatchObject({ state: "due", inboxState: "onTop", dueAt: row!.dueAt });
    await expect(client.call("followups.act", { id: row!.id, revision: row!.revision, action: "done" })).rejects.toMatchObject({ code: "STALE" });
    const later = await client.call("followups.act", { id: back!.id, revision: back!.revision, action: "later", dueAt: clock.now + DAY });
    // plan 204 (the fifth panel round): a promise's Later is its own, its moment kept
    expect(later.row).toMatchObject({ state: "open", inboxState: "none", dueAt: row!.dueAt, deferredUntil: clock.now + DAY });
    expect(backend.followups.nextAt).toBe(clock.now + DAY);
  });
});

describe("the check of what you sent (plan 211: the backend's, per account)", () => {
  it("its 30 days, once; what it finds stays off the top and silent", async () => {
    const { backend, model, send, drained, clock, notices, check } = await setup();
    model.answer = () => reply(says);
    await send({ date: NOW - 10 * DAY, providerMsgId: "old-1", bodyText: "I'll send the contract." }, false);
    await send({ date: NOW - 40 * DAY, providerMsgId: "old-2" }, false);
    await send({ date: NOW - 3 * DAY, providerMsgId: "old-3", listId: "a.b" }, false);
    expect(model.requests).toEqual([]);
    expect(await check()).toBe(1);
    await drained();
    expect(model.requests).toHaveLength(1);
    expect(await check()).toBe(0);
    clock.now += 10 * DAY;
    await backend.followups.look();
    const [row] = await backend.store.followups.active();
    expect(row).toMatchObject({ fromScan: true, state: "due", inboxState: "none" });
    expect(notices).toEqual([]);
  });
});

describe("the limiter's registry (revision 8)", () => {
  it("the month's ceiling sees every background task, a new one too", async () => {
    const { backend, model, send, drained } = await setup();
    model.answer = () => ({ ...reply(), usage: { inputTokens: 1000, outputTokens: 100 } });
    await send();
    backend.followups.wake();
    await drained();
    const report = await backend.aiService.limiter.report();
    expect(report.month.requests).toBe(1);
    expect(report.monthBackgroundUsd).toBe(report.month.usd);
  });
});

it("Clear AI data empties it, and none of it is on MCP or in an export", async () => {
  const { backend, client, model, send, drained } = await setup();
  model.answer = () => reply(says);
  await send();
  backend.followups.wake();
  await drained();
  expect(JSON.stringify(await client.call("app.export", {}))).not.toContain("send the contract");
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "m", origin: "mcp" });
  await expect(new RpcClient(c).call("followups.list", {})).rejects.toBeTruthy();
  await client.call("ai.summaries.clear", {});
  expect(await backend.store.followups.active()).toEqual([]);
});

describe("plan 211: an account's AI and What matters switches", () => {
  it.each([["AI off", { ai: false }], ["out of What matters", { feed: false }]] as const)("%s: what's in flight stops, and what's marked isn't read", async (_name, off) => {
    const { backend, client, model, send, account } = await setup();
    let release!: (c: Completion) => void;
    model.answer = () => new Promise((r) => (release = r));
    await send();
    backend.followups.wake();
    await expect.poll(() => model.requests.length).toBe(1);
    await send({ subject: "Another" });
    await client.call("accounts.update", { id: account.id, ...off });
    // stopped at the provider, before any answer (Codex code review: the answer's own check would drop it anyway)
    await expect.poll(() => model.requests[0]!.signal?.aborted).toBe(true);
    release(reply(says));
    await expect.poll(() => backend.store.followups.marks.count()).toBe(0);
    expect(model.requests).toHaveLength(1);
    expect(await backend.store.followups.active()).toEqual([]);
  });
});

describe("plan 568: followups.look() trims idle scans and write transactions", () => {
  async function seedFollowup(
    backend: Backend,
    accountId: number,
    index: number,
    row: { kind: "promise" | "awaiting" | "theirs"; dueAt: number; firm?: boolean; dated?: boolean; deferredUntil?: number | null },
    now: number,
  ) {
    const m = msg({
      accountId,
      from: me,
      to: [tom],
      isSent: true,
      inInbox: false,
      gmailLabels: ["SENT"],
      date: now - 60_000 - index * 1000,
      subject: `P568 ${index}`,
      bodyText: "Follow-up message",
      providerMsgId: `p568-${index}`,
      rfcMessageId: `p568-${index}@test`,
    });
    const { inserted } = await backend.store.sync.ingest([m], { applyFilters: false, now, classifier: null, liveSent: { wanted: true } });
    const src = (await backend.store.followups.source(inserted[0]!))!;
    await backend.store.followups.finish({
      messageId: src.id,
      threadId: src.threadId,
      fromScan: false,
      rows: [{
        kind: row.kind,
        item: row.kind === "theirs" ? THEIRS_ITEM : row.kind === "awaiting" ? AWAITING_ITEM : 0,
        text: row.kind === "awaiting" ? "" : `item ${index}`,
        quote: row.kind === "awaiting" ? null : "Follow-up message",
        personName: tom.name,
        personEmail: tom.email,
        dueAt: row.dueAt,
        dated: row.dated ?? true,
        ...(row.kind === "theirs" ? { dueDay: "2026-11-10", firm: row.firm ?? true } : {}),
      }],
      kept: [],
      now,
      model: "m",
      provider: "p",
      promptVersion: 1,
      clearGeneration: backend.store.followups.clearGeneration(),
    });
    if (row.deferredUntil != null) {
      const [added] = await backend.store.followups.ofThread(src.threadId);
      await backend.store.followups.update(added!.id, added!.revision, { deferredUntil: row.deferredUntil });
    }
    return src.threadId;
  }

  it("steady-state look() and 10 touched() looks with 10 open non-due owed promises run 1 active(), 0 makeDue, 0 nextDue, 0 BEGIN IMMEDIATE", async () => {
    const { backend, account, clock } = await setup();
    await backend.followups.start();
    for (let i = 0; i < 10; i++) {
      await seedFollowup(backend, account.id, i, { kind: "theirs", dueAt: clock.now + (2 + i) * DAY, firm: true }, clock.now);
    }
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      // Warm up steady state and deterministically drain any trailing debounced counts refresh (200 ms)
      const warm = await backend.followups.look();
      expect(warm.rows).toHaveLength(10);
      expect(backend.followups.nextAt).toBe(clock.now + 2 * DAY);
      await vi.advanceTimersByTimeAsync(500);

      const db = sqlDb(backend.store);
      const activeSpy = vi.spyOn(backend.store.followups, "active");
      const makeDueSpy = vi.spyOn(backend.store.followups, "makeDue");
      const nextDueSpy = vi.spyOn(backend.store.followups, "nextDue");
      const txSpy = vi.spyOn(db, "tx");

      // 1 steady-state look()
      const lookPromise = backend.followups.look();
      await vi.advanceTimersByTimeAsync(10);
      const snap = await lookPromise;
      expect(snap.rows).toHaveLength(10);
      expect(backend.followups.nextAt).toBe(clock.now + 2 * DAY);
      expect(activeSpy).toHaveBeenCalledTimes(1);
      expect(makeDueSpy).toHaveBeenCalledTimes(0);
      expect(nextDueSpy).toHaveBeenCalledTimes(0);
      expect(txSpy).toHaveBeenCalledTimes(0);

      // 10 consecutive touched() looks
      activeSpy.mockClear(); makeDueSpy.mockClear(); nextDueSpy.mockClear(); txSpy.mockClear();
      const origLook = backend.followups.look.bind(backend.followups);
      let pendingLook: Promise<unknown> = Promise.resolve();
      const lookSpy = vi.spyOn(backend.followups, "look").mockImplementation(() => (pendingLook = origLook()));
      for (let i = 0; i < 10; i++) {
        backend.followups.touched();
        await vi.advanceTimersByTimeAsync(1000);
        await vi.advanceTimersByTimeAsync(10);
        await pendingLook;
      }
      expect(lookSpy).toHaveBeenCalledTimes(10);
      expect(activeSpy).toHaveBeenCalledTimes(10);
      expect(makeDueSpy).toHaveBeenCalledTimes(0);
      expect(nextDueSpy).toHaveBeenCalledTimes(0);
      expect(txSpy).toHaveBeenCalledTimes(0);
      expect(backend.followups.nextAt).toBe(clock.now + 2 * DAY);
      lookSpy.mockRestore();
      activeSpy.mockRestore(); makeDueSpy.mockRestore(); nextDueSpy.mockRestore(); txSpy.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  });

  it("fast-path arm() matches nextDue() for snoozed promises and tentative theirs rows (which retire, never come due)", async () => {
    const { backend, account, clock } = await setup();
    await backend.followups.start();
    // Tentative theirs past dueAt (never comes due, retires at dueAt + OWED_RETIRE_MS)
    const tentativeDue = clock.now - DAY;
    await seedFollowup(backend, account.id, 0, { kind: "theirs", dueAt: tentativeDue, firm: false }, clock.now);
    // Snoozed promise: dueAt in the past, deferredUntil beyond tentative retirement
    const snoozeUntil = tentativeDue + OWED_RETIRE_MS + 5 * DAY;
    await seedFollowup(backend, account.id, 1, { kind: "promise", dueAt: clock.now - 1000, deferredUntil: snoozeUntil }, clock.now);

    const activeSpy = vi.spyOn(backend.store.followups, "active");
    const makeDueSpy = vi.spyOn(backend.store.followups, "makeDue");
    const nextDueSpy = vi.spyOn(backend.store.followups, "nextDue");

    const snap = await backend.followups.look();
    expect(snap.rows).toHaveLength(2);
    expect(snap.rows.every((r) => r.state === "open")).toBe(true);
    expect(activeSpy).toHaveBeenCalledTimes(1);
    expect(makeDueSpy).toHaveBeenCalledTimes(0);
    expect(nextDueSpy).toHaveBeenCalledTimes(0);
    expect(backend.followups.nextAt).toBe(tentativeDue + OWED_RETIRE_MS);

    // Advance past tentative retirement while snoozed promise is still not due:
    // retireOwed awaits, lookNow() calls makeDue + re-reads openRows and sees a concurrent write mid-flight
    makeDueSpy.mockClear(); nextDueSpy.mockClear();
    const origUpdate = backend.store.followups.update.bind(backend.store.followups);
    let injected = false;
    const updateSpy = vi.spyOn(backend.store.followups, "update").mockImplementation(async (...args) => {
      const res = await origUpdate(...args);
      if (!injected) {
        injected = true;
        await seedFollowup(backend, account.id, 2, { kind: "promise", dueAt: clock.now + 2 * DAY }, clock.now);
      }
      return res;
    });
    clock.now = tentativeDue + OWED_RETIRE_MS + 1;
    const after = await backend.followups.look();
    expect(after.rows).toHaveLength(2);
    expect(after.rows.every((r) => r.kind === "promise")).toBe(true);
    expect(makeDueSpy).toHaveBeenCalledTimes(1);
    expect(nextDueSpy).toHaveBeenCalledTimes(0);
    expect(backend.followups.nextAt).toBe(clock.now + 2 * DAY);
    updateSpy.mockRestore();
    activeSpy.mockRestore(); makeDueSpy.mockRestore(); nextDueSpy.mockRestore();
  });

  it("when waits exist (closeAnswered awaits), lookNow() re-reads openRows() and sees a concurrent followup written mid-flight", async () => {
    const { backend, account, clock } = await setup();
    await backend.followups.start();
    await seedFollowup(backend, account.id, 0, { kind: "awaiting", dueAt: clock.now + 5 * DAY, dated: false }, clock.now);

    const origClose = backend.store.followups.closeAnswered.bind(backend.store.followups);
    let injected = false;
    const closeSpy = vi.spyOn(backend.store.followups, "closeAnswered").mockImplementation(async (ids, now) => {
      const res = await origClose(ids, now);
      if (!injected) {
        injected = true;
        // Concurrent writer adds a new promise while closeAnswered is awaiting
        await seedFollowup(backend, account.id, 1, { kind: "promise", dueAt: clock.now + 2 * DAY }, clock.now);
      }
      return res;
    });
    const activeSpy = vi.spyOn(backend.store.followups, "active");

    const snap = await backend.followups.look();
    expect(snap.rows).toHaveLength(2);
    expect(snap.rows.some((r) => r.kind === "promise")).toBe(true);
    expect(activeSpy).toHaveBeenCalledTimes(2);
    expect(backend.followups.nextAt).toBe(clock.now + 2 * DAY);
    closeSpy.mockRestore();
    activeSpy.mockRestore();
  });

  it("when a row is due, or at FOLLOWUPS_ACTIVE_MAX, makeDue() and nextDue() run and arm the timer accurately", async () => {
    const { backend, account, clock } = await setup();
    await backend.followups.start();
    // 1) A row IS due: makeDue runs, transitions it, re-reads openRows, arms timer for next open row
    await seedFollowup(backend, account.id, 0, { kind: "promise", dueAt: clock.now - 1000 }, clock.now);
    await seedFollowup(backend, account.id, 1, { kind: "promise", dueAt: clock.now + 4 * DAY }, clock.now);

    const makeDueSpy = vi.spyOn(backend.store.followups, "makeDue");
    const nextDueSpy = vi.spyOn(backend.store.followups, "nextDue");
    const dueSnap = await backend.followups.look();
    expect(makeDueSpy).toHaveBeenCalledTimes(1);
    expect(dueSnap.rows.filter((r) => r.state === "due")).toHaveLength(1);
    expect(backend.followups.nextAt).toBe(clock.now + 4 * DAY);
    expect(nextDueSpy).toHaveBeenCalledTimes(0);

    // 2) At FOLLOWUPS_ACTIVE_MAX rows, lookNow() cannot skip makeDue() or nextDue(), and arm() uses nextDue()'s earlier wake
    await seedFollowup(backend, account.id, 2, { kind: "promise", dueAt: clock.now + 2 * DAY }, clock.now);
    makeDueSpy.mockClear(); nextDueSpy.mockClear();
    const origActive = backend.store.followups.active.bind(backend.store.followups);
    const activeSpy = vi.spyOn(backend.store.followups, "active").mockImplementation(async () => {
      const real = await origActive();
      const base = real.find((r) => r.state === "open")!;
      // Mocked active list starts at +4 days while the store's earliest open row is +2 days
      return Array.from({ length: FOLLOWUPS_ACTIVE_MAX }, (_, i) => ({ ...base, id: base.id + i, dueAt: clock.now + (4 + i) * DAY }));
    });
    await backend.followups.look();
    expect(makeDueSpy).toHaveBeenCalledTimes(1);
    expect(nextDueSpy).toHaveBeenCalledTimes(1);
    expect(backend.followups.nextAt).toBe(clock.now + 2 * DAY);
    activeSpy.mockRestore();
    makeDueSpy.mockRestore();
    nextDueSpy.mockRestore();
  });

  it("Codex review #1: a concurrent Later while look() resolves openRows() neither notifies nor consumes notifiedAt", async () => {
    const { backend, account, clock, notices } = await setup();
    await backend.followups.start();
    const threadId = await seedFollowup(backend, account.id, 0, { kind: "promise", dueAt: clock.now - 1000 }, clock.now);
    // Make the promise due without announcing it (as on restart between makeDue and announce)
    await backend.store.followups.makeDue(clock.now);
    const [dueRow] = await backend.store.followups.ofThread(threadId);
    expect(dueRow).toMatchObject({ state: "due", inboxState: "onTop", notifiedAt: null });

    // Interleave Later right after store.followups.active() materializes the due snapshot, before lookNow() continues
    const origActive = backend.store.followups.active.bind(backend.store.followups);
    let snoozed: Promise<unknown> | null = null;
    const activeSpy = vi.spyOn(backend.store.followups, "active").mockImplementationOnce(async () => {
      const rows = await origActive();
      snoozed = backend.followups.act(dueRow!.id, dueRow!.revision, "later", clock.now + 2 * DAY);
      return rows;
    });

    await backend.followups.look();
    await snoozed;
    activeSpy.mockRestore();
    expect(notices).toEqual([]);
    const after = await backend.store.followups.get(dueRow!.id);
    expect(after).toMatchObject({ state: "open", inboxState: "none", deferredUntil: clock.now + 2 * DAY, notifiedAt: null });
    expect(backend.followups.nextAt).toBe(clock.now + 2 * DAY);
  });

  it("Codex review #2: a synced Later on a linked dated item while look() awaits shown() queues a look and arms nextAt", async () => {
    const { backend, account, clock } = await setup();
    await backend.followups.start();
    const threadId = await seedFollowup(backend, account.id, 0, { kind: "promise", dueAt: clock.now - 1000 }, clock.now);
    await backend.store.followups.makeDue(clock.now);
    const [duePromise] = await backend.store.followups.ofThread(threadId);
    // Mark as already notified so lookNow() has no pending open wakes in its snapshot
    await backend.store.followups.claimNotice([duePromise!.id], clock.now);

    // Seed a dated item linked to the promise via sameAs
    const incoming = msg({ accountId: account.id, from: tom, to: [me], inInbox: true, date: clock.now - 50_000, subject: "Contract", bodyText: "Please send it.", providerMsgId: "p568-d0", rfcMessageId: "p568-d0@test" });
    const { inserted } = await backend.store.sync.ingest([incoming], { applyFilters: false, now: clock.now, classifier: null });
    const dThread = (await backend.store.debug.snapshot()).messages.find((x) => x.id === inserted[0])!.threadId;
    await backend.store.dated.marks.queueScan([inserted[0]!], clock.now);
    await backend.store.dated.finish({
      messageId: inserted[0]!,
      threadId: dThread,
      fromScan: false,
      rows: [{ item: 0, kind: "ask", text: "send the contract", quote: "Please send it.", dueDay: "2026-11-05", dueAt: clock.now + 3 * DAY, actAt: clock.now, timed: false, dated: true }],
      settled: [],
      now: clock.now,
      model: "m",
      provider: "p",
      promptVersion: 1,
      clearGeneration: backend.store.dated.clearGeneration(),
    });
    const [datedRow] = await backend.store.dated.active();
    await backend.store.today.link({ same: [{ item: { source: "promise", id: duePromise!.id }, sameAs: refKey({ source: "dated", id: datedRow!.id }) }], details: [] });

    // During shown()'s inTrashOrSpam await, a synced Later arrives on the dated item, reopening the linked promise
    const wakeAt = clock.now + 3_600_000;
    const origAway = backend.store.followups.inTrashOrSpam.bind(backend.store.followups);
    let synced: Promise<boolean> | null = null;
    const awaySpy = vi.spyOn(backend.store.followups, "inTrashOrSpam").mockImplementationOnce(async (ids) => {
      const res = await origAway(ids);
      synced = backend.today.applySyncedAct(async () => ({
        item: { source: "dated", id: datedRow!.id, threadId: datedRow!.threadId, messageId: datedRow!.messageId, item: datedRow!.item, kind: datedRow!.kind, text: datedRow!.text, day: datedRow!.dueDay },
        value: { src: "dated", kind: "ask", day: "2026-11-05", at: clock.now, state: "open", until: wakeAt, sched: null },
      }));
      await synced;
      return res;
    });

    await backend.followups.look();
    await synced;
    awaySpy.mockRestore();
    // Wait for the follow-up look queued by applySyncedAct to finish arming the timer
    await expect.poll(() => backend.followups.nextAt).toBe(wakeAt);
  });

  it("Codex review #3: stopping while announce() awaits summaries() neither notifies nor claims notifiedAt", async () => {
    const { backend, account, clock, notices } = await setup();
    await backend.followups.start();
    const threadId = await seedFollowup(backend, account.id, 0, { kind: "promise", dueAt: clock.now - 1000 }, clock.now);
    await backend.store.followups.makeDue(clock.now);
    const [dueRow] = await backend.store.followups.ofThread(threadId);

    const origSummaries = backend.store.threads.summaries.bind(backend.store.threads);
    const sumSpy = vi.spyOn(backend.store.threads, "summaries").mockImplementationOnce(async (ids) => {
      const res = await origSummaries(ids);
      backend.followups.stop();
      return res;
    });

    await backend.followups.look();
    sumSpy.mockRestore();
    expect(notices).toEqual([]);
    expect((await backend.store.followups.get(dueRow!.id))!.notifiedAt).toBeNull();
  });

  it("Codex round 2 #1: a thread merge while active() resolves does not claim without delivering; the next look notifies on the merged thread", async () => {
    const { backend, account, clock, notices } = await setup();
    await backend.followups.start();
    // Seed threadA first (lower id, survives merge) and threadB second (higher id, deleted when merged into threadA)
    const threadA = await seedFollowup(backend, account.id, 0, { kind: "promise", dueAt: clock.now + 5 * DAY }, clock.now);
    const threadB = await seedFollowup(backend, account.id, 1, { kind: "promise", dueAt: clock.now - 1000 }, clock.now);
    await backend.store.followups.makeDue(clock.now);
    const [dueRow] = await backend.store.followups.ofThread(threadB);
    expect(threadB).toBeGreaterThan(threadA);

    // While active() resolves, ingest a bridge message that merges threadB into threadA so threadB is deleted
    const origActive = backend.store.followups.active.bind(backend.store.followups);
    const activeSpy = vi.spyOn(backend.store.followups, "active").mockImplementationOnce(async () => {
      const rows = await origActive();
      await backend.store.sync.ingest([msg({ accountId: account.id, from: me, to: [tom], isSent: true, inInbox: false, subject: "Re", providerMsgId: "p568-bridge", rfcMessageId: "p568-bridge@test", references: ["p568-0@test", "p568-1@test"], inReplyTo: "p568-0@test", date: clock.now - 10_000 })], { applyFilters: false, now: clock.now, classifier: null });
      return rows;
    });

    await backend.followups.look();
    activeSpy.mockRestore();
    // Stale threadB was deleted on merge (no summary), so it must NOT have been claimed or lost
    expect((await backend.store.threads.summaries([threadB]))).toEqual([]);
    expect(notices).toEqual([]);
    expect((await backend.store.followups.get(dueRow!.id))!.notifiedAt).toBeNull();

    // Next look sees the surviving row on the merged threadA and delivers the notification
    await backend.followups.look();
    expect(notices).toHaveLength(1);
    expect((await backend.store.followups.get(dueRow!.id))!.notifiedAt).not.toBeNull();
  });

  it("Codex round 2 #3: stopping while announce() awaits accounts.list() neither notifies nor claims notifiedAt", async () => {
    const { backend, account, clock, notices } = await setup();
    await backend.followups.start();
    const threadId = await seedFollowup(backend, account.id, 0, { kind: "promise", dueAt: clock.now - 1000 }, clock.now);
    await backend.store.followups.makeDue(clock.now);
    const [dueRow] = await backend.store.followups.ofThread(threadId);

    const origAccounts = backend.store.accounts.list.bind(backend.store.accounts);
    const acctSpy = vi.spyOn(backend.store.accounts, "list").mockImplementationOnce(async () => {
      const res = await origAccounts();
      backend.followups.stop();
      return res;
    });

    await backend.followups.look();
    acctSpy.mockRestore();
    expect(notices).toEqual([]);
    expect((await backend.store.followups.get(dueRow!.id))!.notifiedAt).toBeNull();
  });
});
