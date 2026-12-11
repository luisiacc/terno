import { describe, expect, it } from "vitest";
import { SAVED_IDLE, savedAnswered, savedEnd, savedShown, savedTyped } from "./saved-field";

describe("a field saved when it's done (plan 383 §3, Astra's review 7–8)", () => {
  it("left untouched, saves nothing: a name changed elsewhere meanwhile stays", () => {
    // focused while it said Ana; a sync renamed it Ana López; left without typing
    const r = savedEnd(SAVED_IDLE, "Ana López");
    expect(r.save).toBeNull();
    expect(savedShown(r.state, "Ana López")).toBe("Ana López");
  });

  it("typed, saves what was typed; typed back to the value, saves nothing", () => {
    const r = savedEnd(savedTyped(SAVED_IDLE, "Bea"), "Ana");
    expect(r.save?.text).toBe("Bea");
    expect(savedShown(r.state, "Ana")).toBe("Bea");
    expect(savedShown(savedAnswered(r.state, r.save!.id, true), "Bea")).toBe("Bea");
    expect(savedEnd(savedTyped(SAVED_IDLE, "Ana"), "Ana").save).toBeNull();
  });

  it("an earlier save's answer neither hides nor erases newer typing", () => {
    const first = savedEnd(savedTyped(SAVED_IDLE, "Bea"), "Ana");
    // typing again while it's saved
    const typing = savedTyped(first.state, "Beatriz");
    expect(savedShown(savedAnswered(typing, first.save!.id, true), "Bea")).toBe("Beatriz");
    expect(savedShown(savedAnswered(typing, first.save!.id, false), "Ana")).toBe("Beatriz");
    // a newer save asked: the older answer counts for nothing
    const second = savedEnd(typing, "Bea");
    expect(savedAnswered(second.state, first.save!.id, false)).toBe(second.state);
    const done = savedAnswered(second.state, second.save!.id, true);
    expect(savedShown(done, "Beatriz")).toBe("Beatriz");
    expect(done.local).toBe(false);
  });

  it("refused, keeps what was typed, and leaving the field again tries again", () => {
    const r = savedEnd(savedTyped(SAVED_IDLE, ""), "Ana");
    const refused = savedAnswered(r.state, r.save!.id, false);
    expect(savedShown(refused, "Ana")).toBe("");
    expect(savedEnd(refused, "Ana").save?.text).toBe("");
  });
});
