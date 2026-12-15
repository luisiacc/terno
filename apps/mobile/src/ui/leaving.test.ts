import { describe, expect, it, vi } from "vitest";

vi.mock("react-native-reanimated", () => {
  const chain = { duration: () => chain, easing: () => chain, delay: () => chain };
  return { Easing: { bezier: () => () => 0 }, FadeIn: chain, FadeOut: chain, LinearTransition: chain };
});

const { answered, began, ended } = await import("./leaving");

describe("plan 399 §3: rows that leave at once", () => {
  it("out while its act runs; a failed act brings it back", () => {
    const running = began(new Map(), "a");
    expect([...running.keys()]).toEqual(["a"]);
    // an answer meanwhile doesn't bring back what's still running
    expect(answered(running)).toBe(running);
    expect(ended(running, "a", false).size).toBe(0);
  });

  it("done, it stays out until the list's next answer, which has it (or not)", () => {
    const done = ended(began(new Map(), "a"), "a", true);
    expect(done.get("a")).toBe("done");
    expect(answered(done).size).toBe(0);
  });

  it("an answer while the act runs never lets the row back: it may predate the act (Astra's code review, 3)", () => {
    const running = answered(began(new Map(), "b"));
    expect(answered(running).has("b")).toBe(true);
    const done = ended(running, "b", true);
    expect(done.has("b")).toBe(true);
    expect(answered(done).has("b")).toBe(false);
  });

  it("an act ending after its row was already let back in changes nothing", () => {
    const empty = new Map();
    expect(ended(empty, "a", true)).toBe(empty);
  });
});
