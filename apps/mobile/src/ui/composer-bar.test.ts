import { describe, expect, it } from "vitest";
import { composerTools, titleInset, TITLE_MIN } from "./composer-bar";

describe("the composer's bar (plan 400, Astra's review 16)", () => {
  it("keeps the insets it had: 112 beside Attach or More, 148 beside Write's pair", () => {
    expect(titleInset("attach")).toBe(112);
    expect(titleInset("more")).toBe(112);
    expect(titleInset("pair")).toBe(148);
  });

  it("puts Write and Attach under More on a narrow phone, where the pair left the title 79 pt", () => {
    expect(composerTools(375, true)).toBe("more");
    expect(composerTools(393, true)).toBe("more");
    expect(375 - 2 * titleInset("more")).toBeGreaterThanOrEqual(TITLE_MIN);
  });

  it("keeps the pair where the title has its room", () => {
    expect(composerTools(430, true)).toBe("pair");
    expect(composerTools(2 * titleInset("pair") + TITLE_MIN, true)).toBe("pair");
    expect(composerTools(2 * titleInset("pair") + TITLE_MIN - 1, true)).toBe("more");
  });

  it("without Write, Attach stays at any width", () => {
    expect(composerTools(320, false)).toBe("attach");
    expect(composerTools(430, false)).toBe("attach");
  });
});
