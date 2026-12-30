import { t } from "@terno/i18n";
import { z } from "zod";

/**
 * Theme vocabulary shared by the renderer (the registry in @terno/ui is the
 * source of truth for values), the RPC contract and the backend (which only
 * validates ids). Token names are the CSS custom properties without `--`.
 */
export const THEME_TOKENS = [
  // shadcn (names kept; only values change)
  "background",
  "foreground",
  "card",
  "card-foreground",
  "popover",
  "popover-foreground",
  "primary",
  "primary-foreground",
  "secondary",
  "secondary-foreground",
  "muted",
  "muted-foreground",
  "accent",
  "accent-foreground",
  "destructive",
  "border",
  "input",
  "ring",
  "chart-1",
  "chart-2",
  "chart-3",
  "chart-4",
  "chart-5",
  "sidebar",
  "sidebar-foreground",
  "sidebar-primary",
  "sidebar-primary-foreground",
  "sidebar-accent",
  "sidebar-accent-foreground",
  "sidebar-border",
  "sidebar-ring",
  // Terno email tokens
  "pane",
  "row-hover",
  "row-selected",
  "row-selected-foreground",
  "row-rail",
  "unread",
  "star",
  "success",
  "cat-rose",
  "cat-amber",
  "cat-lime",
  "cat-emerald",
  "cat-cyan",
  "cat-brown",
  "cat-violet",
  "cat-slate",
  // readable text on a category's soft (15%) background
  "cat-rose-ink",
  "cat-amber-ink",
  "cat-lime-ink",
  "cat-emerald-ink",
  "cat-cyan-ink",
  "cat-brown-ink",
  "cat-violet-ink",
  "cat-slate-ink",
  // plan 07: separators, faint surfaces, raised highlights, the draft label, sidebar glyphs, translucent menus
  "hairline",
  "tint",
  "highlight",
  // plan 208: the dark rim around a raised or recessed control (designs/depth.ts)
  "depth-rim",
  "draft-foreground",
  // plan 158: the keyboard's place in a menu or the palette; an enabled control's quieter ink
  "menu-highlight",
  "foreground-soft",
  // plan 193: a one-line row's preview, after its subject: a step from the quiet ink toward the row's
  "row-preview",
  // plan 208 (after relief-r03): a read row's sender and subject, where a design sets them back from unread ones (Relief)
  "row-read",
  // plan 324: What matters' sentences, calmer than a read row's words, above the one-line preview
  "feed-ink",
  // plan 324: What matters' sentences, in medium weight, a step lighter than feed-ink
  "feed-sentence",
  // plan 181: the AI colour (an AI card's spinner and task glyph), the accent where it has colour
  "ai",
  "sidebar-glyph",
  "control-edge",
  "control-edge-hover",
  // plan 435 (after the UI rating): an off switch's track, at 3:1 on the surfaces a switch sits on, in every palette
  "switch-off",
  "popover-glass",
  // plan 584: what a glass design (designs/material.ts) lets through in this palette: the ground's three lights, the list's
  // pane, the reader's, a raised control, a dialog. Each as clear as the palette's own words allow (themes/glass.ts)
  "glow-start",
  "glow-end",
  "glow-top",
  "list-glass",
  "pane-glass",
  "raised-glass",
  "dialog-glass",
  // plan 08: error and "saved" text that reads on tint groups too
  "destructive-ink",
  "success-ink",
  // plan 15: "N unread" text and unread counts drawn as text; the sidebar's accent as text (the Local pill)
  "unread-ink",
  "sidebar-primary-ink",
  // plan 282 (the owner): a link in blue text where the palette's primary isn't a colour (Lumen, Graphite, Relief, Atelier)
  "link",
  // plan 285: Follow-ups' Late pill's words, on a wash of the late line's ink
  "late-ink",
  // chrome
  "overlay",
  "shadow-color",
  "ink-anchor",
  "sidebar-translucent",
  // plan 250: the shell's ground the list and the reader rest on as cards, and its vibrancy
  "shell",
  "shell-translucent",
  // plan 66: a sidebar row under the pointer, a step softer than the selected one
  "sidebar-hover",
  // plan 465: the sidebar's own inks and fills, so a sidebar of another lightness than the page (First Snow's deep green
  // beside a white page) reads: its quiet text, its unread counts, its error text, a field or key on it (the ink at the
  // field's wash) and a quiet button's hover. Each is the page's own by default: no palette before plan 465 changes
  "sidebar-muted",
  "sidebar-count",
  "sidebar-destructive-ink",
  "sidebar-field",
  "sidebar-ghost",
  // the Ask row's waiting dot, a fill on the sidebar (the unread dot's colour by default)
  "sidebar-unread",
  // plan 94: a filled (primary) button under the pointer, a visible step whose text still reads
  "primary-hover",
  // plan 125: BoardUI's danger button, solid: its text, and the lower stop of its top light
  "destructive-foreground",
  "destructive-shade",
  // plan 160: a filled field's wash of ink, deep enough to stand off the list; a composer's ring and dividers
  "field",
  "draft-edge",
  // plan 161: a tint card's edge where its tint doesn't stand off what it sits on (a dialog, in dark)
  "card-edge",
  // HTML mail
  "mail-paper",
  "mail-ink",
  "mail-link",
] as const;
export type ThemeToken = (typeof THEME_TOKENS)[number];

