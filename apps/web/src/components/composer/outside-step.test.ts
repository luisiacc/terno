/**
 * After the UI rating: ⌘Z after Remove quoted text took back the typing before it. A change made outside the text is
 * taken back first, while the text is still as it was; anything typed since, or a newer step, ends it.
 */
import { afterEach, expect, it, vi } from "vitest";
import { registerController, type ComposerController } from "./controller";
import { noteOutsideStep, takeOutsideStep } from "./outside-step";

let doc: object = {};
const off: (() => void)[] = [];
const editor = (key: string) => off.push(registerController(key, { docToken: () => doc } as unknown as ComposerController));
afterEach(() => {
  for (const f of off.splice(0)) f();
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
