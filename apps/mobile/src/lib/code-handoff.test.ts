import { describe, expect, it, vi } from "vitest";
import { codeHandoff } from "./code-handoff";

describe("codeHandoff (plan 380 §3)", () => {
  it("runs what waited for the code once it checks out, once", () => {
    const then = vi.fn(async () => {});
    codeHandoff.wait(then);
    codeHandoff.confirmed();
    codeHandoff.confirmed();
    expect(then).toHaveBeenCalledTimes(1);
  });

  it("drops it when the page is left without the code, or the mailbox switches", () => {
    const then = vi.fn(async () => {});
    codeHandoff.wait(then);
    codeHandoff.clear();
    codeHandoff.confirmed();
    expect(then).not.toHaveBeenCalled();
  });
});
