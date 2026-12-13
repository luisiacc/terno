import { describe, expect, it, vi } from "vitest";

vi.mock("./use-shown", () => ({ useShown: () => true }));
vi.mock("../client-context", () => ({ useClient: () => null }));
const { answerFor, questionKey } = await import("./use-rpc");

describe("the phone's answers (plan 375)", () => {
  // Astra's review, 4: the reader showed the last conversation's answer, or its failure, while the next one's was asked
  it("shows an answer only for the question it answers", () => {
    const one = questionKey("threads.get", { threadId: 1 });
    const two = questionKey("threads.get", { threadId: 2 });
    const a = {};
    const kept = { client: a, key: one!, again: 0, answer: { data: { thread: { id: 1 } } as never, error: "down" } };
    expect(answerFor(kept, a, one)).toBe(kept.answer);
    expect(answerFor(kept, a, two)).toEqual({ data: undefined, error: null });
    expect(answerFor(kept, a, null)).toEqual({ data: undefined, error: null });
    // Astra's step 2 review, 12: the same question of another client is that client's to answer
    expect(answerFor(kept, {}, one)).toEqual({ data: undefined, error: null });
    expect(questionKey("threads.get", null)).toBeNull();
    expect(questionKey("threads.get", { threadId: 1 })).not.toBe(questionKey("threads.list", { threadId: 1 }));
  });

  // plan 400, Astra's review 18: Drafts swapped its list for a spinner, and remounted it, as a composer closed
  it("keeps the same question's answer across `again` only when asked to, never another client's or question's", () => {
    const drafts = questionKey("drafts.list", {});
    const a = {};
    const kept = { client: a, key: drafts!, again: 1, answer: { data: [] as never, error: null } };
    expect(answerFor(kept, a, drafts, 2)).toEqual({ data: undefined, error: null });
    expect(answerFor(kept, a, drafts, 2, true)).toBe(kept.answer);
    expect(answerFor(kept, {}, drafts, 2, true)).toEqual({ data: undefined, error: null });
    expect(answerFor(kept, a, questionKey("drafts.list", { accountId: 2 }), 2, true)).toEqual({ data: undefined, error: null });
  });
});