export const THEME_MODES = ["light", "dark"] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

/** Built-in themes (values live in @terno/ui/themes/registry; a test keeps both in sync). */
export const BUILTIN_THEMES = [
  { id: "terno-light", mode: "light" },
  { id: "apple-light", mode: "light" },
  { id: "solarized-light", mode: "light" },
  { id: "gruvbox-light", mode: "light" },
  { id: "github-light", mode: "light" },
  { id: "catppuccin-latte", mode: "light" },
  { id: "lumen-light", mode: "light" },
  { id: "atelier-light", mode: "light" },
  { id: "luma-light", mode: "light" },
  { id: "graphite-light", mode: "light" },
  { id: "relief-light", mode: "light" },
  { id: "prism-light", mode: "light" },
  // plan 465: the Christmas palettes, light only (each draws a scene in its sidebar)
  { id: "first-snow-light", mode: "light" },
  { id: "glass-bauble-light", mode: "light" },
  { id: "terno-dark", mode: "dark" },
  { id: "dracula", mode: "dark" },
  { id: "monokai", mode: "dark" },
  { id: "tokyo-night", mode: "dark" },
  { id: "gruvbox-dark", mode: "dark" },
  { id: "nord", mode: "dark" },
  { id: "github-dark", mode: "dark" },
  { id: "catppuccin-mocha", mode: "dark" },
  { id: "lumen-dark", mode: "dark" },
  { id: "atelier-dark", mode: "dark" },
  { id: "luma-dark", mode: "dark" },
  { id: "graphite-dark", mode: "dark" },
  { id: "relief-dark", mode: "dark" },
  { id: "prism-dark", mode: "dark" },
] as const satisfies readonly { id: string; mode: ThemeMode }[];
export type BuiltinThemeId = (typeof BUILTIN_THEMES)[number]["id"];
export const BUILTIN_THEME_IDS = BUILTIN_THEMES.map((t) => t.id) as BuiltinThemeId[];
export const DEFAULT_THEME: Record<ThemeMode, BuiltinThemeId> = { light: "terno-light", dark: "terno-dark" };

/** Ids of the default themes from when the app was called Única: settings, custom themes and exports saved then still name them. */
export const LEGACY_THEME_IDS: Readonly<Record<string, BuiltinThemeId>> = { "unica-light": "terno-light", "unica-dark": "terno-dark" };

/** A theme id as it is named now (legacy ids map to their successors; anything else is returned as is). */
export function canonicalThemeId(id: string): string {
  return Object.hasOwn(LEGACY_THEME_IDS, id) ? LEGACY_THEME_IDS[id]! : id;
}

export function builtinMode(id: string): ThemeMode | null {
  return BUILTIN_THEMES.find((t) => t.id === id)?.mode ?? null;
}

