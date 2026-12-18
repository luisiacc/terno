import { CALENDAR_COLORS, extraColor, type CalendarColor } from "@terno/client/calendar/colors";
import { categoryColor } from "@terno/core";
import { CategoryDot } from "@terno/ui/components/category-dot";
import type { CSSProperties } from "react";

type Paint = CSSProperties & { "--calendar-color": string; "--calendar-ink": string };

const paints = Object.fromEntries(CALENDAR_COLORS.map((color) => {
  const pair = extraColor(color);
  return [color, {
    "--calendar-color": pair ? `light-dark(${pair[0]}, ${pair[1]})` : `var(--cat-${color})`,
    "--calendar-ink": pair ? "var(--foreground)" : `var(--cat-${color}-ink)`,
  }];
})) as Record<CalendarColor, Paint>;

export const calendarPaint = (color: CalendarColor) => paints[color];
export const calendarTint = "bg-(--calendar-color)/15 text-(color:--calendar-ink) border-(color:--calendar-color)";

export function CalendarDot({ color }: { color: CalendarColor }) {
  return <CategoryDot color={categoryColor(color)} style={calendarPaint(color)} className="bg-(--calendar-color)" />;
}
