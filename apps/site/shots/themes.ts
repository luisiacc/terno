import type { BuiltinThemeId, DesignId } from "@terno/core";

// Shared by the capture runner and the gallery. A filename can refer to two unrelated palettes.
export const THEME_PAIRS = [
  { name: "inbox-macos", design: "macos", palette: { light: "terno-light", dark: "terno-dark" } },
  { name: "inbox-lumen", design: "lumen", palette: { light: "lumen-light", dark: "lumen-dark" } },
  { name: "inbox-atelier", design: "atelier", palette: { light: "atelier-light", dark: "atelier-dark" } },
  { name: "inbox-luma", design: "luma", palette: { light: "luma-light", dark: "luma-dark" } },
  { name: "inbox-graphite", design: "graphite", palette: { light: "graphite-light", dark: "graphite-dark" } },
  { name: "inbox-relief", design: "relief", palette: { light: "relief-light", dark: "relief-dark" } },
  { name: "inbox-prism", design: "prism", palette: { light: "prism-light", dark: "prism-dark" } },
  { name: "palette-dracula", design: "macos", palette: { light: "apple-light", dark: "dracula" } },
  { name: "palette-nord", design: "lumen", palette: { light: "terno-light", dark: "nord" } },
  { name: "palette-solarized", design: "macos", palette: { light: "solarized-light", dark: "tokyo-night" } },
  { name: "palette-catppuccin", design: "lumen", palette: { light: "catppuccin-latte", dark: "catppuccin-mocha" } },
  { name: "palette-gruvbox", design: "atelier", palette: { light: "gruvbox-light", dark: "gruvbox-dark" } },
  { name: "palette-github", design: "graphite", palette: { light: "github-light", dark: "github-dark" } },
  { name: "palette-monokai", design: "relief", palette: { dark: "monokai" } },
] as const satisfies readonly { name: string; design: DesignId; palette: { light?: BuiltinThemeId; dark: BuiltinThemeId } }[];

// Alternate bright and dark windows so neighbors stay distinct as the deck wraps.
const order: BuiltinThemeId[] = [
  "nord", "solarized-light", "dracula", "graphite-light", "tokyo-night", "gruvbox-light",
  "catppuccin-mocha", "prism-light", "prism-dark", "relief-light", "github-dark", "atelier-light", "monokai", "lumen-light",
  "graphite-dark", "catppuccin-latte", "terno-dark", "apple-light", "luma-dark", "github-light",
  "gruvbox-dark", "terno-light", "relief-dark", "atelier-dark", "lumen-dark", "luma-light",
];

export const THEME_SLIDES = order.map((id) => {
  const pair = THEME_PAIRS.find(({ palette }) => palette.dark === id || ("light" in palette && palette.light === id))!;
  const mode = pair.palette.dark === id ? "dark" : "light";
  return { id, design: pair.design, mode, shot: pair.name, base: `${pair.name}-${mode}` } as const;
});
