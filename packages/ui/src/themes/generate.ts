import { THEME_TOKENS } from "@terno/core";
import { THEMES, type Theme } from "./registry";

export const GENERATED_HEADER = "/* Generated from packages/ui/src/themes/registry.ts by `pnpm --filter @terno/ui gen:themes`. Do not edit. */";

function block(theme: Theme, selector: string): string {
  const lines = [`  color-scheme: ${theme.mode};`, ...THEME_TOKENS.map((k) => `  --${k}: ${theme.tokens[k]};`)];
  // plan 465: a scene's own colours, in its palette's block alone (no other palette pays for them)
  for (const [k, v] of Object.entries(theme.sceneColors ?? {})) lines.push(`  --scene-${k}: ${v};`);
  return `${selector} {\n${lines.join("\n")}\n}`;
}

/**
 * One `[data-theme="id"]` block per built-in theme. Attribute selectors (not
 * `:root[…]`) so a preview card can nest any theme; `:root` falls back to the
 * default design's light palette (Lumen) before theme.js has run.
 */
export function generateThemesCss(themes: readonly Theme[] = THEMES, rootId = "lumen-light"): string {
  const first = themes.find((t) => t.id === rootId) ?? themes[0];
  if (!first) return `${GENERATED_HEADER}\n`;
  const rest = themes.filter((t) => t !== first);
  return [GENERATED_HEADER, block(first, `:root,\n[data-theme="${first.id}"]`), ...rest.map((t) => block(t, `[data-theme="${t.id}"]`))].join("\n\n") + "\n";
}
