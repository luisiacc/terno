/**
 * After the UI rating: ⌘Z after Remove quoted text took back the typing before it. A change made outside the text is
 * taken back first, while the text is still as it was; anything typed since, or a newer step, ends it.
 */
import { afterEach, expect, it, vi } from "vitest";
import { registerController, type ComposerController } from "./controller";
import { dropOutsideStep, hasOutsideStep, noteOutsideStep, takeOutsideStep } from "./outside-step";

let doc: object = {};
const off: (() => void)[] = [];
const between = vi.fn();
const editor = (key: string) => off.push(registerController(key, { docToken: () => doc, stepBetween: between } as unknown as ComposerController));
afterEach(() => {
  for (const f of off.splice(0)) f();
  between.mockClear();
  doc = {};
});

it("⌘Z takes the step back while nothing was typed since, once", () => {
  editor("a");
  const undo = vi.fn(() => true);
  noteOutsideStep("a", undo);
  expect(takeOutsideStep("a", doc)).toBe(true);
  expect(undo).toHaveBeenCalledOnce();
  // the next ⌘Z is the text's own
  expect(takeOutsideStep("a", doc)).toBe(false);
});

it("typed since: the text's own undo, and the step is gone", () => {
  editor("a");
  const undo = vi.fn(() => true);
  noteOutsideStep("a", undo);
  const before = doc;
  doc = {};
  expect(takeOutsideStep("a", doc)).toBe(false);
  expect(takeOutsideStep("a", before)).toBe(false);
  expect(undo).not.toHaveBeenCalled();
});

it("nothing left to take back (the quote already added back): the text's own undo", () => {
  editor("a");
  noteOutsideStep("a", () => false);
  expect(takeOutsideStep("a", doc)).toBe(false);
});

it("no editor, no step; another draft's step is its own", () => {
  noteOutsideStep("none", () => true);
  expect(takeOutsideStep("none", doc)).toBe(false);
  editor("a");
  editor("b");
  const undo = vi.fn(() => true);
  noteOutsideStep("a", undo);
  expect(takeOutsideStep("b", doc)).toBe(false);
  expect(takeOutsideStep("a", doc)).toBe(true);
});

it("the step closes the text's undo group (typing after it is a step of its own) and the format bar's Undo reads it (Codex's code review)", () => {
  editor("a");
  noteOutsideStep("a", () => true);
  expect(between).toHaveBeenCalledOnce();
  expect(hasOutsideStep("a", doc)).toBe(true);
  expect(hasOutsideStep("a", {})).toBe(false);
  expect(takeOutsideStep("a", doc)).toBe(true);
  // taken: the format bar hears it went
  expect(between).toHaveBeenCalledTimes(2);
  expect(hasOutsideStep("a", doc)).toBe(false);
});

it("the editor gone (the draft left): a step from before never comes back with it (Codex's code review)", () => {
  editor("a");
  const undo = vi.fn(() => true);
  noteOutsideStep("a", undo);
  dropOutsideStep("a");
  expect(takeOutsideStep("a", doc)).toBe(false);
  expect(undo).not.toHaveBeenCalled();
});
