import { describe, expect, it } from "vitest";
import { marksUpTo, type RawMark } from "./dated";

const mark = (messageId: number, threadId: number, fromEmail: string): RawMark => ({ messageId, threadId, fromEmail, arrivedAt: messageId, queuedAt: messageId, source: "live" });
const upTo = (marks: RawMark[], wanted: number[]) => marksUpTo(marks, new Set(wanted)).map((m) => m.messageId);

describe("plan 540 (2c): the marks a wake may read", () => {
  // 1 and 3 share a sender, 3 and 4 a conversation: one chain; 2 and 5 are others'
  const marks = [mark(1, 10, "ana@a.test"), mark(2, 20, "ben@b.test"), mark(3, 30, "Ana@a.test"), mark(4, 30, "cam@c.test"), mark(5, 50, "dee@d.test")];

  it("each with what its chain has before it, oldest first, and nothing after it or of another's", () => {
    expect(upTo(marks, [4])).toEqual([1, 3, 4]);
    expect(upTo(marks, [3])).toEqual([1, 3]);
    expect(upTo(marks, [2])).toEqual([2]);
  });

  it("in the order asked, none twice; one no longer marked is skipped", () => {
    expect(upTo(marks, [5, 3, 4, 99])).toEqual([5, 1, 3, 4]);
    expect(upTo(marks, [])).toEqual([]);
  });
});
