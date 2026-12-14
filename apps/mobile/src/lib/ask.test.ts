import { createAskSession, type AskState } from "@terno/client/ask-session";
import type { RpcLike } from "@terno/client/rpc";
import type { AskTurn } from "@terno/core";
import { describe, expect, it, vi } from "vitest";
import { askedAt, askItems, askSession, clearAsk, followUpKey, footerRoom, lastQuestionAt, leftConversation, lookingSaid, openedFromPast, openPast, pastOpens, refill, sameItem, tapSource, toEndShown } from "./ask";

const client = () => {
  const offs = vi.fn();
  return { rpc: { call: vi.fn(() => new Promise(() => {})), on: vi.fn(() => offs) } as unknown as RpcLike, offs };
};

describe("the phone's Ask conversation (plan 380 §6)", () => {
  it("is made when Ask first opens and kept while the mailbox is open; another mailbox lets it go", () => {
    const a = client();
    expect(a.rpc.on).not.toHaveBeenCalled();
    const first = askSession(a.rpc);
    expect(askSession(a.rpc)).toBe(first);
    first.ask("When is my flight?");
    expect(first.state().running).not.toBeNull();
    // the sample mail opened (its own connection): the last one's conversation, stream and events go
    const b = client();
    const next = askSession(b.rpc);
    expect(next).not.toBe(first);
    expect(next.state().running).toBeNull();
    expect(a.offs).toHaveBeenCalledTimes(2);
    expect(a.rpc.call).toHaveBeenCalledWith("ai.cancel", { requestId: expect.any(String) });
    clearAsk();
    expect(b.offs).toHaveBeenCalledTimes(2);
    expect(askSession(b.rpc)).not.toBe(next);
    clearAsk();
  });

  it("is the space's: asks in its accounts, and another space starts its own (plan 382, Astra's review, 2)", () => {
    const a = client();
    const inSpace = askSession(a.rpc, [2, 3]);
    expect(askSession(a.rpc, [2, 3])).toBe(inSpace);
    inSpace.ask("When is my flight?");
    expect(a.rpc.call).toHaveBeenCalledWith("ai.ask", expect.objectContaining({ accounts: [2, 3] }));
    const all = askSession(a.rpc);
    expect(all).not.toBe(inSpace);
    expect(all.state().running).toBeNull();
    expect(a.rpc.call).toHaveBeenCalledWith("ai.cancel", { requestId: expect.any(String) });
    clearAsk();
  });
});

