// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSettled } from "./use-settled";

/** Plan 425: Search asks once the words hold still, not once per key; emptied, at once. */
let root: Root;
const seen: string[] = [];
function Words({ value }: { value: string }) {
  seen.push(useSettled(value, 150, ""));
  return null;
}
beforeEach(() => {
  vi.useFakeTimers();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  root = createRoot(document.createElement("div"));
  seen.length = 0;
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

describe("useSettled (plan 425)", () => {
  it("follows the words once they hold still, and empties at once", () => {
    act(() => root.render(createElement(Words, { value: "" })));
    act(() => root.render(createElement(Words, { value: "i" })));
    act(() => vi.advanceTimersByTime(100));
    act(() => root.render(createElement(Words, { value: "in" })));
    act(() => vi.advanceTimersByTime(100));
    act(() => root.render(createElement(Words, { value: "inv" })));
    expect(seen.at(-1)).toBe("");
    act(() => vi.advanceTimersByTime(150));
    expect(seen.at(-1)).toBe("inv");
    expect(seen).not.toContain("i");
    act(() => root.render(createElement(Words, { value: "" })));
    expect(seen.at(-1)).toBe("");
    // new words after emptying: never the old ones meanwhile
    act(() => root.render(createElement(Words, { value: "x" })));
    expect(seen.at(-1)).toBe("");
    act(() => vi.advanceTimersByTime(150));
    expect(seen.at(-1)).toBe("x");
  });
});
