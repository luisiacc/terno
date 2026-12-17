// @vitest-environment jsdom
/** Plans 162 and 364: where the palette's Esc (and Back) goes from each page, by the page it opened on. */
import { describe, expect, it } from "vitest";

(globalThis as unknown as { matchMedia: unknown }).matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
const { paletteBack } = await import("./palette-open");

describe("paletteBack", () => {
  it("opened on Ask (⌘⇧K): Ask and Previous AI questions close; a page reached from there goes to all commands", () => {
    expect(paletteBack("ask", "ask")).toBeNull();
    // plan 364: the history is a step behind an answer, so its Esc is the last one (it went back to Ask)
    expect(paletteBack("askHistory", "ask")).toBeNull();
    expect(paletteBack("move", "ask")).toBe("root");
  });

  it("returns from free times to Calendar, then to the opener", () => {
    expect(paletteBack("calendarFree", "calendarAsk")).toBe("calendarAsk");
    expect(paletteBack("calendarAsk", "calendarAsk")).toBeNull();
    expect(paletteBack("calendarAsk", "root")).toBe("root");
  });

  it("opened on all commands (⌘K): every page goes back to them", () => {
    expect(paletteBack("ask", "root")).toBe("root");
    expect(paletteBack("askHistory", "root")).toBe("root");
    expect(paletteBack("snippets", "root")).toBe("root");
  });
});
