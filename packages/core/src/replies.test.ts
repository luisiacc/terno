import { describe, expect, it } from "vitest";
import { readReplyAnswers, replyAnswersJson } from "./replies";

describe("a ready reply's answers as stored (plan 339)", () => {
  it("round trips, in the order of their kinds, and none is NULL", () => {
    const answers = [{ kind: "no" as const, label: "Can't make it" }, { kind: "yes" as const, label: "Yes, works" }];
    expect(readReplyAnswers(replyAnswersJson(answers))).toEqual([answers[1], answers[0]]);
    expect(replyAnswersJson([])).toBeNull();
    expect(readReplyAnswers(null)).toEqual([]);
  });

  it("reads what it doesn't know as no answer, never an error (plan 267)", () => {
    expect(readReplyAnswers("not json")).toEqual([]);
    expect(readReplyAnswers('{"kind":"yes"}')).toEqual([]);
    const raw = JSON.stringify([{ kind: "maybe", label: "Maybe" }, { kind: "yes", label: "Yes" }, { kind: "yes", label: "Sure" }, { kind: "no", label: "" }, { kind: "other", label: "x".repeat(41) }, null, 3, { kind: "no" }]);
    expect(readReplyAnswers(raw)).toEqual([{ kind: "yes", label: "Yes" }]);
  });
});
