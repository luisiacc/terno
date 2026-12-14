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

  // Astra's review: a late failure replaced a newer snack's Undo, which the phone has no other way to reach
  it("a late failure waits behind a newer snack's Undo, then offers its Retry", async () => {
    let fail!: (e: Error) => void;
    snack.show("Archived", () => new Promise((_, reject) => (fail = reject)));
    snack.undo(snack.current()!);
    snack.show("Marked done", async () => {});
    const newer = snack.current()!;
    fail(new Error("down"));
    await settle();
    expect(snack.current()).toBe(newer);
    snack.dismiss(newer.id);
    expect(snack.current()).toMatchObject({ retry: true, text: "Couldn’t undo: down" });
  });
});

describe("plan 379 §1: another mailbox opened", () => {
  it("offers none of the last one's Undos, shown or waiting", async () => {
    snack.show("Archived", async () => {
      throw new Error("gone");
    });
    snack.undo(snack.current()!);
    await settle();
    // a failed Undo waits behind a newer snack
    snack.show("Marked done", async () => {});
    snack.clear();
    expect(snack.current()).toBeNull();
    snack.show("Connected");
    snack.dismiss(snack.current()!.id);
    expect(snack.current()).toBeNull();
  });

  it("an Undo still running when it opened says nothing after (Astra's review)", async () => {
    let fail!: () => void;
    snack.show("Archived", () => new Promise((_, reject) => (fail = () => reject(new Error("closed")))));
    snack.undo(snack.current()!);
    snack.clear();
    fail();
    await settle();
    expect(snack.current()).toBeNull();
  });
});

describe("plan 449 (Codex 9; Codex review 8): waiting for a snack to go", () => {
  it("says whether it went by itself or was replaced, at once for one already gone", async () => {
    const id = snack.show("Couldn’t send “Plans” as scheduled.");
    const first = snack.gone(id);
    const next = snack.show("Archived");
    expect(await first).toBe("replaced");
    expect(await snack.gone(id)).toBe("replaced");
    const later = snack.gone(next);
    snack.dismiss(next);
    expect(await later).toBe("dismissed");
    expect(await snack.gone(next)).toBe("dismissed");
  });
});
