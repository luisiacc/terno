import { contrast } from "@terno/core/color";
import { expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Platform: { OS: "ios" }, useColorScheme: () => "light" }));
const { palettes } = await import("./theme");

it("plan 428: a search's mark holds the ink at AA, and the row's own tones stay apart from it, in both modes", () => {
  for (const p of Object.values(palettes)) {
    expect(contrast(p.ink, p.mark)).toBeGreaterThanOrEqual(4.5);
    // the tint itself stands apart from the page it sits on (Codex code review, 6)
    expect(contrast(p.mark, p.bg)).toBeGreaterThanOrEqual(1.25);
  }
});
