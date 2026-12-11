import { describe, expect, it } from "vitest";
import { sheetBottom } from "./sheet-inset";

describe("Write with AI's sheet over the composer's page", () => {
  it("on iOS clears the keyboard or the home indicator, as before", () => {
    expect(sheetBottom("ios", 0, 34)).toBe(34);
    expect(sheetBottom("ios", 336, 34)).toBe(336);
  });

  it("Astra's review of plan 384 (7): on Android clears only the keyboard, the page owning the navigation bar's inset", () => {
    expect(sheetBottom("android", 0, 48)).toBe(0);
    expect(sheetBottom("android", 300, 48)).toBe(300);
  });
});
