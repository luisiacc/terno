import { describe, expect, it } from "vitest";
import { heldReadActs, noteReadAct, takeReadAct } from "./read-acts";

describe("read acts (plan 477 §6)", () => {
  it("answers the act just made on that conversation, once", () => {
    noteReadAct(7, false, 1000);
    expect(takeReadAct(7, false, 1200)).toBe(true);
    expect(takeReadAct(7, false, 1300)).toBe(false);
  });

  it("not another conversation, the other way, or an act long gone", () => {
    noteReadAct(7, false, 1000);
    expect(takeReadAct(8, false, 1100)).toBe(false);
    expect(takeReadAct(7, true, 1100)).toBe(false);
    noteReadAct(9, true, 1000);
    expect(takeReadAct(9, true, 6000)).toBe(false);
  });

  it("one no dot took goes as the next is noted (Codex's code review, 11)", () => {
    for (let id = 100; id < 150; id++) noteReadAct(id, false, 10_000);
    noteReadAct(200, true, 20_000);
    expect(heldReadActs()).toBe(1);
    expect(takeReadAct(200, true, 20_100)).toBe(true);
  });
});
