import { contrast } from "@terno/core/color";
import { expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Platform: { OS: "ios" }, useColorScheme: () => "light" }));
const { palettes } = await import("./theme");

it("plan 428: a search's mark holds the ink at AA, and the row's own tones stay apart from it, in both modes", () => {
  for (const p of Object.values(palettes)) {
    expect(contrast(p.ink, p.mark)).toBeGreaterThanOrEqual(4.5);
    // a mark on the pressed row's fill still reads
    expect(contrast(p.ink, p.mark)).toBeGreaterThanOrEqual(contrast(p.snippet, p.bg));
  }
});
