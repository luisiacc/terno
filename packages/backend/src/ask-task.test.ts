/**
 * Plan 446 through the real backend (RPC, settings, SQLite, the contact index), with a scripted model: nothing leaves
 * this process. What a task decides, and what code decides for it: who, from which account, and when it asks instead.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAi, promptText, type AiOptions, type Completion, type CompletionRequest, type ProviderConfig } from "@terno/ai";
import { parseWhen, type AiAskResult, type TaskPlanWire } from "@terno/core";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { demoRegistry } from "@terno/mail";
import { msg } from "@terno/store/conformance";
import type { IncomingMessage } from "@terno/store";
import { afterEach, describe, expect, it } from "vitest";
import { Backend, plaintextCipher } from "./backend";

const NOW = new Date(2026, 11, 13, 12).getTime();
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

const SAM = "write a draft for an email for sam estrein saying we will give him an update this week";
const task = (over: Partial<TaskPlanWire> = {}): TaskPlanWire => ({ exit: "task", mode: "new", people: [{ words: "sam estrein", role: "to" }], indirect: null, from: null, source: null, summarize: false, say: "we will give him an update this week", when: null, sendLater: false, ...over });

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "terno-task-"));
  const model = { requests: [] as CompletionRequest[], plan: (): unknown => ({ kind: "question", reach: "best", queries: [{ terms: ["update"], anyOf: [], from: null, to: null, subject: null, after: null, before: null, hasAttachment: null }] }), task: (_req: CompletionRequest): TaskPlanWire => task(), turn: (req: CompletionRequest): unknown => searchThenPick(req) };
  const factory = (config: ProviderConfig, options: AiOptions) =>
    createAi(config, {
      ...options,
      transport: {
        complete: async (req): Promise<Completion> => {
          model.requests.push(req);
          if (req.schema?.name === "ask_plan") return { text: JSON.stringify(model.plan()), stop: "end" };
          if (req.schema?.name === "ask_task") return { text: JSON.stringify(model.task(req)), stop: "end" };
          if (req.schema?.name === "ask_task_turn") return { text: JSON.stringify(model.turn(req)), stop: "end" };
          return { text: "Nothing.\n<status>not_found</status>", stop: "end" };
        },
      },
    });
  const backend = new Backend({ dbPath: join(dir, "a.db"), version: "t", cipher: plaintextCipher, providers: demoRegistry, autoSync: false, demoAi: true, aiFactory: factory, now: () => NOW });
  await backend.store.ready;
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "renderer", origin: "renderer" });
  const client = new RpcClient(c);
  const work = (await backend.store.accounts.create({ kind: "gmail", email: "luis@acme.example", displayName: "Work", color: "brown", now: 0 })).account;
  const home = (await backend.store.accounts.create({ kind: "gmail", email: "luis@home.example", displayName: "Home", color: "brown", now: 0 })).account;
  await client.call("settings.update", { ai: { provider: "fake", model: "demo" } });
  cleanups.push(async () => {
    await backend.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  let seq = 0;
  const put = async (over: Partial<IncomingMessage> & { accountId: number }) => {
    const { inserted } = await backend.ingestSliced([msg({ date: NOW - 86_400_000, providerMsgId: `t-${seq++}`, ...over })], true);
    return inserted[0]!;
  };
  /** a message we sent from that account, To that person */
  const sent = (accountId: number, to: { name: string; email: string }, over: Partial<IncomingMessage> = {}) => put({ accountId, from: { name: "Luis", email: accountId === work.id ? work.email : home.email }, to: [to], isSent: true, inInbox: false, ...over });
  const ask = (question: string, o: { tasks?: boolean; accounts?: number[] } = {}) => client.call("ai.ask", { requestId: crypto.randomUUID(), question, timezone: "Europe/Madrid", tasks: o.tasks ?? true, ...(o.accounts ? { accounts: o.accounts } : {}) });
  const choose = (token: string, selection: { optionId: string } | { email: string }) => client.call("ai.askChoose", { requestId: crypto.randomUUID(), token, selection });
  const warm = () => backend.warmAutocomplete();
  /** plan 448: another client of the same engine, as the phone's connects (its own id) */
  const other = (clientId: string) => {
    const [oc, os] = createMemoryTransportPair();
    backend.connect(os, { clientId, origin: "renderer" });
    return new RpcClient(oc);
  };
  return { backend, client, model, work, home, put, sent, ask, choose, warm, other };
}

const as = <S extends AiAskResult["status"]>(r: AiAskResult, status: S): Extract<AiAskResult, { status: S }> => {
  if (r.status !== status) throw new Error(`expected ${status}, got ${r.status}: ${JSON.stringify(r)}`);
  return r as Extract<AiAskResult, { status: S }>;
};
const SAM_WORK = { name: "Sam Estrein", email: "sam@northbridge.example" };

