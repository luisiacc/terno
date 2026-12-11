import type { AiAskResult, AskTurn } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeAll, describe, expect, it } from "vitest";
import { createAskSession, sourcesOf } from "./ask-session";
import type { RpcLike } from "./rpc";

beforeAll(() => setLocale("en", en as never));

type Pending = { method: string; params: Record<string, unknown>; resolve: (v: unknown) => void; reject: (e: unknown) => void };

/** an RPC connection whose calls wait to be answered, and whose events the test sends */
function fake(answers: Record<string, unknown> = {}) {
  const calls: Pending[] = [];
  const handlers = new Map<string, Set<(p: unknown) => void>>();
  const rpc = {
    call: (method: string, params: Record<string, unknown>) => {
      if (method in answers) return Promise.resolve(answers[method]);
      return new Promise((resolve, reject) => calls.push({ method, params, resolve, reject }));
    },
    on: (event: string, h: (p: unknown) => void) => {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event)!.add(h);
      return () => handlers.get(event)!.delete(h);
    },
  } as unknown as RpcLike;
  const emit = (event: string, payload: unknown) => handlers.get(event)?.forEach((h) => h(payload));
  const pending = (method: string) => calls.find((c) => c.method === method)!;
  return { rpc, calls, emit, pending, listening: () => [...handlers.values()].reduce((n, s) => n + s.size, 0) };
}

const source = (messageId: number) => ({ messageId, threadId: messageId * 10, accountId: 1, fromName: "TAP", fromEmail: "tap@x.test", subject: "Booking", date: 1 });
const turn = (o: Partial<AskTurn> = {}): AskTurn => ({ id: 5, conversationId: 9, kind: "question", question: "When is my flight?", answer: "Monday [1].", status: "answered", sources: [source(1), source(2), source(1)], queries: [], model: "demo", provider: "demo", createdAt: 1, checks: { unlinked: false, unsupported: [] }, ...o });
const done = (t: AskTurn | null, more: Partial<Extract<AiAskResult, { status: "done" }>> = {}): AiAskResult => ({ status: "done", turn: t, incomplete: false, older: { kind: "none" }, ...more });
const flush = () => new Promise((r) => setTimeout(r, 0));
const ids = () => {
  let n = 0;
  return () => `r${++n}`;
};

describe("a space's Ask (plan 382, Astra's review, 2)", () => {
  it("asks, follows up, looks for older mail and lists its history in the space's accounts", async () => {
    const f = fake({ "ai.askHistory": [], "ai.askSources": {} });
    const s = createAskSession(f.rpc, { newId: ids(), timezone: () => "UTC", accounts: [2, 3] });
    s.ask("When is my flight?");
    expect(f.pending("ai.ask").params).toEqual({ requestId: "r1", question: "When is my flight?", timezone: "UTC", accounts: [2, 3] });
    f.pending("ai.ask").resolve(done(turn()));
    await flush();
    s.ask("And the hotel?");
    expect(f.calls.filter((c) => c.method === "ai.ask")[1]!.params).toMatchObject({ conversationId: 9, accounts: [2, 3] });
    f.calls.filter((c) => c.method === "ai.ask")[1]!.resolve(done(turn({ id: 6 })));
    await flush();
    s.searchOlder();
    expect(f.pending("ai.askOlder").params).toMatchObject({ conversationId: 9, accounts: [2, 3] });
    const asked: unknown[] = [];
    const g = { ...f.rpc, call: (m: string, p: unknown) => (asked.push([m, p]), Promise.resolve([])) } as unknown as RpcLike;
    await createAskSession(g, { accounts: [2] }).history();
    await createAskSession(g).history();
    expect(asked).toEqual([["ai.askHistory", { accounts: [2] }], ["ai.askHistory", {}]]);
  });
});

