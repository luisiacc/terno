import type { CategoryColor } from "@terno/core";

/** Each palette color's name (plan 383: every host's color picker), as a key (read at render, in the current language). */
export const COLOR_LABEL = {
  rose: "settings.color.rose",
  amber: "settings.color.amber",
  lime: "settings.color.lime",
  emerald: "settings.color.emerald",
  cyan: "settings.color.cyan",
  brown: "settings.color.brown",
  violet: "settings.color.violet",
  slate: "settings.color.slate",
} as const satisfies Record<CategoryColor, string>;
