import { beforeEach, describe, expect, it, vi } from "vitest";

// the focus effect is held, and run only when the test says the page is in front
const h = vi.hoisted(() => ({ effect: null as null | (() => void), back: vi.fn(), canGoBack: true }));
vi.mock("react", () => ({ useCallback: <T,>(f: T) => f }));
vi.mock("expo-router", () => ({
  useFocusEffect: (f: () => void) => void (h.effect = f),
  useRouter: () => ({ back: h.back, canGoBack: () => h.canGoBack }),
}));

const { useLeaveWhen } = await import("./leave-when");

describe("plan 431 (Astra's code review, 1): a page whose reason went leaves only from in front", () => {
  beforeEach(() => {
    h.effect = null;
    h.back.mockClear();
    h.canGoBack = true;
  });

  it("does nothing while it's behind, and goes back once it's in front", () => {
    useLeaveWhen(true);
    // turned off from Settings or another tab: nothing runs until this page is in front again
    expect(h.back).not.toHaveBeenCalled();
    h.effect!();
    expect(h.back).toHaveBeenCalledTimes(1);
  });

  it("stays while its reason holds, and where there's nothing to go back to", () => {
    useLeaveWhen(false);
    h.effect!();
    h.canGoBack = false;
    useLeaveWhen(true);
    h.effect!();
    expect(h.back).not.toHaveBeenCalled();
  });
});
