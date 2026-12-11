import { describe, expect, it } from "vitest";
import { createUndo, runOnce } from "./undo";

describe("an Undo token (plan 375)", () => {
  it("runs once, however often it's pressed; a failure makes it ready again", async () => {
    let runs = 0;
    let fail = true;
    const undo = createUndo(async () => {
      runs++;
      if (fail) throw new Error("down");
    });
    await expect(runOnce(undo)).rejects.toThrow("down");
    expect(undo.state).toBe("ready");
    fail = false;
    const [a, b] = await Promise.all([runOnce(undo), runOnce(undo)]);
    expect([a, b]).toEqual([true, false]);
    expect(await runOnce(undo)).toBe(false);
    expect(runs).toBe(2);
    expect(undo.state).toBe("done");
  });
});
