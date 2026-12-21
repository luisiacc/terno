import { CALENDAR_COLORS, extraColor } from "@terno/client/calendar/colors";
import type { ThemeToken } from "@terno/core";
import { contrast, parseColor, withAlpha } from "@terno/ui/themes/color";
import { THEMES } from "@terno/ui/themes/registry";
import { expect, it } from "vitest";
import { calendarFill } from "./calendar-colors";

// plan 529: an event's words are the page's own ink on its fill, in every palette and calendar color
it("event words hold 4.5:1 on upcoming and past fills", () => {
  const fails: string[] = [];
  for (const past of [false, true]) {
    const share = Number(/(\d+)%/.exec(calendarFill(past))![1]) / 100;
    for (const { id, mode, tokens } of THEMES) for (const color of CALENDAR_COLORS) {
      const mark = extraColor(color)?.[mode === "dark" ? 1 : 0] ?? tokens[`cat-${color}` as ThemeToken];
      const ratio = contrast(parseColor(tokens.foreground), withAlpha(parseColor(mark), share), tokens.background);
      if (ratio < 4.5) fails.push(`${id} ${color} ${share}: ${ratio.toFixed(2)}`);
    }
  }
  expect(fails).toEqual([]);
});
