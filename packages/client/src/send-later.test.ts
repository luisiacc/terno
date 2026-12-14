import { sendLaterTomorrow } from "@terno/core";
import { expect, it } from "vitest";
import { askedSend, canWaitForReply, sendLaterChoices, sendsAt } from "./send-later";

it("only a reply still in its conversation can wait for an answer (sent from another account it has none: Codex code review #1)", () => {
  expect(canWaitForReply({ mode: "reply", inReplyToMessageId: 9, threadId: 3 })).toBe(true);
  expect(canWaitForReply({ mode: "replyAll", inReplyToMessageId: 9, threadId: 3 })).toBe(true);
  expect(canWaitForReply({ mode: "reply", inReplyToMessageId: 9, threadId: null })).toBe(false);
  expect(canWaitForReply({ mode: "forward", inReplyToMessageId: null, threadId: 3 })).toBe(false);
  expect(canWaitForReply({ mode: "new", inReplyToMessageId: null, threadId: null })).toBe(false);
});

it("plan 449: an asked time only while ahead, Send now beside an exact one, Pick a date… from the current time while it's ahead", () => {
  const now = new Date(2026, 11, 13, 9, 0).getTime();
  const tomorrow = sendLaterTomorrow(new Date(now));
  expect(sendLaterChoices(now)).toEqual({ asked: null, nowToo: false, tomorrow, pickStart: tomorrow });
  expect(sendLaterChoices(now, { asked: { at: now + 60_000, exact: true } })).toMatchObject({ asked: now + 60_000, nowToo: true });
  expect(sendLaterChoices(now, { asked: { at: now + 60_000, exact: false } })).toMatchObject({ asked: now + 60_000, nowToo: false });
  expect(sendLaterChoices(now, { asked: { at: now, exact: true } })).toMatchObject({ asked: null, nowToo: false });
  expect(sendLaterChoices(now, { current: now + 5_000 }).pickStart).toBe(now + 5_000);
  expect(sendLaterChoices(now, { current: now - 5_000 }).pickStart).toBe(tomorrow);
});

it("Send itself schedules only a time the sentence named exactly, while it's ahead (plan 448)", () => {
  expect(sendsAt({ at: 2_000, exact: true }, 1_000)).toBe(2_000);
  expect(sendsAt({ at: 2_000, exact: false }, 1_000)).toBeNull();
  expect(sendsAt({ at: 2_000, exact: true }, 2_000)).toBeNull();
  expect(sendsAt(null, 1_000)).toBeNull();
});

it("plan 448 (Codex's code review, 1 and 7): Send takes the time it shows, with Don't send if they reply when it's on for a reply", () => {
  expect(askedSend(2_000, { reply: true, unlessReply: true })).toEqual({ at: 2_000, unlessReply: true });
  expect(askedSend(2_000, { reply: false, unlessReply: true })).toEqual({ at: 2_000 });
  expect(askedSend(2_000, { reply: true, unlessReply: false })).toEqual({ at: 2_000 });
  // the time shown, even gone by: sendDraft refuses it, rather than sending at once under a label that promised later
  expect(askedSend(2_000, { reply: false, unlessReply: false })?.at).toBe(2_000);
  expect(askedSend(null, { reply: true, unlessReply: true })).toBeUndefined();
});
