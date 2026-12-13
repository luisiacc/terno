import { describe, expect, it } from "vitest";
import { canWaitForReply, loadUnlessReply, saveUnlessReply } from "./send-later";

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};

describe("Don't send if they reply, remembered on this device (plan 435)", () => {
  it("off until turned on; on is kept, off leaves nothing stored", () => {
    const s = memory();
    expect(loadUnlessReply(s)).toBe(false);
    saveUnlessReply(true, s);
    expect(loadUnlessReply(s)).toBe(true);
    saveUnlessReply(false, s);
    expect(loadUnlessReply(s)).toBe(false);
    expect(s.m.size).toBe(0);
  });

  it("storage that refuses (private mode) reads as off and keeps nothing", () => {
    const refusing = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); }, removeItem: () => { throw new Error("denied"); } };
    expect(loadUnlessReply(refusing)).toBe(false);
    expect(() => saveUnlessReply(true, refusing)).not.toThrow();
    expect(loadUnlessReply(null)).toBe(false);
  });
});

it("only a reply still in its conversation can wait for an answer (sent from another account it has none: Codex code review #1)", () => {
  expect(canWaitForReply({ mode: "reply", inReplyToMessageId: 9, threadId: 3 })).toBe(true);
  expect(canWaitForReply({ mode: "replyAll", inReplyToMessageId: 9, threadId: 3 })).toBe(true);
  expect(canWaitForReply({ mode: "reply", inReplyToMessageId: 9, threadId: null })).toBe(false);
  expect(canWaitForReply({ mode: "forward", inReplyToMessageId: null, threadId: 3 })).toBe(false);
  expect(canWaitForReply({ mode: "new", inReplyToMessageId: null, threadId: null })).toBe(false);
});
