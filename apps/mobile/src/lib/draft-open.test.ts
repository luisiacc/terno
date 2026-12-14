import type { Draft } from "@terno/core/rpc";
import { describe, expect, it } from "vitest";
import { draftOrNew, draftToOpen } from "./draft-open";

describe("plan 400: a Drafts row opens the draft as stored now (Astra's code review, 3)", () => {
  const draft = { id: 7, subject: "Now" } as Draft;
  it("the stored one; nothing for a draft since sent or discarded, or a list that couldn't be read", () => {
    expect(draftToOpen([draft], 7)).toEqual({ kind: "open", draft });
    expect(draftToOpen([draft], 8)).toEqual({ kind: "gone" });
    expect(draftToOpen(null, 7)).toEqual({ kind: "failed" });
  });
});

describe("plan 449 (Codex review 10): the reader's Reply with a draft begun", () => {
  it("opens that draft as stored now; one scheduled since begins a new reply; an unread list opens nothing", () => {
    const draft = { id: 7, subject: "Now" } as Draft;
    const begin = { kind: "reply" as const };
    expect(draftOrNew([draft], 7, begin)).toEqual({ kind: "draft", draft });
    expect(draftOrNew([], 7, begin)).toBe(begin);
    expect(draftOrNew(null, 7, begin)).toBeNull();
  });
});