describe("Ask's page (design 07)", () => {
  const source = (messageId: number) => ({ messageId, threadId: messageId * 10, accountId: 1, fromName: "TAP", fromEmail: "tap@x.test", subject: "Booking", date: 1 });
  const turn = (o: Partial<AskTurn> = {}): AskTurn => ({ id: 5, conversationId: 9, kind: "question", question: "When is my flight?", answer: "Monday [1].", status: "answered", sources: [source(1), source(2), source(1)], queries: [], model: "demo", provider: "demo", createdAt: 1, checks: { unlinked: false, unsupported: [] }, ...o });
  const base: AskState = { conversationId: 9, turns: [], sources: {}, running: null, opening: false, error: null, notice: null, older: { kind: "none" }, incomplete: false, olderFound: null, olderPartial: false, gone: 0, saved: 0 };
  const kinds = (s: AskState) => askItems(s).map((i) => i.kind);

  it("your question, the answer, then its sources numbered once each as cited", () => {
    const items = askItems({ ...base, turns: [turn()], sources: { 2: { state: "trash", threadId: 20 } } });
    expect(items.map((i) => i.kind)).toEqual(["question", "answer", "source", "source"]);
    expect(items[0]).toEqual({ kind: "question", key: "q5", text: "When is my flight?" });
    expect(items.filter((i) => i.kind === "source").map((i) => (i.kind === "source" ? [i.n, i.source.messageId, i.view?.state] : null))).toEqual([
      [1, 1, undefined],
      [2, 2, "trash"],
    ]);
  });

  it("a follow-up heads its own answer while it streams; Search older mail streams under the last question", () => {
    const running = { requestId: "r2", question: "And the hotel?", text: "", chunks: [], searchingOlder: false, older: null, reading: null };
    expect(kinds({ ...base, turns: [turn()], running })).toEqual(["question", "answer", "source", "source", "question", "running"]);
    expect(kinds({ ...base, turns: [turn()], running: { ...running, searchingOlder: true } }).slice(-2)).toEqual(["source", "running"]);
    expect(lookingSaid(running)).toBe("Looking through your mail…");
    expect(lookingSaid({ ...running, reading: 12 })).toBe("Reading 12 emails…");
    expect(lookingSaid({ ...running, searchingOlder: true, older: { done: 2, total: 5 } })).toBe("Looking in older mail… 2 of 5");
  });

  it("finds the follow-up just sent by its request, its question over the running answer, and nothing once it's answered (plan 400, Astra's review, 22)", () => {
    const running = { requestId: "r2", question: "And the hotel?", text: "The", chunks: ["The"], searchingOlder: false, older: null, reading: null };
    const items = askItems({ ...base, turns: [turn()], running });
    expect(askedAt(items, "r2")).toBe(4);
    expect(items[4]).toMatchObject({ kind: "question", text: "And the hotel?" });
    // another request's, Search older mail's (no question of its own) and the answered page's: nothing to bring in
    expect(askedAt(items, "r1")).toBeNull();
    expect(askedAt(askItems({ ...base, turns: [turn()], running: { ...running, searchingOlder: true } }), "r2")).toBeNull();
    expect(askedAt(askItems({ ...base, turns: [turn(), turn({ id: 6, question: "And the hotel?" })] }), "r2")).toBeNull();
  });

  it("nothing found says so on this phone, with how far back it goes, and offers older mail by its press", () => {
    const items = askItems({ ...base, turns: [turn({ answer: null, status: "not_found", sources: [] })], older: { kind: "offer", since: new Date(2026, 0, 5).getTime() } });
    expect(items.map((i) => i.kind)).toEqual(["question", "status", "older"]);
    expect(items[1]).toMatchObject({ text: expect.stringMatching(/^Nothing in your mail on this phone answers this\. It goes back to /) });
    // words of its own (what it did find): where it looked, never "nothing answers" under them (plan 438)
    expect(askItems({ ...base, turns: [turn({ answer: "Bernadette asks for your flight.", status: "not_found", sources: [] })], older: { kind: "offer", since: new Date(2026, 0, 5).getTime() } })[2]).toMatchObject({ text: expect.stringMatching(/^Searched the mail on this phone back to /) });
    expect(kinds({ ...base, turns: [turn()], olderFound: 0, olderPartial: true, incomplete: true, older: { kind: "offline", since: 1 } })).toEqual(["question", "answer", "source", "source", "status", "status", "status", "status"]);
  });

  it("offers older mail only where it can help: nothing found or mail still coming, never under an answer (plan 438)", () => {
    const offer = { kind: "offer" as const, since: 1 };
    expect(kinds({ ...base, turns: [turn()], older: offer })).toEqual(["question", "answer", "source", "source"]);
    expect(kinds({ ...base, turns: [turn()], older: { kind: "offline", since: 1 } })).not.toContain("status");
    expect(kinds({ ...base, turns: [turn()], incomplete: true, older: offer }).slice(-2)).toEqual(["status", "older"]);
    expect(kinds({ ...base, turns: [turn({ status: "not_found" })], older: offer }).at(-1)).toBe("older");
  });

  it("an answer stopped part-way says Stopped on its own line; one stopped before a word, as a row (plan 438)", () => {
    expect(kinds({ ...base, turns: [turn({ status: "stopped" })] })).toEqual(["question", "answer", "source", "source"]);
    expect(askItems({ ...base, turns: [turn({ status: "stopped", answer: null, sources: [] })] })[1]).toMatchObject({ kind: "status", text: "Stopped." });
  });

  it("rows streamed past are the same rows: only the answer streaming draws again (plan 438)", () => {
    const running = { requestId: "r2", question: "And the hotel?", text: "The", chunks: [], searchingOlder: false, older: null, reading: null };
    const was = askItems({ ...base, turns: [turn()], running });
    const now = askItems({ ...base, turns: was.length ? [was[1]!.kind === "answer" ? was[1]!.turn : turn()] : [], running: { ...running, text: "The hotel" } });
    expect(now.map((item, i) => sameItem(was[i]!, item))).toEqual([true, true, true, true, true, false]);
    // a source moved to Trash meanwhile draws again
    const trashed = askItems({ ...base, turns: [turn()], sources: { 2: { state: "trash", threadId: 20 } } });
    expect(sameItem(askItems({ ...base, turns: [turn()] })[3]!, trashed[3]!)).toBe(false);
  });

  it("the way to the end shows past 64 pt below and goes within 24, never flickering at its edge (plan 438)", () => {
    expect(toEndShown(false, 50)).toBe(false);
    expect(toEndShown(false, 80)).toBe(true);
    expect(toEndShown(true, 50)).toBe(true);
    expect(toEndShown(true, 20)).toBe(false);
  });

  it("the last question, for a reopened conversation, and the room under the last turn (plan 438)", () => {
    expect(lastQuestionAt(askItems(base))).toBeNull();
    expect(lastQuestionAt(askItems({ ...base, turns: [turn(), turn({ id: 6, question: "And the hotel?" })] }))).toBe(4);
    // a follow-up's row has 28 pt over its bubble, 12 kept under the bar: the scroll skips 16 of it
    expect(footerRoom(800, 16, 400)).toBe(416);
    expect(footerRoom(800, 16, 960)).toBe(0);
  });

  it("a conversation left, never a first answer's new id (Astra's code review, 3 and 4)", async () => {
    const at = (conversationId: number | null, opens = 0) => ({ conversationId, opens });
    // the first question's answer saved: the follow-up typed meanwhile stays
    expect(leftConversation(at(null), at(9))).toBe(false);
    // New Question, or the one shown deleted
    expect(leftConversation(at(9), at(null))).toBe(true);
    // another (or the same) opened from the past ones, seen or not while the page was under them
    expect(leftConversation(at(9), at(9, 1))).toBe(true);
    expect(leftConversation(at(null), at(4, 1))).toBe(true);
    // opened: its last question goes to the top once it's on the page, the one shown reopened too; nothing else does
    const now = (opens: number, opening = false, turns = [turn()]) => ({ opens, opening, turns });
    expect(openedFromPast(0, now(1))).toBe(true);
    expect(openedFromPast(0, now(1, true))).toBe(false);
    expect(openedFromPast(1, now(1))).toBe(false);
    expect(openedFromPast(0, now(1, false, []))).toBe(false);
    // counted per session, as each opening starts
    const rpc = { call: vi.fn(async () => ({ turns: [], sources: {}, older: { kind: "none" } })), on: () => () => {} } as unknown as RpcLike;
    const one = createAskSession(rpc);
    const other = createAskSession(rpc);
    const opened = openPast(one, 3);
    expect([pastOpens(one), pastOpens(other)]).toEqual([1, 0]);
    await opened;
  });

  it("a failure offers Try Again; a notice (stopped, a command) says why", () => {
    expect(askItems({ ...base, conversationId: null, error: { question: "Q", message: "Busy.", kind: undefined } })).toEqual([{ kind: "status", key: "error", text: "Busy.", retry: true }]);
    expect(askItems({ ...base, conversationId: null, notice: { question: "Archive all", text: "Questions only." } })).toEqual([{ kind: "status", key: "notice", text: "Questions only." }]);
  });

  it("says each value the answer gives that isn't in its messages, under the answer (Astra's review, 2)", () => {
    const items = askItems({ ...base, turns: [turn({ checks: { unlinked: false, unsupported: ["€480", "14 March"] } })] });
    expect(items.map((i) => i.kind)).toEqual(["question", "answer", "check", "check", "source", "source"]);
    expect(items.filter((i) => i.kind === "check").map((i) => (i.kind === "check" ? i.text : null))).toEqual(["Check: €480 isn’t in these messages.", "Check: 14 March isn’t in these messages."]);
  });

  it("a question stopped before its first word goes back in the field, unless something else was typed (Astra's review, 12)", () => {
    const stopped = { question: "When is my flight?", text: "Stopped.", stopped: true as const };
    expect(refill("", stopped)).toBe("When is my flight?");
    expect(refill("  ", stopped)).toBe("When is my flight?");
    expect(refill("And the hotel?", stopped)).toBe("And the hotel?");
    expect(refill("", { question: "Archive all", text: "Questions only." })).toBe("");
    expect(refill("", null)).toBe("");
  });
});

