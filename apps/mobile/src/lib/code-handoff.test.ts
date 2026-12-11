import { describe, expect, it, vi } from "vitest";
import { codeHandoff } from "./code-handoff";

describe("codeHandoff (plan 380 §3)", () => {
  it("runs what waited for the code once its own page's code checks out, once", () => {
    const then = vi.fn(async () => {});
    const id = codeHandoff.wait(then);
    codeHandoff.confirmed(id);
    codeHandoff.confirmed(id);
    expect(then).toHaveBeenCalledTimes(1);
  });

  it("a page opened for another act never runs this one (Astra's review, 1)", () => {
    const first = vi.fn(async () => {});
    const second = vi.fn(async () => {});
    const a = codeHandoff.wait(first);
    const b = codeHandoff.wait(second);
    codeHandoff.confirmed(a);
    expect(second).not.toHaveBeenCalled();
    expect(first).not.toHaveBeenCalled();
    codeHandoff.confirmed(b);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("drops it when its page is left without the code, or the mailbox switches", () => {
    const then = vi.fn(async () => {});
    const id = codeHandoff.wait(then);
    codeHandoff.cancel(id);
    codeHandoff.confirmed(id);
    const again = codeHandoff.wait(then);
    codeHandoff.clear();
    codeHandoff.confirmed(again);
    expect(then).not.toHaveBeenCalled();
  });
});
