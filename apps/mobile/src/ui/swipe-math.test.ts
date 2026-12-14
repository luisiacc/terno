import { describe, expect, it } from "vitest";
import { actLine, armedAt, backEdge, HYSTERESIS, released } from "./swipe-math";

// a 390 pt phone: leading one button (82), trailing More and the act (158)
const S = { left: 82, right: 158, width: 390 };

describe("plan 399 §2: where a swiped row goes (Astra's UI review, 4)", () => {
  it("each side's line clears its own buttons, and is never short of half the row", () => {
    expect(actLine(1, S)).toBe(195);
    expect(actLine(-1, S)).toBe(198);
    // a narrow row: the buttons decide
    expect(actLine(-1, { ...S, width: 300 })).toBe(198);
    expect(actLine(1, { ...S, width: 100 })).toBe(122);
  });

  it("arms by the finger's own displacement, and holds through a tremble at the line", () => {
    expect(armedAt(194, S, 0)).toBe(0);
    expect(armedAt(195, S, 0)).toBe(1);
    expect(armedAt(-198, S, 0)).toBe(-1);
    // coming back a little doesn't disarm; past the hysteresis it does
    expect(armedAt(195 - HYSTERESIS + 1, S, 1)).toBe(1);
    expect(armedAt(195 - HYSTERESIS - 1, S, 1)).toBe(0);
    // a side with no act never arms
    expect(armedAt(300, { ...S, left: 0 }, 0)).toBe(0);
  });

  it("a short flick opens the buttons, never does the act", () => {
    // 100 pt and 1,200 pt/s: the old toss projection reached 196 and archived
    expect(released(-100, -1200, S, 0, false, 0)).toEqual({ act: 0, to: -158 });
    expect(released(60, 1200, S, 0, false, 0)).toEqual({ act: 0, to: 82 });
  });

  it("only an armed release does the act", () => {
    expect(released(-250, 0, S, -1, false, 0)).toEqual({ act: -1, to: 0 });
    expect(released(250, -800, S, 1, false, 0)).toEqual({ act: 1, to: 0 });
  });

  it("a cancelled gesture goes back where it began and does nothing", () => {
    expect(released(-250, -2000, S, -1, true, 0)).toEqual({ act: 0, to: 0 });
    expect(released(-40, 0, S, 0, true, -158)).toEqual({ act: 0, to: -158 });
  });

  it("short of the line: open past half the buttons, shut short of it, and a fling back shuts", () => {
    expect(released(-90, 0, S, 0, false, 0)).toEqual({ act: 0, to: -158 });
    expect(released(-70, 0, S, 0, false, 0)).toEqual({ act: 0, to: 0 });
    expect(released(-120, 900, S, 0, false, -158)).toEqual({ act: 0, to: 0 });
    expect(released(50, -900, S, 0, false, 82)).toEqual({ act: 0, to: 0 });
  });
});

describe("plan 454: Back's edge is the screen's", () => {
  it("a row at the screen's edge gives Back its 24 pt; a card 20 pt in gives up only the 4 left; one past it, none", () => {
    expect(backEdge(0)).toBe(-24);
    expect(backEdge(20)).toBe(-4);
    expect(backEdge(30)).toBe(-0);
  });
});
