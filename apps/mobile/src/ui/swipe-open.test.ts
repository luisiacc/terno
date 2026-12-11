import { describe, expect, it, vi } from "vitest";
import { swipeOpen } from "./swipe-open";

describe("plan 399 §2: one swiped-open row at a time (Astra's UI review, 6)", () => {
  it("a row opening closes the one open before it, and a scroll closes the open one", () => {
    const a = vi.fn();
    const b = vi.fn();
    swipeOpen.opened(a);
    swipeOpen.opened(a);
    expect(a).not.toHaveBeenCalled();
    swipeOpen.opened(b);
    expect(a).toHaveBeenCalledTimes(1);
    swipeOpen.closeAny();
    expect(b).toHaveBeenCalledTimes(1);
    swipeOpen.closeAny();
    expect(b).toHaveBeenCalledTimes(1);
  });

  it("a row that closed by itself is closed by nobody", () => {
    const a = vi.fn();
    swipeOpen.opened(a);
    swipeOpen.closed(a);
    swipeOpen.closeAny();
    expect(a).not.toHaveBeenCalled();
  });
});
