import { describe, expect, it } from "vitest";
import { answerFor, questionKey } from "./use-rpc";

describe("the phone's answers (plan 375)", () => {
  // Astra's review, 4: the reader showed the last conversation's answer, or its failure, while the next one's was asked
  it("shows an answer only for the question it answers", () => {
    const one = questionKey("threads.get", { threadId: 1 });
    const two = questionKey("threads.get", { threadId: 2 });
    const kept = { key: one!, answer: { data: { thread: { id: 1 } } as never, error: "down" } };
    expect(answerFor(kept, one)).toBe(kept.answer);
    expect(answerFor(kept, two)).toEqual({ data: undefined, error: null });
    expect(answerFor(kept, null)).toEqual({ data: undefined, error: null });
    expect(questionKey("threads.get", null)).toBeNull();
    expect(questionKey("threads.get", { threadId: 1 })).not.toBe(questionKey("threads.list", { threadId: 1 }));
  });
});
