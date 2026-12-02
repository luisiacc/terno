import type { AppSettings } from "@terno/core/rpc";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  const store = new Map<string, string>();
  (globalThis as Record<string, unknown>).localStorage = { setItem: (k: string, v: string) => void store.set(k, v), getItem: (k: string) => store.get(k) ?? null, removeItem: (k: string) => void store.delete(k), clear: () => store.clear() };
});
// the filing itself (and the app it reaches) isn't what's tested: only what its moments count
vi.mock("./categorize", () => ({ onFiled: () => () => {}, onUnfiled: () => () => {} }));
import { setApp } from "~/state/app";
import { countFiled, countUnfiled, DRAG_AFTER, NOTE_AFTER } from "./category-tips";
import { resetTips, tipShown, useTips } from "./tips";

const AI = { provider: "anthropic", model: "claude-sonnet-5-5", local: false, hasKey: true, keyConfirmed: true, keyUnreadable: false, keys: { anthropic: { hasKey: true, keyHint: null }, openai: { hasKey: false, keyHint: null } }, profiles: {}, monthlyLimitUsd: 20 };
const settings = (aiCategorize: boolean) => setApp({ devAi: null, settings: { tips: true, autoCategorize: "auto", aiCategorize, ai: AI } as unknown as AppSettings });
const move = (to: number, left: number[], added = [1]) => ({ categoryId: to, threadIds: [1], addedIds: added, batchId: null, moved: true, left });
const pending = () => useTips.getState().pending;

beforeEach(() => settings(true));
afterEach(() => {
  resetTips();
  setApp({ settings: null });
});

describe("the category tips' moments (plan 333)", () => {
  it("offers the drag tip on the third Move to… that changed something, at the category it went to", () => {
    for (let i = 1; i < DRAG_AFTER; i++) countFiled(move(5, []), "picker");
    // nothing moved (it was there already): not a moment
    countFiled(move(5, [], []), "picker");
    expect(pending()).toBeNull();
    countFiled(move(6, []), "picker");
    expect(pending()).toEqual({ id: "category-drag", target: 6 });
  });

  it("never offers it to someone who drags, and an add isn't a move", () => {
    countFiled(move(5, []), "dnd");
    expect(tipShown("category-drag")).toBe(true);
    resetTips();
    for (let i = 0; i < DRAG_AFTER; i++) countFiled({ ...move(5, []), moved: false }, "picker");
    expect(pending()).toBeNull();
  });

  it("offers the AI note on the second time mail leaves a category, at that category; a move that's both waits with the note's", () => {
    countUnfiled(9);
    expect(pending()).toBeNull();
    countFiled(move(5, [9, 10]), "picker");
    expect(pending()).toEqual({ id: "category-ai-note", target: 9 });
    expect(NOTE_AFTER).toBe(2);
  });

  it("counts what a move left only when the server moved something (the rows on screen may be another window's past)", () => {
    countUnfiled(9);
    countFiled(move(5, [9], []), "picker");
    expect(pending()).toBeNull();
  });

  it("doesn't count the AI note's moments while the AI doesn't read notes", () => {
    settings(false);
    for (let i = 0; i < NOTE_AFTER + 1; i++) countUnfiled(9);
    expect(pending()).toBeNull();
  });
});
