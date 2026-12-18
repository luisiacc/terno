// The first eight marks follow the theme. Calendar also has sixteen named light/dark pairs, shared with the phone.
import { categoryColor, type CategoryColor } from "@terno/core";

const EXTRA = {
  crimson: ["#c82736", "#ff6473"],
  tangerine: ["#db5517", "#ff8241"],
  gold: ["#b38b00", "#f4cf49"],
  forest: ["#237544", "#4bc179"],
  cobalt: ["#3456c5", "#7b96ff"],
  plum: ["#81319c", "#c575dc"],
  coral: ["#d96051", "#fa9282"],
  apricot: ["#cc792f", "#ffb76d"],
  olive: ["#7f8019", "#bdc74b"],
  teal: ["#078578", "#3ccbb9"],
  sky: ["#1185c5", "#55c4fa"],
  orchid: ["#b441a6", "#ef84db"],
  berry: ["#ae255f", "#fb66ac"],
  moss: ["#66853a", "#a5c673"],
  mint: ["#25996a", "#73dab0"],
  periwinkle: ["#7964ce", "#b49cff"],
} as const;

export type CalendarColor = CategoryColor | keyof typeof EXTRA;
export const CALENDAR_COLORS = [
  "crimson", "tangerine", "gold", "forest", "cobalt", "plum",
  "rose", "amber", "lime", "emerald", "cyan", "violet",
  "coral", "apricot", "olive", "teal", "sky", "orchid",
  "berry", "brown", "moss", "mint", "periwinkle", "slate",
] as const satisfies readonly CalendarColor[];

export function extraColor(color: string) {
  return Object.hasOwn(EXTRA, color) ? EXTRA[color as keyof typeof EXTRA] : undefined;
}

export function calendarColorName(raw: string | null): CalendarColor {
  return raw && extraColor(raw) ? raw as keyof typeof EXTRA : categoryColor(raw);
}
