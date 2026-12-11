import { describe, expect, it } from "vitest";
import { checkSharedRequests, vectorsText } from "./run";

describe("checkSharedRequests", () => {
  const files = { dated_mail: vectorsText(['{"a":1}']), sent_mail: vectorsText(['{"b":2}']) };

  it("passes the same schemas with the same bytes", () => {
    expect(checkSharedRequests({ dated_mail: ['{"a":1}'], sent_mail: ['{"b":2}'] }, files)).toEqual([]);
  });

  it("names a schema not asked and one that differs", () => {
    expect(checkSharedRequests({ sent_mail: ['{"b":3}'] }, files)).toEqual(["dated_mail: not asked", "sent_mail: differs"]);
  });

  it("Astra's review of plan 384 (8): fails a schema the vectors don't have", () => {
    expect(checkSharedRequests({ dated_mail: ['{"a":1}'], sent_mail: ['{"b":2}'], their_mail: ['{"c":3}'] }, files)).toEqual(["their_mail: not in the vectors"]);
  });
});
