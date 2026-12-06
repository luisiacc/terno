import { describe, expect, it } from "vitest";
import { cleanAnswerLabel, keptOffers, readReplyAnswers, replyAnswersJson } from "./replies";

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
    const raw = JSON.stringify([{ kind: "maybe", label: "Maybe" }, { kind: "yes", label: "Yes" }, { kind: "yes", label: "Sure" }, { kind: "no", label: "No" }, { kind: "other", label: "x".repeat(41) }, null, 3]);
    expect(readReplyAnswers(raw)).toEqual([{ kind: "yes", label: "Yes" }, { kind: "no", label: "No" }]);
  });
});

describe("what a pill may show (plan 339, Astra's and Fable's reviews)", () => {
  it("one line, single spaces, no closing period; never a bracket, a direction override or too long", () => {
    expect(cleanAnswerLabel("  Yes,\n  the 19th   works. ")).toBe("Yes, the 19th works");
    expect(cleanAnswerLabel("Yes, [day] works")).toBeNull();
    expect(cleanAnswerLabel("Yes‮skrow")).toBeNull();
    expect(cleanAnswerLabel("No⁦x⁩")).toBeNull();
    expect(cleanAnswerLabel("x".repeat(41))).toBeNull();
    expect(cleanAnswerLabel(" . ")).toBeNull();
  });

  it("only as a choice: a yes and a no both, another way beside them; one of each, none reading the same", () => {
    expect(keptOffers([{ kind: "yes", label: "Yes" }])).toEqual([]);
    expect(keptOffers([{ kind: "no", label: "No" }, { kind: "other", label: "Later" }])).toEqual([]);
    expect(keptOffers([{ kind: "other", label: "Later" }, { kind: "no", label: "No" }, { kind: "yes", label: "Yes" }])).toEqual([{ kind: "yes", label: "Yes" }, { kind: "no", label: "No" }, { kind: "other", label: "Later" }]);
    // the same words under two kinds: the second goes (and a one-sided choice with it)
    expect(keptOffers([{ kind: "yes", label: "Sure" }, { kind: "no", label: "sure" }])).toEqual([]);
    expect(keptOffers([{ kind: "yes", label: "Sure" }, { kind: "no", label: "No" }, { kind: "other", label: "SURE" }])).toEqual([{ kind: "yes", label: "Sure" }, { kind: "no", label: "No" }]);
  });
});
