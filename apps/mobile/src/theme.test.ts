import { CALENDAR_COLORS } from "@terno/client/calendar/colors";
import { contrast } from "@terno/core/color";
import { expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Platform: { OS: "ios" }, useColorScheme: () => "light" }));
const { calendarMark, palettes } = await import("./theme");

it("plan 428: a search's mark holds the ink at AA, and the row's own tones stay apart from it, in both modes", () => {
  for (const p of Object.values(palettes)) {
    expect(contrast(p.ink, p.mark)).toBeGreaterThanOrEqual(4.5);
    // the tint itself stands apart from the page it sits on (Codex code review, 6)
    expect(contrast(p.mark, p.bg)).toBeGreaterThanOrEqual(1.25);
  }
});

it("plan 454: a card holds the row's every tone at AA, pressed too, stands off its canvas, and a mark stands off it", () => {
  for (const p of Object.values(palettes)) {
    for (const ink of [p.ink, p.inkRead, p.byline, p.snippet, p.ink2]) {
      expect(contrast(ink, p.card)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(ink, p.fill)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(p.unread, p.card)).toBeGreaterThanOrEqual(3);
    expect(contrast(p.card, p.canvas)).toBeGreaterThanOrEqual(1.1);
    expect(contrast(p.mark, p.card)).toBeGreaterThanOrEqual(1.25);
    // the pills on the canvas: their words on the card's color and on the chosen tint
    expect(contrast(p.ink2, p.card)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(p.accent, p.pill)).toBeGreaterThanOrEqual(4.5);
  }
});

it("plan 455: every swipe's fill, Star's among them, holds its white word at AA in both modes", () => {
  for (const p of Object.values(palettes)) for (const fill of Object.values(p.swipe)) expect(contrast("#ffffff", fill)).toBeGreaterThanOrEqual(4.5);
});

it("keeps the 24 calendar colors distinct in each phone palette", () => {
  for (const p of Object.values(palettes)) {
    expect(new Set(CALENDAR_COLORS.map((color) => calendarMark(p, color))).size).toBe(24);
  }
});