describe("a source tapped (Astra's review, 5)", () => {
  const ref = (messageId: number) => ({ messageId, threadId: messageId * 10 });
  const session = (views: Record<number, unknown>) => {
    const rpc = { call: vi.fn(async (method: string) => (method === "ai.askSources" ? views : null)), on: () => () => {} } as unknown as RpcLike;
    return { rpc, s: createAskSession(rpc) };
  };

  it("opens at its message in the thread it's in now, asked of the backend as it's tapped", async () => {
    const { rpc, s } = session({ 1: { state: "ok", threadId: 77 } });
    expect(await tapSource(s, ref(1))).toEqual({ kind: "open", threadId: 77, messageId: 1 });
    expect(rpc.call).toHaveBeenCalledWith("ai.askSources", { messageIds: [1] });
    expect(s.state().sources[1]).toEqual({ state: "ok", threadId: 77 });
  });

  it("one now in Spam or Trash says so, and opens on the next tap; one gone opens nothing", async () => {
    const { s } = session({ 1: { state: "spam", threadId: 10 }, 2: { state: "trash", threadId: 20 }, 3: { state: "gone" } });
    expect(await tapSource(s, ref(1))).toEqual({ kind: "confirm", text: "This email is now in Spam. Tap it again to open it." });
    // another source tapped between disarms the first
    expect(await tapSource(s, ref(2))).toMatchObject({ kind: "confirm", text: expect.stringMatching(/in Trash/) });
    expect(await tapSource(s, ref(2))).toEqual({ kind: "open", threadId: 20, messageId: 2 });
    expect(await tapSource(s, ref(1))).toMatchObject({ kind: "confirm" });
    expect(await tapSource(s, ref(3))).toEqual({ kind: "none" });
  });

  it("where it was known is used when the backend can't be asked", async () => {
    const rpc = { call: vi.fn(async () => Promise.reject(new Error("Offline"))), on: () => () => {} } as unknown as RpcLike;
    expect(await tapSource(createAskSession(rpc), ref(4))).toEqual({ kind: "open", threadId: 40, messageId: 4 });
  });
});

