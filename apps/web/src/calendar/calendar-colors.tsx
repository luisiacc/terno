import { CALENDAR_COLORS, extraColor, type CalendarColor } from "@terno/client/calendar/colors";
import { categoryColor } from "@terno/core";
import { CategoryDot } from "@terno/ui/components/category-dot";
import { cn } from "@terno/ui/lib/utils";
import type { CSSProperties } from "react";

type Paint = CSSProperties & { "--calendar-color": string };

const paints = Object.fromEntries(CALENDAR_COLORS.map((color) => {
  const pair = extraColor(color);
  return [color, {
    "--calendar-color": pair ? `light-dark(${pair[0]}, ${pair[1]})` : `var(--cat-${color})`,
  }];
})) as Record<CalendarColor, Paint>;

export const calendarPaint = (color: CalendarColor) => paints[color];
/** Every event's one fill, opaque on the page: what's over is quieter by its fill, never by its ink (plan 529). */
export const calendarFill = (past: boolean) => cn("text-foreground", past
  ? "bg-[color-mix(in_srgb,var(--calendar-color)_12%,var(--background))]"
  : "bg-[color-mix(in_srgb,var(--calendar-color)_25%,var(--background))]");

export function CalendarDot({ color }: { color: CalendarColor }) {
  return <CategoryDot color={categoryColor(color)} style={calendarPaint(color)} className="bg-(--calendar-color)" />;
}
