import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ reduced: false, configured: 0 }));
vi.mock("react-native", () => ({ LayoutAnimation: { configureNext: () => h.configured++, Types: {}, Properties: {} } }));
vi.mock("./reduce-motion", () => ({ reducedNow: () => h.reduced }));
vi.mock("react", () => ({ useEffect: (f: () => void) => f(), useCallback: <T,>(f: T) => f, useRef: () => ({ current: null }) }));

const { animateNextListChange, useListMotion } = await import("./list-motion");

describe("plan 399 §1: a list's next change glides", () => {
  beforeEach(() => {
    h.reduced = false;
    h.configured = 0;
  });

  it("each list on screen stops recycling for that render, then the native animation is armed", () => {
    const prepare = vi.fn();
    useListMotion(prepare);
    animateNextListChange();
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(h.configured).toBe(1);
  });

  it("Reduce Motion: the change is instant", () => {
    const prepare = vi.fn();
    useListMotion(prepare);
    h.reduced = true;
    animateNextListChange();
    expect(prepare).not.toHaveBeenCalled();
    expect(h.configured).toBe(0);
  });
});
