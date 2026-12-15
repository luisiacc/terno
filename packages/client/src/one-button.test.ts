import { describe, expect, it } from "vitest";
import { oneButton } from "./one-button";

const reply = (bodyText: string) => oneButton({ mode: "reply", bodyText });

describe("plan 462 §2: the one AI button reads the body", () => {
  it("an empty reply drafts it; an empty new message or forward has no button", () => {
    expect(reply("")).toEqual({ act: "oneTap", label: "draftReply" });
    expect(oneButton({ mode: "replyAll", bodyText: "  \n" })).toEqual({ act: "oneTap", label: "draftReply" });
    expect(oneButton({ mode: "new", bodyText: "" })).toBeNull();
    expect(oneButton({ mode: "forward", bodyText: "" })).toBeNull();
  });

  it("a note says Write it, decided by the rules or read at the tap", () => {
    // the mock-up's own examples (explore/compose-ai/fable/02-one-button.html)
    expect(reply("thursday works, sending lease + id")?.label).toBe("writeIt");
    expect(reply("tell her thursday at 10 works and that I'll attach the lease")).toEqual({ act: "write", label: "writeIt" });
    expect(oneButton({ mode: "new", bodyText: "ask tom for the flat's address" })?.label).toBe("writeIt");
  });

  it("their own mail: Improve, never over it; gaps marked the certain way: Fill in", () => {
    expect(reply("Hi Marta,\n\nThursday is fine. I'll send the papers.\n\nLuis")).toEqual({ act: "improve", label: "improve" });
    expect(reply("Hi Marta,\n\nThe flat is at [address]. See you [day].\n\nLuis")).toEqual({ act: "fill", label: "fillIn" });
  });

  it("spots that may be gaps are read at the tap, labelled for the mail they're in", () => {
    expect(reply("Hi Marta,\n\nSee you on the 12th at XX.\n\nLuis")).toMatchObject({ label: expect.stringMatching(/improve|fillIn/) });
  });
});