/** Custom themes are referenced from settings as `custom:<id>`. */
export const CUSTOM_PREFIX = "custom:";

const NUM = String.raw`(?:\d+(?:\.\d+)?|\.\d+)`;
/**
 * Numbers only: `#rgb[a]`, `#rrggbb[aa]` or `oklch(L C H [/ a])`. Nothing that
 * could close a declaration or reach out (`;`, `{`, `url(`, `var(`) matches.
 * Issue messages are built when a check fails, so the renderer (which shows
 * them) gets its own language.
 */
export const THEME_COLOR_RE = new RegExp(String.raw`^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|oklch\(\s*${NUM}%?\s+${NUM}\s+${NUM}(?:deg)?\s*(?:\/\s*${NUM}%?\s*)?\))$`, "i");
export const themeColor = z.string().trim().max(64).regex(THEME_COLOR_RE, { error: () => t("errors.theme.color") });

export const MAX_CUSTOM_THEMES = 20;
export const MAX_CUSTOM_THEMES_BYTES = 16 * 1024;

/**
 * Tokens a palette no longer has, and the slot that took their place (plan 194: brown took indigo's). A saved theme
 * keeps what it set there: the categories that were indigo are brown now, and keep the user's own color.
 */
const RETIRED_TOKENS: Readonly<Record<string, ThemeToken>> = { "cat-indigo": "cat-brown", "cat-indigo-ink": "cat-brown-ink" };
/** A theme's tokens with retired names under their successors (one the theme set itself wins); anything else as given. */
export function upgradeThemeTokens<T>(tokens: T): T {
  if (!tokens || typeof tokens !== "object" || Array.isArray(tokens) || !Object.keys(tokens).some((k) => Object.hasOwn(RETIRED_TOKENS, k))) return tokens;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(tokens)) if (!Object.hasOwn(RETIRED_TOKENS, k)) out[k] = v;
  for (const [k, v] of Object.entries(tokens)) if (Object.hasOwn(RETIRED_TOKENS, k)) out[RETIRED_TOKENS[k]!] ??= v;
  return out as T;
}

export const customThemeSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]{1,40}$/, { error: () => t("errors.theme.id") }),
    name: z.string().trim().min(1).max(40),
    mode: z.enum(THEME_MODES),
    extends: z.preprocess((v) => (typeof v === "string" ? canonicalThemeId(v) : v), z.enum(BUILTIN_THEME_IDS as [BuiltinThemeId, ...BuiltinThemeId[]])),
    tokens: z.preprocess(upgradeThemeTokens, z.partialRecord(z.enum(THEME_TOKENS), themeColor)).refine((tokens) => Object.keys(tokens).length > 0, { error: () => t("errors.theme.noColors") }),
  })
  .strict()
  .refine((theme) => builtinMode(theme.extends) === theme.mode, { error: () => t("errors.theme.baseMode"), path: ["extends"] });
export type CustomTheme = z.output<typeof customThemeSchema>;

