import { describe, expect, it } from "vitest";
import { snack } from "./snack-store";

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("the phone's snack (plan 375)", () => {
  it("is said once; its Undo runs once however often it's pressed; a failed Undo is offered again", async () => {
    const said: string[] = [];
    snack.announceWith((text) => said.push(text));
    let runs = 0;
    let fail = true;
    snack.show("Marked done", async () => {
      runs++;
      if (fail) throw new Error("It changed meanwhile.");
    });
    const shown = snack.current()!;
    snack.undo(shown);
    snack.undo(shown);
    await settle();
    expect(runs).toBe(1);
    const failed = snack.current()!;
    expect(failed).toMatchObject({ error: true, retry: true, text: "Couldn’t undo: It changed meanwhile." });
    expect(failed.undo).toBe(shown.undo);
    fail = false;
    snack.undo(failed);
    await settle();
    expect(runs).toBe(2);
    expect(snack.current()).toBeNull();
    expect(said).toEqual(["Marked done", "Couldn’t undo: It changed meanwhile."]);
  });
});
