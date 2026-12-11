import type { AskState } from "@terno/client/ask-session";
import type { RpcLike } from "@terno/client/rpc";
import type { AskTurn } from "@terno/core";
import { describe, expect, it, vi } from "vitest";
import { askItems, askSession, clearAsk, lookingSaid } from "./ask";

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
});

describe("Ask's page (design 07)", () => {
  const source = (messageId: number) => ({ messageId, threadId: messageId * 10, accountId: 1, fromName: "TAP", fromEmail: "tap@x.test", subject: "Booking", date: 1 });
  const turn = (o: Partial<AskTurn> = {}): AskTurn => ({ id: 5, conversationId: 9, kind: "question", question: "When is my flight?", answer: "Monday [1].", status: "answered", sources: [source(1), source(2), source(1)], queries: [], model: "demo", provider: "demo", createdAt: 1, checks: { unlinked: false, unsupported: [] }, ...o });
  const base: AskState = { conversationId: 9, turns: [], sources: {}, running: null, error: null, notice: null, older: { kind: "none" }, incomplete: false, olderFound: null, olderPartial: false, gone: 0 };
  const kinds = (s: AskState) => askItems(s).map((i) => i.kind);

  it("the question as the title, the answer, then its sources numbered once each as cited", () => {
    const items = askItems({ ...base, turns: [turn()], sources: { 2: { state: "trash", threadId: 20 } } });
    expect(items.map((i) => i.kind)).toEqual(["question", "answer", "sources", "source", "source"]);
    expect(items[0]).toMatchObject({ first: true, text: "When is my flight?" });
    expect(items.filter((i) => i.kind === "source").map((i) => (i.kind === "source" ? [i.n, i.source.messageId, i.view?.state] : null))).toEqual([
      [1, 1, undefined],
      [2, 2, "trash"],
    ]);
  });

  it("a follow-up heads its own answer while it streams; Search older mail streams under the last question", () => {
    const running = { requestId: "r2", question: "And the hotel?", text: "", chunks: [], searchingOlder: false, older: null, reading: null };
    expect(kinds({ ...base, turns: [turn()], running })).toEqual(["question", "answer", "sources", "source", "source", "question", "running"]);
    expect(askItems({ ...base, turns: [turn()], running })[5]).toMatchObject({ first: false });
    expect(kinds({ ...base, turns: [turn()], running: { ...running, searchingOlder: true } }).slice(-2)).toEqual(["source", "running"]);
    expect(lookingSaid(running)).toBe("Looking through your mail…");
    expect(lookingSaid({ ...running, reading: 12 })).toBe("Reading 12 emails…");
    expect(lookingSaid({ ...running, searchingOlder: true, older: { done: 2, total: 5 } })).toBe("Looking in older mail… 2 of 5");
  });

  it("nothing found says so on this phone, with how far back it goes, and offers older mail by its press", () => {
    const items = askItems({ ...base, turns: [turn({ answer: null, status: "not_found", sources: [] })], older: { kind: "offer", since: new Date(2026, 0, 5).getTime() } });
    expect(items.map((i) => i.kind)).toEqual(["question", "status", "older"]);
    expect(items[1]).toMatchObject({ text: expect.stringMatching(/^Nothing in your mail on this phone answers this\. It goes back to /) });
    expect(kinds({ ...base, turns: [turn()], olderFound: 0, olderPartial: true, incomplete: true, older: { kind: "offline", since: 1 } })).toEqual(["question", "answer", "sources", "source", "source", "status", "status", "status", "status"]);
  });

  it("a failure keeps its question for Try Again; a notice (stopped, a command) says why", () => {
    expect(askItems({ ...base, conversationId: null, error: { question: "Q", message: "Busy.", kind: undefined } })).toEqual([{ kind: "status", key: "error", text: "Busy.", retry: "Q" }]);
    expect(askItems({ ...base, conversationId: null, notice: { question: "Archive all", text: "Questions only." } })).toEqual([{ kind: "status", key: "notice", text: "Questions only." }]);
  });
});