describe("Ask's turns from its events (plan 380 §6)", () => {
  it("streams the answer by its aiAsk events, then keeps the turn, its sources and the conversation", async () => {
    const f = fake({ "ai.askSources": { 1: { state: "ok", threadId: 10 }, 2: { state: "trash", threadId: 20 } } });
    const s = createAskSession(f.rpc, { newId: ids(), timezone: () => "Europe/Madrid" });
    expect(s.ask("  When is my flight? ")).toBe(true);
    expect(f.pending("ai.ask").params).toEqual({ requestId: "r1", question: "When is my flight?", timezone: "Europe/Madrid" });
    f.emit("aiAsk", { requestId: "r1", text: "Mon" });
    f.emit("aiAsk", { requestId: "other", text: "not mine" });
    f.emit("aiAsk", { requestId: "r1", text: "day", reading: 12 });
    expect(s.state().running).toMatchObject({ text: "Monday", chunks: ["Mon", "day"], reading: 12 });
    // a second question waits for the first
    expect(s.ask("And the hotel?")).toBe(false);
    f.pending("ai.ask").resolve(done(turn(), { incomplete: true }));
    await flush();
    expect(s.state()).toMatchObject({ running: null, conversationId: 9, incomplete: true, error: null });
    expect(s.state().turns).toHaveLength(1);
    expect(s.state().sources[2]).toEqual({ state: "trash", threadId: 20 });
    // a follow-up goes on the same conversation
    s.ask("And the hotel?");
    expect(f.calls.filter((c) => c.method === "ai.ask")[1]!.params).toMatchObject({ requestId: "r2", conversationId: 9 });
  });

  it("a sentence that's something to do runs nothing and says the phone answers questions only", async () => {
    const f = fake();
    const s = createAskSession(f.rpc, { newId: ids() });
    s.ask("Archive everything from Amazon");
    f.pending("ai.ask").resolve({ status: "command" });
    await flush();
    expect(s.state().running).toBeNull();
    expect(s.state().notice?.text).toMatch(/answers questions/);
    expect(f.calls.map((c) => c.method)).toEqual(["ai.ask"]);
  });

  it("a failed answer says why with the question to ask again; a stop before a word says it stopped", async () => {
    const f = fake();
    const s = createAskSession(f.rpc, { newId: ids() });
    s.ask("Q1");
    f.pending("ai.ask").resolve({ status: "failed", turn: null, error: { kind: "rate_limit", message: "Busy, try in a minute." }, older: { kind: "none" } });
    await flush();
    expect(s.state().error).toMatchObject({ question: "Q1", message: "Busy, try in a minute." });
    s.ask("Q2");
    s.stop();
    expect(f.pending("ai.cancel").params).toEqual({ requestId: "r2" });
    f.calls.filter((c) => c.method === "ai.ask")[1]!.reject(Object.assign(new Error("Cancelled"), { code: "CANCELLED" }));
    await flush();
    expect(s.state()).toMatchObject({ running: null, error: null, notice: { question: "Q2", stopped: true } });
  });

  it("Try Again asks the question that failed once more (Astra's review, 8)", async () => {
    const f = fake();
    const s = createAskSession(f.rpc, { newId: ids() });
    s.ask("Q1");
    f.pending("ai.ask").resolve({ status: "failed", turn: null, error: { kind: "rate_limit", message: "Busy" }, older: { kind: "none" } });
    await flush();
    expect(s.retry()).toBe(true);
    expect(f.calls.filter((c) => c.method === "ai.ask")[1]!.params).toMatchObject({ requestId: "r2", question: "Q1" });
    expect(s.retry()).toBe(false);
  });

  it("Try Again after a failed Search older mail searches older mail for that turn again, not the question anew (Astra's review, 8)", async () => {
    const f = fake({ "ai.askSources": {} });
    const s = createAskSession(f.rpc, { newId: ids(), timezone: () => "UTC" });
    s.ask("Q");
    f.pending("ai.ask").resolve(done(turn({ status: "not_found", sources: [] }), { older: { kind: "offer", since: 100 } }));
    await flush();
    s.searchOlder();
    f.pending("ai.askOlder").reject(new Error("Offline"));
    await flush();
    expect(s.state().error).toMatchObject({ question: "When is my flight?", message: "Offline", older: { conversationId: 9, turnId: 5 } });
    expect(s.retry()).toBe(true);
    expect(f.calls.filter((c) => c.method === "ai.askOlder")[1]!.params).toEqual({ requestId: "r3", conversationId: 9, turnId: 5, timezone: "UTC" });
    expect(f.calls.filter((c) => c.method === "ai.ask")).toHaveLength(1);
    expect(s.state().running).toMatchObject({ searchingOlder: true });
    // a stop while it searches older mail has no question to give back to the field
    s.stop();
    f.calls.filter((c) => c.method === "ai.askOlder")[1]!.reject(Object.assign(new Error("Cancelled"), { code: "CANCELLED" }));
    await flush();
    expect(s.state().notice).not.toHaveProperty("stopped");
  });

  it("a saved turn ups `saved`, so history asks again (Astra's review, 13)", async () => {
    const f = fake({ "ai.askSources": {} });
    const s = createAskSession(f.rpc, { newId: ids() });
    s.ask("Q");
    f.pending("ai.ask").resolve(done(turn()));
    await flush();
    expect(s.state().saved).toBe(1);
    s.ask("And then?");
    f.calls.filter((c) => c.method === "ai.ask")[1]!.resolve(done(turn({ id: 6 })));
    await flush();
    expect(s.state().saved).toBe(2);
  });

  it("a timeout cancels it on the backend too, so asking again never answers twice", async () => {
    const f = fake();
    const s = createAskSession(f.rpc, { newId: ids() });
    s.ask("Q");
    f.pending("ai.ask").reject(Object.assign(new Error("Timed out"), { code: "TIMEOUT" }));
    await flush();
    expect(f.pending("ai.cancel").params).toEqual({ requestId: "r1" });
    expect(s.state().error?.message).toBe("Timed out");
  });

  it("Search older mail asks for the last turn of the conversation, by its press only", async () => {
    const f = fake({ "ai.askSources": {} });
    const s = createAskSession(f.rpc, { newId: ids(), timezone: () => "UTC" });
    expect(s.searchOlder()).toBe(false);
    s.ask("Q");
    f.pending("ai.ask").resolve(done(turn({ status: "not_found", sources: [] }), { older: { kind: "offer", since: 100 } }));
    await flush();
    expect(s.state().older).toEqual({ kind: "offer", since: 100 });
    expect(s.searchOlder()).toBe(true);
    expect(f.pending("ai.askOlder").params).toEqual({ requestId: "r2", conversationId: 9, turnId: 5, timezone: "UTC" });
    expect(s.state().running).toMatchObject({ searchingOlder: true, question: "When is my flight?" });
    f.emit("aiAsk", { requestId: "r2", older: { done: 2, total: 5 } });
    expect(s.state().running?.older).toEqual({ done: 2, total: 5 });
    f.pending("ai.askOlder").resolve(done(turn({ id: 6 }), { olderFound: 0, olderPartial: true }));
    await flush();
    expect(s.state()).toMatchObject({ olderFound: 0, olderPartial: true });
  });

  it("a conversation deleted elsewhere leaves the page and history asks again; another's going changes nothing shown", async () => {
    const f = fake({ "ai.askConversation": { turns: [turn()], sources: {}, older: { kind: "none" } } });
    const s = createAskSession(f.rpc, { newId: ids() });
    expect(await s.open(9)).toBe("opened");
    expect(s.state().turns).toHaveLength(1);
    f.emit("aiAskGone", { conversationIds: [3] });
    expect(s.state()).toMatchObject({ conversationId: 9, gone: 1 });
    f.emit("aiAskGone", { conversationIds: [9] });
    expect(s.state()).toMatchObject({ conversationId: null, turns: [], gone: 2 });
    await s.open(9);
    f.emit("aiAskGone", { conversationIds: null });
    expect(s.state().conversationId).toBeNull();
  });

  it("opening one that's gone opens nothing; delete and its Undo go through the backend", async () => {
    const f = fake({ "ai.askConversation": null, "ai.askDelete": { ok: true }, "ai.askRestore": { ok: true } });
    const s = createAskSession(f.rpc, { newId: ids() });
    expect(await s.open(4)).toBe("gone");
    expect(s.state().conversationId).toBeNull();
    await s.remove(4);
    await s.restore(4);
    expect(s.state().gone).toBe(1);
  });

  it("nothing is asked while a saved conversation is read, so its turns never replace a follow-up (Astra's review, 3)", async () => {
    const f = fake({ "ai.askSources": {} });
    const s = createAskSession(f.rpc, { newId: ids() });
    s.ask("Q");
    f.pending("ai.ask").resolve(done(turn({ conversationId: 2 })));
    await flush();
    const opened = s.open(9);
    // what's shown stays while it's read, and nothing can be asked on it
    expect(s.state()).toMatchObject({ opening: true, conversationId: 2 });
    expect(s.ask("A follow-up")).toBe(false);
    expect(f.calls.filter((c) => c.method === "ai.ask")).toHaveLength(1);
    f.pending("ai.askConversation").resolve({ turns: [turn()], sources: {}, older: { kind: "none" } });
    expect(await opened).toBe("opened");
    expect(s.state()).toMatchObject({ opening: false, conversationId: 9 });
    expect(s.ask("A follow-up")).toBe(true);
    expect(f.calls.filter((c) => c.method === "ai.ask")[1]!.params).toMatchObject({ conversationId: 9 });
  });

  it("a conversation that can't be read, or went while it was read, leaves what's shown as it was and says which", async () => {
    const f = fake({ "ai.askSources": {} });
    const s = createAskSession(f.rpc, { newId: ids() });
    s.ask("Q");
    f.pending("ai.ask").resolve(done(turn({ conversationId: 2 })));
    await flush();
    const failing = s.open(9);
    f.pending("ai.askConversation").reject(new Error("Offline"));
    expect(await failing).toBe("failed");
    expect(s.state()).toMatchObject({ opening: false, conversationId: 2 });
    const going = s.open(7);
    f.emit("aiAskGone", { conversationIds: [7] });
    f.calls.filter((c) => c.method === "ai.askConversation")[1]!.resolve({ turns: [turn({ conversationId: 7 })], sources: {}, older: { kind: "none" } });
    expect(await going).toBe("gone");
    expect(s.state()).toMatchObject({ opening: false, conversationId: 2 });
    // one opened over another is the last's
    const first = s.open(3);
    const second = s.open(4);
    f.calls.filter((c) => c.method === "ai.askConversation")[3]!.resolve({ turns: [turn({ conversationId: 4 })], sources: {}, older: { kind: "none" } });
    f.calls.filter((c) => c.method === "ai.askConversation")[2]!.resolve({ turns: [turn({ conversationId: 3 })], sources: {}, older: { kind: "none" } });
    expect(await second).toBe("opened");
    expect(await first).toBe("left");
    expect(s.state().conversationId).toBe(4);
  });

  it("an answer to a question that was left (a new question, another mailbox) changes nothing", async () => {
    const f = fake();
    const s = createAskSession(f.rpc, { newId: ids() });
    s.ask("Q");
    s.reset();
    expect(f.pending("ai.cancel").params).toEqual({ requestId: "r1" });
    f.pending("ai.ask").resolve(done(turn()));
    await flush();
    expect(s.state().turns).toEqual([]);
    s.ask("Q again");
    s.dispose();
    expect(f.listening()).toBe(0);
    expect(s.ask("after")).toBe(false);
  });

  it("names each source once", () => {
    expect(sourcesOf(turn()).map((x) => x.messageId)).toEqual([1, 2]);
  });
});