const noQuery = { anyOf: [], from: null, to: null, subject: null, after: null, before: null, hasAttachment: null };
/** The loop as a careful model runs it: search for the contract, then answer with the first thread it was shown. */
function searchThenPick(req: CompletionRequest, source = "t1"): unknown {
  const seen = promptText(req.messages[0]!.content);
  if (!/\bt1: "/.test(seen)) return { findPeople: [], searchThreads: [{ terms: ["contract"], ...noQuery }], readThread: [], answer: null };
  return { findPeople: [], searchThreads: [], readThread: [], answer: { result: "ready", source: [source], to: [], sourceSender: [] } };
}
const ANA = { name: "Ana Ruiz", email: "ana@ruiz.example" };

describe("plan 446: a new email from a sentence", () => {
  it("the owner's sentence: one planning call, no mail read, a filled draft from the one account that wrote to him", async () => {
    const t = await setup();
    await t.sent(t.home.id, SAM_WORK);
    await t.warm();
    const r = as(await t.ask(SAM), "handoff");
    expect(r.handoff).toEqual({ mode: "new", accountId: t.home.id, to: [{ name: "Sam Estrein", email: "sam@northbridge.example" }], sourceMessageId: null, threadId: null, instruction: "we will give him an update this week", sendAt: null, referenceMessageIds: [], accounts: null });
    // the shortcut: no search planner, one task call, and nothing of the mail in it
    expect(t.model.requests.map((q) => q.schema?.name)).toEqual(["ask_task"]);
    expect(promptText(t.model.requests[0]!.messages[0]!.content)).not.toContain("northbridge");
  });

  it("Codex review: a time the words named is Send's (exact); a guess is only offered (the weekend's Saturday)", async () => {
    const t = await setup();
    await t.sent(t.home.id, SAM_WORK);
    await t.warm();
    for (const [when, exact] of [["tomorrow at 10am", true], ["this weekend", false]] as const) {
      t.model.task = () => task({ when, sendLater: true });
      const r = as(await t.ask(`${SAM}, send it ${when}`), "handoff");
      expect(r.handoff.sendAt).toEqual({ at: expect.any(Number), exact });
    }
  });

  it("a typo is a suggestion, never a pick: both of the person's addresses offered, and the pick goes on to From", async () => {
    const t = await setup();
    await t.sent(t.work.id, { name: "Sam Esterin", email: "sam@work.example" });
    await t.sent(t.work.id, { name: "Sam Esterin", email: "sam.esterin@home.example" });
    await t.warm();
    t.model.task = () => task();
    const c = as(await t.ask(SAM), "choice").choice;
    expect(c).toMatchObject({ kind: "person", label: "sam estrein", suggested: true, allowEmail: true });
    expect(c.options.map((o) => o.detail).sort()).toEqual(["sam.esterin@home.example", "sam@work.example"]);
    const pick = c.options.find((o) => o.detail === "sam@work.example")!;
    const r = as(await t.choose(c.token, { optionId: pick.id }), "handoff");
    expect(r.handoff).toMatchObject({ accountId: t.work.id, to: [{ email: "sam@work.example" }] });
    // single-use
    await expect(t.choose(c.token, { optionId: pick.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("two people one name fits, or two accounts that wrote to them, is a choice", async () => {
    const t = await setup();
    await t.sent(t.work.id, { name: "Sam Estrein", email: "sam@northbridge.example" });
    await t.sent(t.home.id, { name: "Sam Estrein", email: "sam@northbridge.example" }, { date: NOW - 3_600_000 });
    await t.sent(t.home.id, { name: "Sam Ortiz", email: "sam@ortiz.example" });
    await t.warm();
    t.model.task = () => task({ people: [{ words: "sam", role: "to" }], say: "the deck is ready" });
    const who = as(await t.ask("write to sam that the deck is ready"), "choice").choice;
    expect(who.options.map((o) => o.detail).sort()).toEqual(["sam@northbridge.example", "sam@ortiz.example"]);
    const from = as(await t.choose(who.token, { optionId: who.options.find((o) => o.detail === "sam@northbridge.example")!.id }), "choice").choice;
    // ask446-r01: the question says whom it's for, and each row which account (its mark)
    expect(from).toMatchObject({ kind: "from", allowEmail: false, to: { name: "Sam Estrein", email: "sam@northbridge.example" } });
    expect(from.options.map((o) => o.detail).sort()).toEqual(["luis@acme.example", "luis@home.example"]);
    expect(from.options.map((o) => o.accountId).sort()).toEqual([t.work.id, t.home.id].sort());
    // ask446-r03: the account that wrote to them last first, each saying when
    expect(from.options.map((o) => [o.accountId, o.wrote])).toEqual([[t.home.id, NOW - 3_600_000], [t.work.id, NOW - 86_400_000]]);
    // an address can't answer which account sends
    await expect(t.choose(from.token, { email: "x@y.example" })).rejects.toBeTruthy();
  });

  it("the account the user names wins; nobody found asks for the address, which then answers", async () => {
    const t = await setup();
    await t.warm();
    t.model.task = () => task({ people: [{ words: "Jo Park", role: "to" }], from: "from my work account", say: "I'm in" });
    const c = as(await t.ask("write to Jo Park from my work account that I'm in"), "choice").choice;
    expect(c).toMatchObject({ kind: "person", options: [], allowEmail: true });
    const r = as(await t.choose(c.token, { email: "jo@park.example" }), "handoff");
    expect(r.handoff).toMatchObject({ accountId: t.work.id, to: [{ email: "jo@park.example" }] });
  });

  it("a space: only its accounts send, and people known only outside it aren't found", async () => {
    const t = await setup();
    await t.sent(t.work.id, SAM_WORK);
    await t.warm();
    const c = as(await t.ask(SAM, { accounts: [t.home.id] }), "choice").choice;
    expect(c).toMatchObject({ kind: "person", options: [] });
  });

  it("the phone's client gets the same choices and handoffs, and its choice is its own (plan 448)", async () => {
    const t = await setup();
    await t.sent(t.work.id, { name: "Sam Esterin", email: "sam@work.example" });
    await t.sent(t.work.id, { name: "Sam Esterin", email: "sam.esterin@home.example" });
    await t.warm();
    t.model.task = () => task();
    const phone = t.other("phone");
    const ask = async () => as(await phone.call("ai.ask", { requestId: crypto.randomUUID(), question: SAM, timezone: "Europe/Madrid", tasks: true }), "choice").choice;
    const c = await ask();
    const pick = { optionId: c.options.find((o) => o.detail === "sam@work.example")!.id };
    const r = as(await phone.call("ai.askChoose", { requestId: crypto.randomUUID(), token: c.token, selection: pick }), "handoff");
    expect(r.handoff).toMatchObject({ accountId: t.work.id, to: [{ email: "sam@work.example" }] });
    // another client can't answer the phone's
    const again = await ask();
    await expect(t.choose(again.token, { optionId: again.options[0]!.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("a client that doesn't show tasks gets today's Ask: the planner, never the task engine", async () => {
    const t = await setup();
    t.model.plan = () => ({ kind: "command", reach: "best", queries: [] });
    expect((await t.ask(SAM, { tasks: false })).status).toBe("command");
    expect(t.model.requests.map((q) => q.schema?.name)).toEqual(["ask_plan"]);
  });

  it("a task the planner says is a question is answered as one, with today's prompt", async () => {
    const t = await setup();
    // three ways first, then today's two-way replan, which has no "task" to give
    let plans = 0;
    t.model.plan = () => (plans++ === 0 ? { kind: "task", reach: "best", queries: [] } : { kind: "question", reach: "best", queries: [{ terms: ["update"], anyOf: [], from: null, to: null, subject: null, after: null, before: null, hasAttachment: null }] });
    t.model.task = () => task({ exit: "question", mode: null, people: [], say: null });
    const r = await t.ask("Sam's update this week");
    expect(r.status, JSON.stringify(r)).toBe("done");
    const names = t.model.requests.map((q) => q.schema?.name);
    expect(names.slice(0, 3)).toEqual(["ask_plan", "ask_task", "ask_plan"]);
    // the first was the three-way prompt, the replan today's (v10)
    const system = (i: number) => promptText(t.model.requests[i]!.system ?? "");
    expect(system(0)).toContain('"task" when they want one email written');
    expect(system(2)).not.toContain('"task" when');
  });

  it("deleting with anything, or two recipients, runs nothing and says why", async () => {
    const t = await setup();
    // no write verb up front, so the planner sorts it three ways first
    t.model.plan = () => ({ kind: "task", reach: "best", queries: [] });
    t.model.task = () => task({ people: [{ words: "Ana", role: "to" }], say: "I'm done" });
    expect(as(await t.ask("Delete Ana's mail and email Ana I'm done"), "unsupported").reason).toBe("mixed");
    t.model.task = () => task({ people: [{ words: "Sam", role: "to" }, { words: "Jo", role: "to" }], say: "we're late" });
    expect(as(await t.ask("write to Sam and Jo that we're late"), "unsupported").reason).toBe("several");
  });
});

describe("plan 446: a reply, and a reminder, on an email the loop finds", () => {
  const REPLY = "reply to Ana's email about the contract saying I'll sign it Monday";
  const replyPlan = () => task({ mode: "reply", people: [{ words: "Ana", role: "sourceSender" }], source: { topic: "the contract", latest: false, cited: null }, say: "I'll sign it Monday" });

  it("the email is the one the search found from the person named, answered from the account it came to", async () => {
    const t = await setup();
    const id = await t.put({ accountId: t.work.id, from: ANA, to: [{ name: "Luis", email: t.work.email }], subject: "Contract draft", bodyText: "Here is the contract for you to sign." });
    await t.warm();
    t.model.task = replyPlan;
    const r = as(await t.ask(REPLY), "handoff").handoff;
    expect(r).toMatchObject({ mode: "reply", accountId: t.work.id, sourceMessageId: id, instruction: "I'll sign it Monday", to: [{ email: "ana@ruiz.example" }] });
    expect(r.threadId).toEqual(expect.any(Number));
    expect(t.model.requests.map((q) => q.schema?.name)).toEqual(["ask_task", "ask_task_turn", "ask_task_turn"]);
  });

  it("a sender the user named must be the one who sent it: the model's pick of someone else's email is refused", async () => {
    const t = await setup();
    await t.put({ accountId: t.work.id, from: { name: "Bob Lee", email: "bob@lee.example" }, to: [{ name: "Luis", email: t.work.email }], subject: "Contract draft", bodyText: "The contract, signed." });
    await t.put({ accountId: t.work.id, from: ANA, to: [{ name: "Luis", email: t.work.email }], subject: "Lunch", bodyText: "Lunch on Friday?" });
    await t.warm();
    t.model.task = replyPlan;
    expect(as(await t.ask(REPLY), "unsupported").reason).toBe("notFound");
  });

  it("two conversations with the same subject from that person are a choice, never a guess", async () => {
    const t = await setup();
    await t.put({ accountId: t.work.id, from: ANA, to: [{ name: "Luis", email: t.work.email }], subject: "Contract", bodyText: "First contract.", date: NOW - 3 * 86_400_000 });
    await t.put({ accountId: t.home.id, from: ANA, to: [{ name: "Luis", email: t.home.email }], subject: "Re: Contract", bodyText: "The other contract.", date: NOW - 86_400_000 });
    await t.warm();
    t.model.task = replyPlan;
    const c = as(await t.ask(REPLY), "choice").choice;
    expect(c).toMatchObject({ kind: "source", allowEmail: false });
    expect(c.options).toHaveLength(2);
    // ask446-r01: who sent it, and its date apart for the renderer to word (never an ISO day in the row)
    expect(c.options.map((o) => [o.detail, o.at])).toEqual(expect.arrayContaining([[ANA.name, NOW - 3 * 86_400_000], [ANA.name, NOW - 86_400_000]]));
    // ask446-r02: and what each says, as its list row does
    expect(c.options.map((o) => o.snippet).sort()).toEqual(["First contract.", "The other contract."]);
    const r = as(await t.choose(c.token, { optionId: c.options[1]!.id }), "handoff").handoff;
    expect(r.mode).toBe("reply");
  });

  it("Codex review: a conversation whose newest words are your own reply shows the sender's own words and day under their name", async () => {
    const t = await setup();
    await t.put({ accountId: t.work.id, from: ANA, to: [{ name: "Luis", email: t.work.email }], subject: "Contract", bodyText: "First contract.", date: NOW - 3 * 86_400_000, providerThreadId: "th-ana" });
    await t.sent(t.work.id, ANA, { subject: "Re: Contract", bodyText: "Thanks, signing today.", date: NOW - 2 * 86_400_000, providerThreadId: "th-ana" });
    await t.put({ accountId: t.home.id, from: ANA, to: [{ name: "Luis", email: t.home.email }], subject: "Re: Contract", bodyText: "The other contract.", date: NOW - 86_400_000 });
    await t.warm();
    t.model.task = replyPlan;
    const c = as(await t.ask(REPLY), "choice").choice;
    expect(c.options.map((o) => [o.detail, o.snippet, o.at]).sort()).toEqual([[ANA.name, "First contract.", NOW - 3 * 86_400_000], [ANA.name, "The other contract.", NOW - 86_400_000]]);
  });

  it("a clear time sets the reminder at once, create-only; a vague one opens the picker on that conversation", async () => {
    const t = await setup();
    await t.put({ accountId: t.work.id, from: ANA, to: [{ name: "Luis", email: t.work.email }], subject: "Contract draft", bodyText: "Here is the contract." });
    await t.warm();
    const remind = (when: string) => () => task({ mode: "remind", people: [{ words: "Ana", role: "sourceSender" }], source: { topic: "the contract", latest: false, cited: null }, say: null, when });
    t.model.task = remind("tomorrow at 10");
    const set = as(await t.ask("remind me tomorrow at 10 about Ana's email on the contract"), "reminded").reminded;
    const at = parseWhen("tomorrow at 10", { now: NOW, timeZone: "Europe/Madrid" });
    expect(at).toMatchObject({ kind: "instant" });
    expect(set.reminder.dueAt).toBe(at!.at);
    expect(set.subject).toBe("Contract draft");
    // ask446-r03: and whose it is, as subjects repeat
    expect(set.from).toBe(ANA.name);
    expect((await t.backend.store.reminders.list()).map((r) => r.threadId)).toEqual([set.reminder.threadId]);
    // there's one now: Ask never moves it
    expect(as(await t.ask("remind me tomorrow at 10 about Ana's email on the contract"), "unsupported").reason).toBe("hasReminder");
    expect((await t.backend.store.reminders.list())[0]!.dueAt).toBe(at!.at);

    t.model.task = remind("later");
    const pick = as(await t.ask("remind me later about Ana's email on the contract"), "pickReminder");
    expect(pick.threadId).toBe(set.reminder.threadId);
  });

  it("summarize then draft: a new email to the person named, with the email found as the writer's reference mail", async () => {
    const t = await setup();
    const id = await t.put({ accountId: t.work.id, from: ANA, to: [{ name: "Luis", email: t.work.email }], subject: "Contract draft", bodyText: "The contract: 12 months, renewal in March." });
    await t.sent(t.work.id, { name: "Jo Park", email: "jo@park.example" });
    await t.warm();
    // not a shape the local gate knows ("summarize…" alone is a question): the three-way prompt sorts it
    t.model.plan = () => ({ kind: "task", reach: "best", queries: [] });
    t.model.task = () => task({ mode: "new", people: [{ words: "Jo", role: "to" }], source: { topic: "the contract", latest: false, cited: null }, summarize: true, say: null });
    const sentence = "summarize the contract and send it to Jo";
    const r = as(await t.ask(sentence), "handoff").handoff;
    expect(r).toMatchObject({ mode: "new", accountId: t.work.id, to: [{ email: "jo@park.example" }], referenceMessageIds: [id], instruction: sentence });
  });
});

describe("plan 446, after the Codex review", () => {
  const REPLY = "reply to Ana's email about the contract saying I'll sign it Monday";
  const replyPlan = () => task({ mode: "reply", people: [{ words: "Ana", role: "sourceSender" }], source: { topic: "the contract", latest: false, cited: null }, say: "I'll sign it Monday" });
  const to = (t: { work: { email: string } }) => [{ name: "Luis", email: t.work.email }];

  it("a reply's person is the email's sender, for the composer's envelope to be checked against; the space goes with the handoff", async () => {
    const t = await setup();
    await t.put({ accountId: t.work.id, from: ANA, to: to(t), subject: "Contract draft", bodyText: "Here is the contract." });
    await t.warm();
    t.model.task = replyPlan;
    const r = as(await t.ask(REPLY, { accounts: [t.work.id] }), "handoff").handoff;
    expect(r.to).toEqual([{ name: "Ana Ruiz", email: "ana@ruiz.example" }]);
    expect(r.accounts).toEqual([t.work.id]);
    expect(as(await t.ask(REPLY), "handoff").handoff.accounts).toBeNull();
  });

  it("someone else's conversation on the topic is never offered, nor picked, for a sender the user named", async () => {
    const t = await setup();
    const ana = await t.put({ accountId: t.work.id, from: ANA, to: to(t), subject: "Contract", bodyText: "My contract.", date: NOW - 3 * 86_400_000 });
    await t.put({ accountId: t.work.id, from: { name: "Bob Lee", email: "bob@lee.example" }, to: to(t), subject: "Contract", bodyText: "Bob's contract.", date: NOW - 86_400_000 });
    await t.warm();
    t.model.task = replyPlan;
    // the model is shown both, and answers with Bob's (the newest, t1): Ana's is the only one it may be
    t.model.turn = (req) => searchThenPick(req, "t2");
    expect(as(await t.ask(REPLY), "handoff").handoff.sourceMessageId).toBe(ana);
    t.model.turn = (req) => searchThenPick(req, "t1");
    expect(as(await t.ask(REPLY), "unsupported").reason).toBe("notFound");
  });

  it("\"whoever sent it\" in a conversation several people wrote in asks which of them; the pick is the one written to", async () => {
    const t = await setup();
    const first = await t.put({ accountId: t.work.id, from: ANA, to: to(t), subject: "Acme invoice", bodyText: "The Acme invoice, attached.", providerThreadId: "acme", rfcMessageId: "<acme-1@t>", date: NOW - 2 * 86_400_000 });
    expect(first).toBeGreaterThan(0);
    await t.put({ accountId: t.work.id, from: { name: "Bob Lee", email: "bob@lee.example" }, to: to(t), subject: "Re: Acme invoice", bodyText: "Thanks!", providerThreadId: "acme", rfcMessageId: "<acme-2@t>", inReplyTo: "<acme-1@t>", references: ["<acme-1@t>"], date: NOW - 86_400_000 });
    await t.warm();
    t.model.plan = () => ({ kind: "task", reach: "best", queries: [] });
    t.model.task = () => task({ mode: "new", people: [], indirect: { words: "whoever sent the Acme invoice", role: "to" }, source: { topic: "the Acme invoice", latest: false, cited: null }, say: "it's paid" });
    t.model.turn = (req) => {
      const seen = promptText(req.messages[0]!.content);
      return /\bt1: "/.test(seen) ? { findPeople: [], searchThreads: [], readThread: [], answer: { result: "ready", source: ["t1"], to: [], sourceSender: [] } } : { findPeople: [], searchThreads: [{ terms: ["acme"], ...noQuery }], readThread: [], answer: null };
    };
    const c = as(await t.ask("write to whoever sent the Acme invoice that it's paid"), "choice").choice;
    expect(c).toMatchObject({ kind: "person", allowEmail: false });
    expect(c.options.map((o) => o.detail).sort()).toEqual(["ana@ruiz.example", "bob@lee.example"]);
    // nobody wrote to Ana, but her mail came to Work only: Work sends, never asked
    const r = as(await t.choose(c.token, { optionId: c.options.find((o) => o.detail === "ana@ruiz.example")!.id }), "handoff").handoff;
    expect(r).toMatchObject({ accountId: t.work.id, to: [{ name: "Ana Ruiz", email: "ana@ruiz.example" }] });
  });

  it("a search cut short can't pick alone: what it showed from that person is a choice, and a choice is a handful", async () => {
    const t = await setup();
    for (let i = 0; i < 24; i++) await t.put({ accountId: t.work.id, from: ANA, to: to(t), subject: `Contract ${i}`, bodyText: `Contract number ${i}.`, date: NOW - (i + 1) * 3_600_000 });
    await t.warm();
    t.model.task = replyPlan;
    const c = as(await t.ask(REPLY), "choice").choice;
    expect(c.kind).toBe("source");
    expect(c.options.length).toBeGreaterThan(1);
    expect(c.options.length).toBeLessThanOrEqual(8);
  });

  it("many people one name fits: a handful offered, the rest typed", async () => {
    const t = await setup();
    for (let i = 0; i < 12; i++) await t.sent(t.work.id, { name: `Sam Number${i}`, email: `sam${i}@many.example` });
    await t.warm();
    t.model.task = () => task({ people: [{ words: "sam", role: "to" }], say: "the deck is ready" });
    const c = as(await t.ask("write to sam that the deck is ready"), "choice").choice;
    expect(c).toMatchObject({ kind: "person", allowEmail: true });
    expect(c.options).toHaveLength(8);
  });

  it("a citation moved to Spam is never told to the model, nor followed", async () => {
    const t = await setup();
    const id = await t.put({ accountId: t.work.id, from: ANA, to: to(t), subject: "SPAMCANARY lease", bodyText: "x", isSpam: true, inInbox: false });
    // a model cites only what it's shown
    t.model.task = (req) => (promptText(req.messages[0]!.content).includes("<cited>") ? task({ mode: "reply", people: [], source: { topic: null, latest: false, cited: "c1" }, say: "yes" }) : task({ exit: "unsupported", mode: null, people: [], say: null }));
    const cited = new Map([["c1", { messageId: id, threadId: 0, accountId: t.work.id, fromName: "Ana Ruiz", fromEmail: "ana@ruiz.example", subject: "SPAMCANARY lease", date: NOW }]]);
    const r = await t.backend.tasks.run({ requestId: "r1", clientId: "renderer", sentence: "reply yes", timezone: "Europe/Madrid", today: "2026-12-13", scope: null, signal: new AbortController().signal, conversationId: null, earlier: [], cited });
    expect(r).toMatchObject({ status: "unsupported" });
    expect(promptText(t.model.requests.at(-1)!.messages[0]!.content)).not.toContain("SPAMCANARY");
  });

  it("Stop before a reminder is written sets nothing", async () => {
    const t = await setup();
    await t.put({ accountId: t.work.id, from: ANA, to: to(t), subject: "Contract draft", bodyText: "Here is the contract." });
    await t.warm();
    const stop = new AbortController();
    t.model.task = () => task({ mode: "remind", people: [{ words: "Ana", role: "sourceSender" }], source: { topic: "the contract", latest: false, cited: null }, say: null, when: "tomorrow at 10" });
    // the loop's last answer comes, and Stop with it
    t.model.turn = (req) => {
      const r = searchThenPick(req);
      if ((r as { answer: unknown }).answer) stop.abort();
      return r;
    };
    const sentence = "remind me tomorrow at 10 about Ana's email on the contract";
    await expect(t.backend.tasks.run({ requestId: "r2", clientId: "renderer", sentence, timezone: "Europe/Madrid", today: "2026-12-13", scope: null, signal: stop.signal, conversationId: null, earlier: [], cited: new Map() })).rejects.toMatchObject({ kind: "cancelled" });
    expect(await t.backend.store.reminders.list()).toEqual([]);
  });
});

describe("plan 446, after the Codex review, round 2", () => {
  const REPLY = "reply to Ana's email about the contract saying I'll sign it Monday";
  const replyPlan = () => task({ mode: "reply", people: [{ words: "Ana", role: "sourceSender" }], source: { topic: "the contract", latest: false, cited: null }, say: "I'll sign it Monday" });
  const to = (t: { work: { email: string } }) => [{ name: "Luis", email: t.work.email }];
  const BOB = { name: "Bob Lee", email: "bob@lee.example" };
  /** the Acme thread Ana and Bob wrote in, and the "whoever sent it" task on it */
  async function acme(t: Awaited<ReturnType<typeof setup>>) {
    const ana = await t.put({ accountId: t.work.id, from: ANA, to: to(t), subject: "Acme invoice", bodyText: "The Acme invoice, attached.", providerThreadId: "acme", rfcMessageId: "<acme-1@t>", date: NOW - 2 * 86_400_000 });
    const bob = await t.put({ accountId: t.work.id, from: BOB, to: to(t), subject: "Re: Acme invoice", bodyText: "Thanks!", providerThreadId: "acme", rfcMessageId: "<acme-2@t>", inReplyTo: "<acme-1@t>", references: ["<acme-1@t>"], date: NOW - 86_400_000 });
    await t.sent(t.work.id, ANA, { subject: "Hello", date: NOW - 5 * 86_400_000 });
    await t.warm();
    t.model.plan = () => ({ kind: "task", reach: "best", queries: [] });
    t.model.task = () => task({ mode: "new", people: [], indirect: { words: "whoever sent the Acme invoice", role: "to" }, source: { topic: "the Acme invoice", latest: false, cited: null }, say: "it's paid" });
    t.model.turn = (req) => {
      const seen = promptText(req.messages[0]!.content);
      return /\bt1: "/.test(seen) ? { findPeople: [], searchThreads: [], readThread: [], answer: { result: "ready", source: ["t1"], to: [], sourceSender: [] } } : { findPeople: [], searchThreads: [{ terms: ["acme"], ...noQuery }], readThread: [], answer: null };
    };
    return { ana, bob, c: as(await t.ask("write to whoever sent the Acme invoice that it's paid"), "choice").choice };
  }

  it("the person picked for \"whoever sent it\" must still have a message there: theirs gone, nobody else's is taken", async () => {
    const t = await setup();
    const { ana, c } = await acme(t);
    // Ana's message leaves the conversation while the choice is open (another window deleted it)
    const threadContext = t.backend.store.writing.threadContext.bind(t.backend.store.writing);
    t.backend.store.writing.threadContext = async (...a) => {
      const r = await threadContext(...a);
      return r && { ...r, messages: r.messages.filter((m) => m.id !== ana) };
    };
    const r = await t.choose(c.token, { optionId: c.options.find((o) => o.detail === "ana@ruiz.example")!.id });
    expect(as(r, "unsupported").reason).toBe("sourceGone");
  });

  it("a person choice goes when an account's AI goes off: who it found may have come from that account's mail", async () => {
    const t = await setup();
    const { c } = await acme(t);
    await t.client.call("accounts.update", { id: t.home.id, ai: false });
    await expect(t.choose(c.token, { optionId: c.options[0]!.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("a search cut short confirms even the one conversation it found: the one meant may be past what it showed", async () => {
    const t = await setup();
    for (let i = 0; i < 24; i++) await t.put({ accountId: t.work.id, from: BOB, to: to(t), subject: `Contract ${i}`, bodyText: `Bob's contract ${i}.`, date: NOW - (i + 2) * 3_600_000 });
    const ana = await t.put({ accountId: t.work.id, from: ANA, to: to(t), subject: "Contract", bodyText: "My contract.", date: NOW - 3_600_000 });
    await t.warm();
    t.model.task = replyPlan;
    const c = as(await t.ask(REPLY), "choice").choice;
    expect(c.kind).toBe("source");
    expect(c.options).toHaveLength(1);
    expect(as(await t.choose(c.token, { optionId: c.options[0]!.id }), "handoff").handoff.sourceMessageId).toBe(ana);
  });

  it("a summary reads every message from others in the conversation, and the whole sentence is its instruction", async () => {
    const t = await setup();
    await t.sent(t.work.id, { name: "Jo Park", email: "jo@park.example" });
    const { ana, bob } = await acme(t);
    t.model.task = () => task({ mode: "new", people: [{ words: "Jo", role: "to" }], source: { topic: "the Acme invoice", latest: false, cited: null }, summarize: true, say: "it's paid" });
    const sentence = "summarize the Acme invoice for Jo and say it's paid";
    const r = as(await t.ask(sentence), "handoff").handoff;
    expect(r.referenceMessageIds).toEqual([bob, ana]);
    expect(r.instruction).toBe(sentence);
  });
});

describe("plan 446: From, decided without asking where the mail says (the owner, 2026-12-13)", () => {
  const draft = () => task({ people: [{ words: "Ana Ruiz", role: "to" }], say: "the deck is ready" });
  const ASK = "write to Ana Ruiz that the deck is ready";

  it("never written to: the one account her mail came to sends; Spam and Trash don't count", async () => {
    const t = await setup();
    await t.put({ accountId: t.home.id, from: ANA, to: [{ name: "Luis", email: t.home.email }], subject: "Hello", bodyText: "Hi Luis." });
    await t.put({ accountId: t.work.id, from: ANA, to: [{ name: "Luis", email: t.work.email }], subject: "Win a prize", bodyText: "Click.", isSpam: true, inInbox: false });
    await t.warm();
    t.model.task = draft;
    expect(as(await t.ask(ASK), "handoff").handoff).toMatchObject({ accountId: t.home.id, to: [{ email: ANA.email }] });
  });

  it("her mail came to both: a choice of those two; one that wrote to her beats both", async () => {
    const t = await setup();
    await t.put({ accountId: t.home.id, from: ANA, to: [{ name: "Luis", email: t.home.email }], subject: "Hello", bodyText: "Hi Luis." });
    await t.put({ accountId: t.work.id, from: ANA, to: [{ name: "Luis", email: t.work.email }], subject: "Deck", bodyText: "The deck?" });
    await t.warm();
    t.model.task = draft;
    const c = as(await t.ask(ASK), "choice").choice;
    expect(c).toMatchObject({ kind: "from" });
    expect(c.options.map((o) => o.detail).sort()).toEqual([t.home.email, t.work.email].sort());
    await t.sent(t.work.id, ANA);
    expect(as(await t.ask(ASK), "handoff").handoff).toMatchObject({ accountId: t.work.id });
  });

  it("Codex review: one account's many conversations never hide the other's one; a page of Spam alone reads on", async () => {
    const t = await setup();
    const many = (spam: boolean) => Promise.all(Array.from({ length: 22 }, (_, i) => t.put({ accountId: t.work.id, from: ANA, to: [{ name: "Luis", email: t.work.email }], subject: `${spam ? "Prize" : "Note"} ${i}`, bodyText: "Hi.", date: NOW - 3_600_000 - i, ...(spam && { isSpam: true, inInbox: false }) })));
    await many(true);
    await t.put({ accountId: t.home.id, from: ANA, to: [{ name: "Luis", email: t.home.email }], subject: "Hello", bodyText: "Hi Luis.", date: NOW - 30 * 86_400_000 });
    await t.warm();
    t.model.task = draft;
    expect(as(await t.ask(ASK), "handoff").handoff).toMatchObject({ accountId: t.home.id });
    await many(false);
    const c = as(await t.ask(ASK), "choice").choice;
    expect(c.options.map((o) => o.detail).sort()).toEqual([t.home.email, t.work.email].sort());
  });
});

describe("plan 446, the release eval's findings", () => {
  const to = (t: { work: { email: string } }) => [{ name: "Luis", email: t.work.email }];
  const reply = (who: string) => () => task({ mode: "reply", people: [{ words: who, role: "sourceSender" }], source: { topic: "the contract", latest: false, cited: null }, say: "yes" });

  it("“Ana’s” is Ana: the possessive a model copies never makes her a near spelling", async () => {
    const t = await setup();
    const id = await t.put({ accountId: t.work.id, from: ANA, to: to(t), subject: "Contract draft", bodyText: "Here is the contract." });
    await t.warm();
    t.model.task = reply("Ana’s");
    expect(as(await t.ask("reply to Ana’s email about the contract saying yes"), "handoff").handoff.sourceMessageId).toBe(id);
  });

  it("a sender only nearly spelled is a choice of what the search found from them, never taken alone nor lost", async () => {
    const t = await setup();
    const id = await t.put({ accountId: t.work.id, from: ANA, to: to(t), subject: "Contract draft", bodyText: "Here is the contract." });
    await t.warm();
    t.model.task = reply("Ana Ruis");
    const c = as(await t.ask("reply to Ana Ruis about the contract saying yes"), "choice").choice;
    expect(c.kind).toBe("source");
    expect(c.options).toHaveLength(1);
    const r = as(await t.choose(c.token, { optionId: c.options[0]!.id }), "handoff").handoff;
    expect(r).toMatchObject({ sourceMessageId: id, to: [{ email: ANA.email }] });
  });

  it("a nickname nobody's called is a choice of what the search found, showing who sent it", async () => {
    const t = await setup();
    const natasha = { name: "Natasha Whyte", email: "natasha@acme.example" };
    const id = await t.put({ accountId: t.work.id, from: natasha, to: to(t), subject: "Contract boards", bodyText: "The contract boards are ready." });
    await t.warm();
    t.model.task = reply("Tash");
    const c = as(await t.ask("reply to Tash about the contract saying yes"), "choice").choice;
    expect(c).toMatchObject({ kind: "source", options: [{ title: "Contract boards", detail: expect.stringContaining("Natasha Whyte") }] });
    const r = as(await t.choose(c.token, { optionId: c.options[0]!.id }), "handoff").handoff;
    expect(r).toMatchObject({ sourceMessageId: id, to: [{ email: natasha.email }] });
  });

  it("a search from a person the model names by p id searches their address; an unknown p id searches nothing", async () => {
    const t = await setup();
    const jo = { name: "Jo Park", email: "jo@park.example" };
    await t.put({ accountId: t.work.id, from: jo, to: to(t), subject: "Contract notes", bodyText: "My contract notes.", date: NOW - 3_600_000 });
    const id = await t.put({ accountId: t.work.id, from: ANA, to: to(t), subject: "Contract draft", bodyText: "Here is the contract." });
    await t.warm();
    t.model.task = reply("Ana");
    const searches: unknown[] = [];
    t.model.turn = (req) => {
      const seen = promptText(req.messages[0]!.content);
      if (!seen.includes("searchThreads [")) return { findPeople: [], searchThreads: [{ terms: ["contract"], ...noQuery, from: "p1" }, { terms: ["contract"], ...noQuery, from: "p9" }], readThread: [], answer: null };
      searches.push(seen);
      return { findPeople: [], searchThreads: [], readThread: [], answer: /\bt1: "/.test(seen) ? { result: "ready", source: ["t1"], to: [], sourceSender: ["p1"] } : { result: "notFound", source: [], to: [], sourceSender: [] } };
    };
    expect(as(await t.ask("reply to Ana about the contract saying yes"), "handoff").handoff.sourceMessageId).toBe(id);
    // only Ana's conversation: Jo's newer one, which p9 can't name, never shows
    expect(String(searches[0])).toContain('t1: "Contract draft"');
    expect(String(searches[0])).not.toContain("Contract notes");
  });

  it("the topic's words in several of the person's subjects are a choice, not the model's pick; words only one has are not", async () => {
    const t = await setup();
    await t.put({ accountId: t.work.id, from: ANA, to: to(t), subject: "Folio LC-087: uso de CFDI", bodyText: "El folio del pedido.", date: NOW - 3 * 86_400_000 });
    await t.put({ accountId: t.work.id, from: ANA, to: to(t), subject: "Folio LC-090", bodyText: "Otro folio.", date: NOW - 2 * 86_400_000 });
    await t.put({ accountId: t.work.id, from: ANA, to: to(t), subject: "Folio LC-087 y comprobante de septiembre", bodyText: "El comprobante del folio.", date: NOW - 86_400_000 });
    await t.warm();
    const remind = (topic: string) => () => task({ mode: "remind", people: [{ words: "Ana", role: "sourceSender" }], source: { topic, latest: false, cited: null }, say: null, when: "mañana a las 10" });
    t.model.turn = (req) => {
      const seen = promptText(req.messages[0]!.content);
      return /\bt1: "/.test(seen) ? { findPeople: [], searchThreads: [], readThread: [], answer: { result: "ready", source: ["t1"], to: [], sourceSender: ["p1"] } } : { findPeople: [], searchThreads: [{ terms: ["folio"], ...noQuery, from: "p1" }], readThread: [], answer: null };
    };
    t.model.task = remind("la LC-087");
    const c = as(await t.ask("recuérdame mañana a las 10 el correo de Ana sobre la LC-087"), "choice").choice;
    expect(c.kind).toBe("source");
    expect(c.options.map((o) => o.title).sort()).toEqual(["Folio LC-087 y comprobante de septiembre", "Folio LC-087: uso de CFDI"]);
    // "el comprobante" is in one subject only: that one is set
    t.model.task = remind("el comprobante");
    expect((await t.ask("recuérdame mañana a las 10 el correo de Ana sobre el comprobante")).status).toBe("reminded");
  });

  it("a namesake the model's searches left out is still found by code, and asked about", async () => {
    const t = await setup();
    await t.put({ accountId: t.work.id, from: ANA, to: to(t), subject: "Choir practice", bodyText: "Alto rehearsal?", date: NOW - 182 * 86_400_000 });
    await t.put({ accountId: t.work.id, from: ANA, to: to(t), subject: "Choir practice", bodyText: "Thursday as usual?", date: NOW - 86_400_000 });
    await t.warm();
    t.model.task = () => task({ mode: "reply", people: [{ words: "Ana", role: "sourceSender" }], source: { topic: "choir practice", latest: false, cited: null }, say: "I'll be there" });
    const after = new Date(NOW - 30 * 86_400_000).toISOString().slice(0, 10);
    t.model.turn = (req) => {
      const seen = promptText(req.messages[0]!.content);
      return /\bt1: "/.test(seen) ? { findPeople: [], searchThreads: [], readThread: [], answer: { result: "ready", source: ["t1"], to: [], sourceSender: ["p1"] } } : { findPeople: [], searchThreads: [{ terms: ["choir"], ...noQuery, from: "p1", after }], readThread: [], answer: null };
    };
    const c = as(await t.ask("write back to Ana about choir practice saying I'll be there"), "choice").choice;
    expect(c).toMatchObject({ kind: "source" });
    expect(c.options).toHaveLength(2);
  });

  it("a reminder that hangs on a reply, or has no time, opens the picker on that conversation and sets nothing", async () => {
    const t = await setup();
    await t.put({ accountId: t.work.id, from: ANA, to: to(t), subject: "Contract draft", bodyText: "Here is the contract." });
    await t.warm();
    const remind = (when: string | null) => () => task({ mode: "remind", people: [{ words: "Ana", role: "sourceSender" }], source: { topic: "the contract", latest: false, cited: null }, say: null, when });
    t.model.task = remind("tomorrow at 10");
    const pick = as(await t.ask("remind me tomorrow at 10 if Ana hasn't answered about the contract"), "pickReminder");
    expect(pick.at).toBe(parseWhen("tomorrow at 10", { now: NOW, timeZone: "Europe/Madrid" })!.at);
    t.model.task = remind(null);
    expect(as(await t.ask("remind me about Ana's email on the contract"), "pickReminder").at).toBeNull();
    expect(await t.backend.store.reminders.list()).toEqual([]);
  });
});