function utf8Bytes(s: string): number {
  let n = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

export const customThemesSchema = z
  .array(customThemeSchema)
  .max(MAX_CUSTOM_THEMES, { error: () => t("errors.theme.max", { max: MAX_CUSTOM_THEMES }) })
  .refine((list) => new Set(list.map((theme) => theme.id)).size === list.length, { error: () => t("errors.theme.duplicateIds") })
  .refine((list) => utf8Bytes(JSON.stringify(list)) <= MAX_CUSTOM_THEMES_BYTES, { error: () => t("errors.theme.tooBig") });

/**
 * Designs (plan 15): typography, shape, density and component variants; the
 * values live in @terno/ui/designs (a test keeps both lists in sync).
 */
export const DESIGN_IDS = ["macos", "atelier", "lumen", "luma", "graphite", "relief", "prism"] as const;
export type DesignId = (typeof DESIGN_IDS)[number];
export const DEFAULT_DESIGN: DesignId = "atelier";
/** lightTheme/darkTheme: "the design's own palette" ("Style colors"), the default */
export const DESIGN_PALETTE = "design";

export function isDesignId(v: unknown): v is DesignId {
  return typeof v === "string" && (DESIGN_IDS as readonly string[]).includes(v);
}

/**
 * Plan 245: the fonts a style can take instead of its own, all bundled (the
 * stacks live in @terno/ui/designs/typefaces; tests keep both lists and
 * public/theme.js's copy in sync).
 */
export const FONT_IDS = ["system", "inter", "geist", "figtree", "instrument-sans"] as const;
export type FontId = (typeof FONT_IDS)[number];
export function isFontId(v: unknown): v is FontId {
  return typeof v === "string" && (FONT_IDS as readonly string[]).includes(v);
}

/** Plan 248: a font installed on the computer, by its family name. */
export const LOCAL_FONT_PREFIX = "local:";
export type LocalFont = `local:${string}`;
/** A style's font (plan 248): a bundled one, or a family installed on the computer. */
export type StyleFont = FontId | LocalFont;
/** Plan 245: the font each style was given; a style without an entry draws its own. */
export type DesignFonts = Partial<Record<DesignId, StyleFont>>;

/**
 * A family's name is only ever a name, never CSS (it is quoted into a font stack): 1–100 characters, none of
 * `"'\;{}<>` or control characters, no space at either end. public/theme.js keeps a copy (a test compares them).
 */
// oxlint-disable-next-line no-control-regex -- a family's name refuses control characters
export const LOCAL_FAMILY_RE = /^(?! )[^"'\\;{}<>\u0000-\u001f\u007f]{1,100}(?<! )$/;

export function isLocalFamily(v: unknown): v is string {
  return typeof v === "string" && LOCAL_FAMILY_RE.test(v);
}

export function isStyleFont(v: unknown): v is StyleFont {
  return isFontId(v) || (typeof v === "string" && v.startsWith(LOCAL_FONT_PREFIX) && isLocalFamily(v.slice(LOCAL_FONT_PREFIX.length)));
}

/** The family a style font names, or null for a bundled one. */
export function localFamily(font: StyleFont): string | null {
  return font.startsWith(LOCAL_FONT_PREFIX) ? font.slice(LOCAL_FONT_PREFIX.length) : null;
}

export const localFont = (family: string): LocalFont => `${LOCAL_FONT_PREFIX}${family}`;

/** The mode a theme id belongs to, or null when it names nothing (unknown or deleted custom theme). */
export function themeMode(id: string, custom: readonly CustomTheme[]): ThemeMode | null {
  if (id.startsWith(CUSTOM_PREFIX)) return custom.find((t) => t.id === id.slice(CUSTOM_PREFIX.length))?.mode ?? null;
  return builtinMode(id);
}

/** May `id` fill the `mode` slot: "Style colors" fits both, a palette only its own mode. */
export function fitsMode(id: string, mode: ThemeMode, custom: readonly CustomTheme[]): boolean {
  return id === DESIGN_PALETTE || themeMode(id, custom) === mode;
}

/** Plan 138: the palettes each style was left with (the style in use reads the lightTheme/darkTheme slots). */
export type DesignPalettes = Partial<Record<DesignId, Record<ThemeMode, string>>>;

/**
 * A style switch as a settings change (plan 138): the palettes in use stay with
 * the style being left, and the new one takes back what it was left with. A
 * style with nothing kept, or whose custom palette was deleted since, has its
 * own colors.
 */
export function switchDesign(s: { design: DesignId; lightTheme: string; darkTheme: string; designPalettes: DesignPalettes; customThemes: readonly CustomTheme[] }, design: DesignId) {
  const kept = s.designPalettes[design];
  const back = (mode: ThemeMode) => {
    const id = kept?.[mode];
    return id && fitsMode(id, mode, s.customThemes) ? id : DESIGN_PALETTE;
  };
  return { design, lightTheme: back("light"), darkTheme: back("dark"), designPalettes: { ...s.designPalettes, [s.design]: { light: s.lightTheme, dark: s.darkTheme } } };
}

export const MOTION_STEPS = [0, 50, 75, 100] as const;
export type MotionMs = (typeof MOTION_STEPS)[number];
