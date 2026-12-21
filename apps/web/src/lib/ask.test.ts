// @vitest-environment jsdom
/** Plan 141: what the renderer keeps of a conversation, and what ends it. The whole of it, in a page, is in e2e/ask.spec.ts. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AskSourceRef, AskTaskHandoff, AskTurn } from "@terno/core";
import type { AiSettings } from "@terno/core/rpc";

const rpc = vi.hoisted(() => {
  (globalThis as unknown as { matchMedia: unknown }).matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  return { calls: [] as { method: string; params: unknown }[], events: new Map<string, (payload: unknown) => void>(), answer: new Map<string, unknown>(), fail: new Map<string, unknown>() };
});
vi.mock("~/rpc/connection", () => ({
  client: {
    call: (method: string, params: unknown) => {
      rpc.calls.push({ method, params });
      if (rpc.fail.has(method)) return Promise.reject(rpc.fail.get(method));
      return Promise.resolve(rpc.answer.has(method) ? rpc.answer.get(method) : { ok: true });
    },
    on: (event: string, listener: (payload: unknown) => void) => {
      rpc.events.set(event, listener);
      return () => {};
    },
  },
}));
const opened = vi.hoisted(() => ({ threads: [] as number[] }));
vi.mock("~/lib/page", () => ({ openThread: (id: number) => opened.threads.push(id), readerShown: () => true, listLayout: () => false }));

const { answerChoice, askConfigChanged, askQuestion, installAsk, keepAskPlace, newQuestion, openConversation, openSource, returning, searchOlder, startOver, useAsk, useDefaultReview } = await import("./ask");
const { askReady } = await import("./ai");
installAsk();

const source: AskSourceRef = { messageId: 5, threadId: 2, accountId: 1, fromName: "Ana", fromEmail: "a@x.test", subject: "S", date: 1 };
const turn = { id: 1, conversationId: 7, question: "q", answer: "a [1]", status: "answered", sources: [source], queries: [], kind: "question", model: "m", provider: "p", createdAt: 1, checks: { unlinked: false, unsupported: [] } } as AskTurn;
const showing = (over = {}) => useAsk.setState({ conversationId: 7, turns: [turn], sources: { 5: { state: "ok", threadId: 2 } }, running: null, armedSource: null, noProvider: false, usedAt: Date.now(), ...over });
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  rpc.calls.length = 0;
  rpc.answer.clear();
  rpc.fail.clear();
  opened.threads.length = 0;
});

describe("what's shown goes when what it quotes goes", () => {
  it("another window's delete, a clear, or the account's removal ends the conversation here", () => {
    showing();
    rpc.events.get("aiAskGone")!({ conversationIds: [99] });
    expect(useAsk.getState().turns).toHaveLength(1);
    rpc.events.get("aiAskGone")!({ conversationIds: [7] });
    expect(useAsk.getState().turns).toEqual([]);
    showing();
    rpc.events.get("aiAskGone")!({ conversationIds: null });
    expect(useAsk.getState().conversationId).toBeNull();
  });

  it("coming back reads it again: gone is gone, and what's there is as it is now", async () => {
    showing();
    rpc.answer.set("ai.askConversation", { turns: [turn], sources: { 5: { state: "trash", threadId: 2 } }, older: { kind: "offer", since: 1 } });
    returning();
    await flush();
    expect(useAsk.getState().sources[5]).toEqual({ state: "trash", threadId: 2 });
    expect(useAsk.getState().older.kind).toBe("offer");
    rpc.answer.set("ai.askConversation", null);
    returning();
    await flush();
    expect(useAsk.getState().conversationId).toBeNull();
  });
});

describe("a read that was under way when something went", () => {
  it("opening from the history doesn't bring back what was cleared meanwhile", async () => {
    showing({ conversationId: null, turns: [] });
    let answer!: (v: unknown) => void;
    rpc.answer.set("ai.askConversation", new Promise((r) => (answer = r)));
    const opening = openConversation(7);
    rpc.events.get("aiAskGone")!({ conversationIds: null });
    answer({ turns: [turn], sources: {}, older: { kind: "none" } });
    expect(await opening).toBe(false);
    expect(useAsk.getState().turns).toEqual([]);
  });
});

describe("a source opens as it is now", () => {
  it("in the thread it's in now, asked at the moment: a merge in another window counts", async () => {
    showing({ sources: { 5: { state: "ok", threadId: 2 } } });
    rpc.answer.set("ai.askSources", { 5: { state: "ok", threadId: 44 } });
    await openSource(source);
    expect(opened.threads).toEqual([44]);
  });

  it("moved to Spam in another window since it was shown: the first click only says so", async () => {
    showing({ sources: { 5: { state: "ok", threadId: 2 } } });
    rpc.answer.set("ai.askSources", { 5: { state: "spam", threadId: 2 } });
    await openSource(source);
    expect(opened.threads).toEqual([]);
    expect(useAsk.getState().armedSource).toBe(5);
  });

  it("one in Spam or Trash needs asking twice, however it's asked; one that's gone never opens", async () => {
    showing();
    rpc.answer.set("ai.askSources", { 5: { state: "spam", threadId: 2 } });
    await openSource(source);
    expect(opened.threads).toEqual([]);
    expect(useAsk.getState().armedSource).toBe(5);
    await openSource(source);
    expect(opened.threads).toEqual([2]);
    showing();
    rpc.answer.set("ai.askSources", { 5: { state: "gone" } });
    await openSource(source);
    expect(opened.threads).toEqual([2]);
  });
});

describe("where a question can go", () => {
  const ai = (over: Partial<AiSettings>) => ({ provider: "none", model: "", keys: {}, hasKey: false, keyConfirmed: false, local: false, ...over }) as unknown as AiSettings;

  it("by plan 168's routing: either key on Claude or OpenAI, a model on a local server; an old task choice counts for nothing", () => {
    expect(askReady(ai({}))).toBe(false);
    expect(askReady(ai({ tasks: { ask: { provider: "ollama", model: "m" } } } as Partial<AiSettings>))).toBe(false);
    expect(askReady(ai({ provider: "anthropic", keys: { openai: { hasKey: true, keyHint: null } } }))).toBe(true);
    expect(askReady(ai({ provider: "ollama", model: "m" }))).toBe(true);
  });

  it("a key added lifts what said it had nowhere to go", () => {
    showing({ noProvider: true });
    askConfigChanged();
    expect(useAsk.getState().noProvider).toBe(false);
  });

  it("a question goes as asked, with nothing to agree to first (plan 131: no per-use consent)", () => {
    useAsk.setState({ running: null, conversationId: null, turns: [] });
    askQuestion("q");
    expect(rpc.calls.find((c) => c.method === "ai.ask")!.params).not.toHaveProperty("acknowledge");
  });
});

describe("a command in a space (plan 446 §3.7)", () => {
  it("its preview is asked for in the window's space, and in every account with none", async () => {
    const { getApp, setApp } = await import("~/state/app");
    const was = getApp();
    rpc.answer.set("ai.ask", { status: "command" });
    rpc.answer.set("ai.actionStart", { status: "refused" });
    const command = async () => {
      rpc.calls.length = 0;
      useAsk.setState({ running: null, conversationId: null, turns: [] });
      askQuestion("Archive the invoices");
      await vi.waitFor(() => expect(rpc.calls.some((c) => c.method === "ai.actionStart")).toBe(true));
      return rpc.calls.find((c) => c.method === "ai.actionStart")!.params;
    };
    try {
      setApp({ accounts: [{ id: 1 }, { id: 2 }, { id: 3 }] as never, settings: { ...was.settings, useSpaces: true } as never, spaces: [{ id: "w", name: "Work", accounts: [2, 1] }], spaceId: "w" });
      expect(await command()).toMatchObject({ accounts: [1, 2] });
      setApp({ spaceId: null });
      expect(await command()).not.toHaveProperty("accounts");
    } finally {
      setApp({ accounts: was.accounts, settings: was.settings, spaces: was.spaces, spaceId: was.spaceId });
    }
  });
});

describe("a space's Search older mail (plan 382; plan 453's critique)", () => {
  it("searches only the space's accounts, as its question did", async () => {
    const { getApp, setApp } = await import("~/state/app");
    const was = getApp();
    rpc.answer.set("ai.askOlder", new Promise(() => {}));
    try {
      setApp({ accounts: [{ id: 1 }, { id: 2 }, { id: 3 }] as never, settings: { ...was.settings, useSpaces: true } as never, spaces: [{ id: "w", name: "Work", accounts: [2, 1] }], spaceId: "w" });
      showing();
      searchOlder();
      expect(rpc.calls.find((c) => c.method === "ai.askOlder")!.params).toMatchObject({ accounts: [1, 2] });
      rpc.calls.length = 0;
      setApp({ spaceId: null });
      showing();
      searchOlder();
      expect(rpc.calls.find((c) => c.method === "ai.askOlder")!.params).not.toHaveProperty("accounts");
    } finally {
      setApp({ accounts: was.accounts, settings: was.settings, spaces: was.spaces, spaceId: was.spaceId });
      useAsk.setState({ running: null });
    }
  });
});

describe("a task's landing while Ask isn't showing (plan 446, Codex review)", () => {
  it("waits as a row in Ask, never closing or covering the page or dialog the user is on", async () => {
    const { setApp } = await import("~/state/app");
    const { setPalettePage } = await import("~/lib/palette-open");
    const handoff = { mode: "new", accountId: 1, to: [{ name: "Sam", email: "s@x.test" }], sourceMessageId: null, threadId: null, instruction: "hi", sendAt: null, referenceMessageIds: [], accounts: null };
    const land = async (answer: unknown) => {
      useAsk.setState({ running: null, readyDraft: null, conversationId: null, turns: [] });
      rpc.answer.set("ai.ask", answer);
      askQuestion("write to Sam saying hi");
      await vi.waitFor(() => expect(useAsk.getState().running).toBeNull());
    };
    try {
      // the palette is open, on another of its pages
      setApp({ dialog: "palette" });
      setPalettePage("root");
      await land({ status: "pickReminder", threadId: 4, at: null });
      expect(useAsk.getState().readyDraft).toEqual({ question: "write to Sam saying hi", remind: { threadId: 4, at: null } });
      await land({ status: "handoff", handoff });
      expect(useAsk.getState().readyDraft).toMatchObject({ handoff });
      await land({ status: "reminded", reminded: { reminder: { threadId: 4, dueAt: Date.now() + 3_600_000, kind: "always" }, subject: "Game tickets" } });
      expect((await import("~/state/app")).getApp().dialog).toBe("palette");
      // ask446-r01: its snack names the email, as nothing else on screen does; r02: its Undo says the reminder went
      const { useSnack, runUndo } = await import("./snack");
      const set = useSnack.getState().current!;
      expect(set.message).toMatch(/^I'll remind you about “Game tickets” /);
      await runUndo(set.action!.undo!);
      await vi.waitFor(() => expect(useSnack.getState().current?.message).toBe("Reminder removed"));
      // r03: and whose email, as subjects repeat
      await land({ status: "reminded", reminded: { reminder: { threadId: 5, dueAt: Date.now() + 3_600_000, kind: "always" }, subject: "Game tickets", from: "Lucas Kim" } });
      expect(useSnack.getState().current!.message).toMatch(/^I'll remind you about “Game tickets” from Lucas Kim /);
      expect(rpc.calls.some((c) => c.method === "reminders.restore")).toBe(true);
      // a decline is the task's: Ask keeps it in the request's frame (`task`), as its question back
      await land({ status: "unsupported", reason: "several" });
      expect(useAsk.getState().notice).toEqual({ question: "write to Sam saying hi", text: "I can write to one person at a time for now. Ask again with one name.", task: true, edit: true });
    } finally {
      setApp({ dialog: null });
    }
  });

  it("a waiting reply whose email went to Spam meanwhile opens nothing, and says so (Codex review, round 2)", async () => {
    const { openReady } = await import("./ask");
    const handoff = { mode: "reply", accountId: 1, to: [{ name: "Ana", email: "a@x.test" }], sourceMessageId: 9, threadId: 3, instruction: "yes", sendAt: null, referenceMessageIds: [], accounts: null } satisfies AskTaskHandoff;
    rpc.answer.set("ai.askSources", { 9: { state: "spam", threadId: 3 } });
    openReady({ question: "reply yes", handoff });
    await vi.waitFor(() => expect(useAsk.getState().notice).toMatchObject({ question: "reply yes", text: "That conversation is no longer here, so nothing was set." }));
    expect(rpc.calls.map((c) => c.method)).not.toContain("ai.compose");
  });
});

describe("a new question from the header (plan 270)", () => {
  it("starts the page again: New question ups `started`, so what was typed under the last one goes with it", () => {
    showing();
    const was = useAsk.getState().started;
    newQuestion();
    expect(useAsk.getState().started).toBe(was + 1);
    expect(useAsk.getState().conversationId).toBeNull();
  });

  it("stops the answer still coming, asks the new one on no conversation, and the old one's late answer changes nothing", async () => {
    let finish!: (r: unknown) => void;
    rpc.answer.set("ai.ask", new Promise((r) => (finish = r)));
    showing();
    askQuestion("old");
    const old = useAsk.getState().running!.requestId;
    rpc.answer.set("ai.ask", new Promise(() => {}));
    startOver("  new  ");
    expect(rpc.calls.find((c) => c.method === "ai.cancel")!.params).toEqual({ requestId: old });
    const asks = rpc.calls.filter((c) => c.method === "ai.ask").map((c) => c.params as { question: string; conversationId?: number });
    expect(asks.at(-1)).toEqual(expect.objectContaining({ question: "new" }));
    expect(asks.at(-1)).not.toHaveProperty("conversationId");
    finish({ status: "done", turn: { ...turn, question: "old" }, older: { kind: "none" }, incomplete: false });
    rpc.events.get("aiAsk")!({ requestId: old, text: "late" });
    await flush();
    expect(useAsk.getState().running?.question).toBe("new");
    expect(useAsk.getState().running?.text).toBe("");
    expect(useAsk.getState().turns).toEqual([]);
  });

  it("opening another conversation is another page: `started` ups, so the last one's typed words stay with it (Codex review)", async () => {
    showing();
    const was = useAsk.getState().started;
    rpc.answer.set("ai.askConversation", { turns: [turn], sources: {}, older: { kind: "none" } });
    expect(await openConversation(7)).toBe(true);
    expect(useAsk.getState().started).toBe(was + 1);
  });

  it("asks nothing, and keeps what shows, for empty words or more than a question may hold", () => {
    showing();
    startOver("   ");
    startOver("x".repeat(1001));
    expect(rpc.calls.filter((c) => c.method === "ai.ask")).toEqual([]);
    expect(useAsk.getState().conversationId).toBe(7);
  });
});

describe("a task's progress (plan 446, ask446-r02)", () => {
  it("keeps the steps it went through as a trail, the one underway apart; a repeat isn't a step", () => {
    useAsk.setState({ running: { requestId: "r1", question: "reply to Isla about sprint planning", text: "", chunks: [], older: null, searchingOlder: false } });
    const ev = rpc.events.get("aiAsk")!;
    ev({ requestId: "r1", phase: "understanding" });
    ev({ requestId: "r1", phase: "understanding" });
    ev({ requestId: "r1", phase: "searchingMail", labelSpan: { start: 20, end: 35 } });
    ev({ requestId: "r1", phase: "readingMail" });
    expect(useAsk.getState().running).toMatchObject({
      step: { phase: "readingMail", words: null },
      done: [{ phase: "understanding", words: null }, { phase: "searchingMail", words: "sprint planning" }],
    });
    useAsk.setState({ running: null });
  });

  it("a task stopped on its way stays the task's, and says nothing was done; a question stopped is as before", async () => {
    const cancelled = { code: "CANCELLED", message: "stopped" };
    rpc.fail.set("ai.ask", cancelled);
    try {
      useAsk.setState({ running: null, notice: null, conversationId: null, turns: [] });
      askQuestion("write to Sam saying hi");
      const { requestId } = useAsk.getState().running!;
      rpc.events.get("aiAsk")!({ requestId, phase: "understanding" });
      await vi.waitFor(() => expect(useAsk.getState().running).toBeNull());
      expect(useAsk.getState().notice).toEqual({ question: "write to Sam saying hi", text: "Stopped. Nothing was written or set. Press Return to ask again.", task: true });
      askQuestion("when is the dentist?");
      await vi.waitFor(() => expect(useAsk.getState().running).toBeNull());
      expect(useAsk.getState().notice).toEqual({ question: "when is the dentist?", text: "Stopped before an answer. Press Return to ask again." });
    } finally {
      rpc.fail.delete("ai.ask");
    }
  });
});

describe("a task's choices made stay with it (plan 446, ask446-r03)", () => {
  it("each pick joins a trail the next question and steps show, an address typed as one", async () => {
    const person = { kind: "person", label: "isla", suggested: false, allowEmail: true, token: "t1", options: [{ id: "o1", title: "Isla Shah", detail: "isla@acme.example" }] } as const;
    const from = { kind: "from", label: null, suggested: false, allowEmail: false, token: "t2", options: [{ id: "o1", title: "Acme Studio", detail: "me@acme.example", accountId: 1 }] } as const;
    useAsk.setState({ running: null, notice: null, choice: { question: "write to isla saying hi", choice: { ...person, options: [...person.options] } } });
    rpc.answer.set("ai.askChoose", { status: "choice", choice: from });
    answerChoice({ optionId: "o1" });
    expect(useAsk.getState().running?.done).toEqual([{ picked: "To Isla Shah · isla@acme.example" }]);
    // a step it went through joins the trail the next question shows (r04: questions wiped the steps)
    rpc.events.get("aiAsk")!({ requestId: useAsk.getState().running!.requestId, phase: "checkingAccount" });
    await vi.waitFor(() => expect(useAsk.getState().choice?.choice.kind).toBe("from"));
    expect(useAsk.getState().choice?.done).toEqual([{ picked: "To Isla Shah · isla@acme.example" }, { phase: "checkingAccount", words: null }]);
    rpc.answer.set("ai.askChoose", { status: "choice", choice: { ...person, token: "t3" } });
    answerChoice({ optionId: "o1" });
    expect(useAsk.getState().running?.done).toEqual([{ picked: "To Isla Shah · isla@acme.example" }, { phase: "checkingAccount", words: null }, { picked: "From Acme Studio" }]);
    await vi.waitFor(() => expect(useAsk.getState().choice?.choice.token).toBe("t3"));
    // r05: a step that found nobody isn't ticked as done under the question for their address
    rpc.answer.set("ai.askChoose", { status: "choice", choice: { ...person, token: "t4", options: [] } });
    useAsk.setState({ running: null, choice: { question: "write to isla saying hi", choice: { ...person, token: "t3a", options: [...person.options] } } });
    answerChoice({ optionId: "o1" });
    rpc.events.get("aiAsk")!({ requestId: useAsk.getState().running!.requestId, phase: "lookingUp" });
    await vi.waitFor(() => expect(useAsk.getState().choice?.choice.token).toBe("t4"));
    expect(useAsk.getState().choice?.done).toEqual([{ picked: "To Isla Shah · isla@acme.example" }]);
    answerChoice({ email: " new@person.example " });
    expect(useAsk.getState().running?.done?.at(-1)).toEqual({ picked: "To new@person.example" });
    useAsk.setState({ running: null, choice: null });
  });
});

describe("a long reading says how much it reads (plan 369)", () => {
  it("the real listener keeps a reading count for the question underway, and none from another", () => {
    useAsk.setState({ running: { requestId: "r1", question: "q", text: "", chunks: [], older: null, searchingOlder: false } });
    rpc.events.get("aiAsk")!({ requestId: "other", reading: 9 });
    expect(useAsk.getState().running!.reading).toBeUndefined();
    rpc.events.get("aiAsk")!({ requestId: "r1", reading: 214 });
    expect(useAsk.getState().running!.reading).toBe(214);
    // the answer's words arrive over it, and the count stays what it was
    rpc.events.get("aiAsk")!({ requestId: "r1", text: "You paid" });
    expect(useAsk.getState().running).toMatchObject({ text: "You paid", reading: 214 });
    for (const text of [" [1]", " on", " May", " 1", " by", " bank", " transfer"]) rpc.events.get("aiAsk")!({ requestId: "r1", text });
    const { chunks, text } = useAsk.getState().running!;
    expect(chunks).toHaveLength(6);
    expect(text.slice(0, chunks[0]!.offset)).toBe("You paid [1]");
    for (const piece of chunks) expect(text.startsWith(piece.text, piece.offset)).toBe(true);
    useAsk.setState({ running: null });
  });

  it("a question the page gave up waiting for is stopped where it runs, so nothing answers it twice (Codex review)", async () => {
    newQuestion();
    rpc.fail.set("ai.ask", { code: "TIMEOUT", message: "Timed out" });
    askQuestion("how many receipts?");
    await flush();
    const asked = rpc.calls.find((c) => c.method === "ai.ask")!.params as { requestId: string };
    expect(rpc.calls.find((c) => c.method === "ai.cancel")?.params).toEqual({ requestId: asked.requestId });
    expect(useAsk.getState().running).toBeNull();
  });
});

it("intercepts calendar settings before any AI call or conversation reset", () => {
  newQuestion();
  const before = useAsk.getState();
  const count = rpc.calls.length;
  expect(askQuestion("set default event duration to 75 minutes")).toBe(false);
  expect(useDefaultReview.getState().request).toEqual({ field: "duration", value: 75 });
  expect(askQuestion("always remind me 25 hours before all my events")).toBe(false);
  expect(useDefaultReview.getState().request).toEqual({ invalid: "reminder" });
  expect(startOver("start the week on Friday")).toBe(false);
  expect(useDefaultReview.getState().request).toEqual({ invalid: "weekStart" });
  expect(useAsk.getState()).toBe(before);
  expect(rpc.calls).toHaveLength(count);
  useDefaultReview.setState({ request: null });
});

it("a late preference save cannot erase a new follow-up in the same conversation", () => {
  showing();
  const command = "Start my week on Monday";
  const clear = vi.fn();
  keepAskPlace(7, { followUp: command });
  expect(askQuestion(command, clear)).toBe(false);
  const saved = useDefaultReview.getState().confirmed!;
  useDefaultReview.setState({ request: null, confirmed: undefined });
  keepAskPlace(7, { followUp: "What else is due?" });
  saved();
  expect(clear).not.toHaveBeenCalled();
});
