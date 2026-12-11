import type { Draft } from "@terno/core/rpc";
import { describe, expect, it } from "vitest";
import { draftToOpen } from "./draft-open";

describe("plan 400: a Drafts row opens the draft as stored now (Astra's code review, 3)", () => {
  const draft = { id: 7, subject: "Now" } as Draft;
  it("the stored one; nothing for a draft since sent or discarded, or a list that couldn't be read", () => {
    expect(draftToOpen([draft], 7)).toEqual({ kind: "open", draft });
    expect(draftToOpen([draft], 8)).toEqual({ kind: "gone" });
    expect(draftToOpen(null, 7)).toEqual({ kind: "failed" });
  });
});