describe("plan 431 (Astra's code review, 4): the question field belongs to its session and conversation", () => {
  it("New Question, another conversation, or another Space's Ask is a field of its own; the same one keeps it", () => {
    const work = {};
    const home = {};
    expect(followUpKey(work, 7)).toBe(followUpKey(work, 7));
    // New Question, or another opened from the past questions: the page's next visit
    expect(followUpKey(work, 8)).not.toBe(followUpKey(work, 7));
    // another Space's Ask: its own session
    expect(followUpKey(home, 7)).not.toBe(followUpKey(work, 7));
  });
});

describe("Ask's tasks on the page (plan 448)", () => {
  const base: AskState = { conversationId: null, turns: [], sources: {}, running: null, opening: false, error: null, notice: null, choice: null, landing: null, older: { kind: "none" }, incomplete: false, olderFound: null, olderPartial: false, gone: 0, saved: 0 };
  const choice = { kind: "person" as const, label: "sam", suggested: true, options: [{ id: "a", title: "Sam Estrein", detail: "sam@x.test" }], allowEmail: true, token: "tok" };
  const handoff = { mode: "new" as const, accountId: 1, to: [{ name: "Sam Estrein", email: "sam@x.test" }], sourceMessageId: null, threadId: null, instruction: "thanks", sendAt: null, referenceMessageIds: [], accounts: null };

  it("a choice is its request, the trail and what it asks, then its options, each a row; none of the last turn's lines under it", () => {
    const turn = { id: 5, conversationId: 9, kind: "question", question: "Flight?", answer: null, status: "not_found", sources: [], queries: [], model: "m", provider: "p", createdAt: 1, checks: { unlinked: false, unsupported: [] } } as unknown as AskTurn;
    const items = askItems({ ...base, turns: [turn], choice: { question: "Email sam a thank-you", choice, done: [{ phase: "lookingUp", words: "sam" }] } });
    expect(items.map((i) => i.kind)).toEqual(["question", "question", "choice", "option"]);
    expect(items[2]).toMatchObject({ lead: "I couldn’t find sam. Did you mean:", trail: ["Looking up sam"] });
    expect(items[3]).toMatchObject({ key: "o:tok:a", option: choice.options[0], of: "person" });
    // the same choice draws again only where it changed
    const again = askItems({ ...base, turns: [turn], choice: { question: "Email sam a thank-you", choice, done: [{ phase: "lookingUp", words: "sam" }] } });
    expect(sameItem(items[2]!, again[2]!)).toBe(true);
    expect(sameItem(items[3]!, again[3]!)).toBe(true);
  });

  it("a landing that waits is a line with its way, under its request", () => {
    const items = askItems({ ...base, landing: { question: "Email Sam a thank-you", handoff } });
    expect(items).toEqual([
      { kind: "question", key: "q:landing", text: "Email Sam a thank-you" },
      { kind: "landing", key: "landing", text: "I have what I need to write to Sam Estrein.", action: "Write the email to Sam Estrein" },
    ]);
    expect(askItems({ ...base, landing: { question: "Remind me", remind: { threadId: 7, at: null } } })[1]).toMatchObject({ text: "Your reminder needs a time.", action: "Choose when to be reminded" });
  });

  it("a task's step says what it's doing in the user's words; a refusal's request goes back in the field", () => {
    const running = { requestId: "r1", question: "Email sam", text: "", chunks: [], searchingOlder: false, older: null, reading: null, step: { phase: "lookingUp" as const, words: "sam" }, done: [] };
    expect(lookingSaid(running)).toBe("Looking up sam…");
    expect(refill("", { question: "Email Sam and Ana", text: "x", edit: true })).toBe("Email Sam and Ana");
    expect(refill("typed", { question: "Email Sam and Ana", text: "x", edit: true })).toBe("typed");
  });
});
