import { THEME_TOKENS } from "@terno/core";
import { formatOklch, parseColor } from "./color";
import { glassStrength, glassTokens, type GlassStrength } from "./glass";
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

/** Plan 585: a palette's glass, worked out from its own colours */
export const strengthOf = (theme: Theme): GlassStrength => glassStrength((k) => parseColor(theme.tokens[k]), { mode: theme.mode, vibrancy: theme.vibrancy, scene: !!theme.scene });

/** The built-in palettes' glass as glass.generated.ts holds it, so launching works nothing out */
export function generateGlass(themes: readonly Theme[] = THEMES): string {
  const lines = themes.map((t) => {
    const { light, pane, dialog } = strengthOf(t);
    return `  "${t.id}": { light: ${light}, pane: ${pane}, dialog: ${dialog} },`;
  });
  return `// Generated from packages/ui/src/themes/registry.ts by \`pnpm --filter @terno/ui gen:themes\`. Do not edit.\nimport type { GlassStrength } from "./glass";\n\nexport const GLASS: Partial<Record<string, GlassStrength>> = {\n${lines.join("\n")}\n};\n`;
}

/** The registry with its glass worked out anew (gen:themes: what the module read may be the last palette's) */
export const withGlass = (themes: readonly Theme[] = THEMES): Theme[] =>
  themes.map((t) => ({ ...t, tokens: { ...t.tokens, ...Object.fromEntries(Object.entries(glassTokens((k) => parseColor(t.tokens[k]), strengthOf(t))).map(([k, v]) => [k, formatOklch(v)])) } }));
