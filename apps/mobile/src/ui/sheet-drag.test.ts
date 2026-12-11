import { describe, expect, it } from "vitest";
import { closes, dragged, rubber } from "./sheet-drag";

describe("plan 400, Astra's UI review 11: the More sheet's drag down", () => {
  it("follows the finger 1:1 down, and gives less and less up past its rest", () => {
    expect(dragged(80, false)).toBe(80);
    expect(dragged(80, true)).toBe(80);
    const a = -dragged(-40, false);
    const b = -dragged(-200, false);
    expect(a).toBeGreaterThan(0);
    expect(a).toBeLessThan(40);
    expect(b).toBeGreaterThan(a);
    expect(b - a).toBeLessThan(200 - 40);
    // never past its stretch, however far
    expect(rubber(10_000)).toBeLessThan(60);
  });

  it("held from its list, it never rises: the list scrolls", () => {
    expect(dragged(-50, true)).toBe(0);
  });

  it("closes past a distance or on a downward flick, otherwise goes back", () => {
    // a 400 pt panel: a quarter of it
    expect(closes(99, 0, 400)).toBe(false);
    expect(closes(100, 0, 400)).toBe(true);
    // a tall one needs no more than 140
    expect(closes(140, 0, 1000)).toBe(true);
    expect(closes(30, 900, 400)).toBe(true);
    // flung back up, it stays; a tap's wobble never closes it
    expect(closes(200, -900, 400)).toBe(false);
    expect(closes(3, 2000, 400)).toBe(false);
  });
});
