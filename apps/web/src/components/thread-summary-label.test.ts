// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
const { offersReply, summaryText } = await import("./thread-summary");

describe("plan 279's panel: Reply only where replying does it", () => {
  it("Reply on questions and on to-dos done by replying; never on a call, a payment or what you wait on", () => {
    expect(offersReply({ kind: "question" })).toBe(true);
    expect(offersReply({ kind: "action" })).toBe(true);
    expect(offersReply({ kind: "action", byReply: false })).toBe(false);
    expect(offersReply({ kind: "waiting" })).toBe(false);
    expect(offersReply({ kind: "date" })).toBe(false);
  });
});


describe("plan 478: Copy keeps each row's day (Codex's critique 3)", () => {
  it("as a date that stays true where it's pasted, unless the row's words give it", () => {
    const now = new Date(2026, 11, 15, 9).getTime();
    const items = [
      { kind: "action" as const, text: "Bring the Q4 deck", messageId: 1, due: "2026-12-17" },
      { kind: "action" as const, text: "Send the screenshots before Dec 17", messageId: 1, due: "2026-12-17" },
      { kind: "question" as const, text: "Can you come?", messageId: 1 },
    ];
    expect(summaryText({ summary: "Hana moved the review.", items }, now)).toBe("Hana moved the review.\nTo do: Bring the Q4 deck (Dec 17)\nTo do: Send the screenshots before Dec 17\nQuestion: Can you come?");
  });
});
