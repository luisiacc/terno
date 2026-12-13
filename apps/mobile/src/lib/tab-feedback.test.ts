import { beforeEach, describe, expect, it, vi } from "vitest";

/** plan 437 §13: the tab bar's presses felt, and Ask's field focused on arriving by its button */
const h = vi.hoisted(() => ({ felt: [] as string[] }));
vi.mock("./haptics", () => ({ haptic: { tab: () => void h.felt.push("tab") } }));

const { tabPressed, arrivedOnAsk, ARRIVAL } = await import("./tab-feedback");

/** the tabs' navigation as a tab's listener sees it: which tab is in front, and each tab's stack depth */
function tabs(front: string, pressed: string, depth: Record<string, number> = {}) {
  return {
    isFocused: () => front === pressed,
    getState: () => ({ routes: ["matters", "mail", "ask"].map((key) => ({ key, state: depth[key] === undefined ? undefined : { index: depth[key] } })) }),
  };
}
const press = (front: string, pressed: string, depth: Record<string, number> = {}, prevented = false) => tabPressed(tabs(front, pressed, depth), { key: pressed, name: pressed }, prevented);

beforeEach(() => {
  h.felt.length = 0;
  vi.useRealTimers();
  arrivedOnAsk();
});

describe("plan 437 §13: a tab chosen is felt", () => {
  it("another tab chosen is felt, whatever its stack; the one in front tapped again at its top too", () => {
    press("matters", "mail", { mail: 2 });
    press("mail", "mail");
    press("mail", "mail", { mail: 0 });
    expect(h.felt).toEqual(["tab", "tab", "tab"]);
  });

  it("the one in front tapped again with pages over its top pops them, which is felt as going back: not twice; a disabled tab refused isn't felt", () => {
    press("mail", "mail", { mail: 1 });
    press("matters", "mail", {}, true);
    expect(h.felt).toEqual([]);
  });
});

describe("plan 437 §13: arriving on Ask by its button, for its field", () => {
  it("from another tab onto Ask's own page: told once, to the page in front (mounted by the press, or not: it's kept here, Codex's code review of §13, 1)", () => {
    press("mail", "ask");
    expect([arrivedOnAsk(), arrivedOnAsk()]).toEqual([true, false]);
    press("matters", "ask", { ask: 0 });
    expect(arrivedOnAsk()).toBe(true);
  });

  it("never with a source read open over Ask's page (Back to it within the moment keeps the place), never by another tab, Ask tapped again in front (the page does that) or refused (Codex's code review of §13, 2)", () => {
    press("mail", "ask", { ask: 1 });
    expect(arrivedOnAsk()).toBe(false);
    press("ask", "ask", { ask: 1 });
    expect(arrivedOnAsk()).toBe(false);
    press("ask", "ask");
    press("ask", "mail");
    press("mail", "ask", {}, true);
    expect(arrivedOnAsk()).toBe(false);
  });

  it("a press whose page doesn't come in front within the moment is forgotten", () => {
    vi.useFakeTimers();
    press("mail", "ask");
    vi.advanceTimersByTime(ARRIVAL + 1);
    expect(arrivedOnAsk()).toBe(false);
  });
});
