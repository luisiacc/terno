import { t } from "@terno/i18n";
import { DEFAULT_THEME, THEME_TOKENS, type BuiltinThemeId, type CustomTheme, type ThemeMode, type ThemeToken } from "@terno/core";
import { CAT_NAMES, FIELD_WASH, GLASS_BACKDROPS, GLASS_TEXT, HAIRLINE_FLOOR, TINT_FLOOR } from "./constants";
import { glassStrength, glassTokens, type GlassStrength } from "./glass";
import { GLASS } from "./glass.generated";
import { composite, contrast, formatOklch, mixOklab, oklchToRgb, parseColor, rgbToOklch, withAlpha, type Oklch } from "./color";

export { CAT_NAMES, FIELD_WASH, GLASS_BACKDROPS, GLASS_TEXT, HAIRLINE_FLOOR, TINT_FLOOR };

/** plan 181: the least chroma an accent needs to be the AI colour; under it the AI colour is Terno's indigo */
export const AI_MIN_CHROMA = 0.1;

/**
 * The theme registry: the source of truth for every color in the app.
 * `themes.generated.css` is generated from it (see generate.ts); a test keeps
 * the two in sync and another checks WCAG AA for every theme.
 *
 * Values are oklch "L C H [/ a]". Each theme declares the base tokens below;
 * derive() fills in the rest unless the theme overrides them.
 */
const BASE = [
  "background",
  "foreground",
  "pane",
  "card",
  "popover",
  "sidebar",
  "muted",
  "muted-foreground",
  "accent",
  "accent-foreground",
  "border",
  "input",
  "primary",
  "primary-foreground",
  "destructive",
  "success",
  "unread",
  "star",
  "row-hover",
  "row-selected",
  "row-selected-foreground",
  "sidebar-accent",
] as const satisfies readonly ThemeToken[];


type BaseInput = Record<(typeof BASE)[number], string>;

export interface ThemeInput {
  id: BuiltinThemeId;
  name: string;
  mode: ThemeMode;
  /** the macOS sidebar shows the window's native vibrancy through a translucent sidebar */
  vibrancy: boolean;
  tokens: BaseInput;
  /** rose, amber, lime, emerald, cyan, brown, violet, slate */
  cats: readonly [string, string, string, string, string, string, string, string];
  /** any derived token, set explicitly */
  overrides?: Partial<Record<ThemeToken, string>>;
  /** plan 465: a drawing in the sidebar (the Christmas palettes), and the colours only it uses, as `--scene-<name>` */
  scene?: { id: SceneId; colors: Record<string, string> };
}

/** Plan 465: the drawings a palette may put in its sidebar (apps/web's sidebar-scene/) */
export const SCENES = ["first-snow", "glass-bauble"] as const;
export type SceneId = (typeof SCENES)[number];

export interface Theme {
  id: string;
  name: string;
  mode: ThemeMode;
  vibrancy: boolean;
  /** every token, as a CSS color */
  tokens: Record<ThemeToken, string>;
  /** plan 465: the sidebar's drawing, and its own colours (CSS colors, by name: `--scene-<name>` in the palette's block) */
  scene?: SceneId;
  sceneColors?: Record<string, string>;
}

const p = parseColor;

/** The lowest alpha ≥ min (in .05 steps) at which `color` reaches `ratio` on `surface` (itself composited over `base` when translucent). */
function alphaOver(color: Oklch, surface: string, base: string, ratio: number, min: number): number {
  for (let a = min; a < 1; a = Math.round((a + 0.05) * 100) / 100) {
    if (contrast(withAlpha(color, a), surface, base) >= ratio) return a;
  }
  return 1;
}

/**
 * Badge and avatar text: the category color pulled toward the theme's ink
 * anchor (60/40 in OKLab), further only if 4.5:1 on its 15% tint needs it.
 */
function inkFor(cat: Oklch, anchor: Oklch, surfaces: string[]): Oklch {
  for (let t = 0.4; t <= 1; t = Math.round((t + 0.05) * 100) / 100) {
    const ink = mixOklab(cat, anchor, t);
    if (surfaces.every((s) => contrast(ink, withAlpha(cat, 0.15), s) >= 4.5)) return ink;
  }
  return anchor;
}

/**
 * `color` stepped in lightness (away from the surfaces) until it reaches
 * `ratio` on every one of them; `fallback` if no step does.
 */
function stepUntil(color: Oklch, surfaces: string[], ratio: number, base: string, fallback: Oklch, darker: boolean): Oklch {
  for (let i = 0; i <= 60; i++) {
    const c = { ...color, l: Math.max(0, Math.min(1, color.l + (darker ? -0.01 : 0.01) * i)) };
    if (surfaces.every((s) => contrast(c, s, base) >= ratio)) return c;
  }
  return fallback;
}

/** The lowest popover alpha in [.88, 1] (.02 steps) at which every glass text pair passes 4.5:1 over both backdrops. */
export function glassAlpha(popover: Oklch, texts: Oklch[]): number {
  for (let a = 0.88; a < 1; a = Math.round((a + 0.02) * 100) / 100) {
    const glass = withAlpha(popover, a);
    if (GLASS_BACKDROPS.every((b) => texts.every((t) => contrast(t, glass, formatOklch(p(b))) >= 4.5))) return a;
  }
  return 1;
}

/** The least alpha in [from, to] (0.005 steps) at which `ok` holds for the ink at that alpha; `to` if none. */
function inkAlpha(ink: Oklch, from: number, to: number, ok: (c: Oklch) => boolean): Oklch {
  for (let a = from; a < to; a = Math.round((a + 0.005) * 1000) / 1000) if (ok(withAlpha(ink, a))) return withAlpha(ink, a);
  return withAlpha(ink, to);
}

/** Fills in every token a theme doesn't declare. `glass`: how much a built-in palette lets through, worked out ahead (glass.generated.ts): nobody waits for it at launch */
export function derive(input: Pick<ThemeInput, "mode" | "tokens" | "cats" | "overrides">, glass?: GlassStrength): Record<ThemeToken, string> {
  const t = input.tokens;
  const light = input.mode === "light";
  const out: Partial<Record<ThemeToken, Oklch>> = {};
  for (const k of BASE) out[k] = p(t[k]);
  CAT_NAMES.forEach((name, i) => (out[`cat-${name}`] = p(input.cats[i]!)));
  const set = (k: ThemeToken, v: Oklch | string) => {
    out[k] = typeof v === "string" ? p(v) : v;
  };
  const o = (k: ThemeToken) => out[k]!;
  for (const [k, v] of Object.entries(input.overrides ?? {})) set(k as ThemeToken, v);
  const def = (k: ThemeToken, v: () => Oklch | string) => {
    if (!out[k]) set(k, v());
  };

  const opaquePopover = () => (o("popover").alpha < 1 ? rgbToOklch(composite(oklchToRgb(o("popover")), { ...oklchToRgb(o("background")), alpha: 1 })) : o("popover"));
  def("card-foreground", () => o("foreground"));
  def("popover-foreground", () => o("foreground"));
  def("secondary", () => o("muted"));
  def("secondary-foreground", () => o("foreground"));
  def("sidebar-foreground", () => o("foreground"));
  def("sidebar-accent-foreground", () => o("foreground"));
  def("sidebar-primary", () => o("primary"));
  def("sidebar-primary-foreground", () => o("primary-foreground"));
  def("sidebar-border", () => o("border"));
  def("row-rail", () => o("primary"));
  // plan 181 (the owner: "nice colors for the icon, instead of just black and white"): the AI colour (an AI card's spinner and
  // task glyph) is the accent where the accent has colour, and Terno's own indigo where it's an ink or a grey (Lumen, Graphite, Atelier, muted Gruvbox and Nord)
  def("ai", () => (o("primary").c >= AI_MIN_CHROMA ? o("primary") : light ? "0.56 0.19 268" : "0.7 0.16 268"));
  const bg = formatOklch(o("background"));
  def("chart-1", () => o("primary"));
  def("chart-2", () => o("cat-emerald"));
  def("chart-3", () => o("cat-amber"));
  def("chart-4", () => o("cat-rose"));
  def("chart-5", () => o("cat-slate"));
  def("overlay", () => (light ? "0 0 0 / 16%" : "0 0 0 / 60%"));
  def("shadow-color", () => (light ? "0 0 0 / 10%" : "0 0 0 / 40%"));
  def("ink-anchor", () => (light ? "0.2 0.01 265" : "0.98 0 0"));
  // plan 158: in dark, a sheet of paper in low light rather than the brightest thing on screen
  def("mail-paper", () => (light ? o("background") : "0.9 0.004 85"));
  def("mail-ink", () => "0.24 0.01 265");
  def("mail-link", () => "0.5 0.18 265");
  def("sidebar-translucent", () => withAlpha(o("sidebar"), light ? 0.72 : 0.62));
  // plan 250: the shell's ground is the sidebar's; in dark a touch deeper, as the same step under the cards reads as less
  // there (only the ground moves: the cards keep their fills, and ink on the sidebar gains contrast)
  // always derived, never a theme's own: the sidebar's ink and hover are checked against the sidebar, which this only deepens
  set("shell", light ? o("sidebar") : { ...o("sidebar"), l: Math.max(0, Math.round((o("sidebar").l - 0.02) * 1000) / 1000) });
  set("shell-translucent", withAlpha(o("shell"), light ? 0.72 : 0.62));
  // plan 66: the selected fill at 60% of its opacity, so it stays translucent over vibrancy like the fill it echoes
  def("sidebar-hover", () => withAlpha(o("sidebar-accent"), Math.round(o("sidebar-accent").alpha * 0.6 * 1000) / 1000));
  // plan 07
  def("hairline", () => withAlpha(o("foreground"), 0.11));
  def("highlight", () => (light ? "1 0 0 / 16%" : "1 0 0 / 6%"));
  def("depth-rim", () => (light ? "0 0 0 / 24%" : "0 0 0 / 60%"));
  def("tint", () => {
    // a faint shift toward the ink, smaller until text on it still reads
    for (let t = light ? 0.045 : 0.07; t > 0; t = Math.round((t - 0.005) * 1000) / 1000) {
      const c = mixOklab(o("background"), o("foreground"), t);
      if (contrast(o("muted-foreground"), c, bg) >= 4.5 && contrast(o("foreground"), c, bg) >= 4.5) return c;
    }
    return o("background");
  });
  // plan 118's field: the ink at 7%, in every palette. Plan 160 deepened it per palette until it stood 1.35:1 off the list;
  // the owner found those fields too dark and chose the lighter wash back (2026-11-08, contrast.ts FIELD_FLOOR)
  def("field", () => withAlpha(o("foreground"), FIELD_WASH));
  // plan 160: a composer's ring and its field dividers: the hairline's ink, deep enough to separate the form from the reader
  // (and Lumen's card) at HAIRLINE_FLOOR
  def("draft-edge", () => inkAlpha(o("foreground"), 0.11, 0.3, (c) => (["background", "card"] as const).every((k) => contrast(c, formatOklch(o(k)), bg) >= HAIRLINE_FLOOR)));
  // plan 161: the same hairline for a tint card in a dialog, where the tint is a step off the popover at most (dark), and
  // Today's digest row; a hairline's step from a tint inside it and from the page outside it (plan 181: AI cards have no ring)
  def("card-edge", () => {
    const onTint = (c: Oklch) => formatOklch(rgbToOklch(composite(oklchToRgb(c), { ...oklchToRgb(o("tint")), alpha: 1 })));
    return inkAlpha(o("foreground"), 0.11, 0.3, (c) =>
      [formatOklch(opaquePopover()), formatOklch(o("tint")), formatOklch(o("background")), formatOklch(o("card"))].every((k) => contrast(c, k, bg) >= HAIRLINE_FLOOR) &&
      (["background", "card"] as const).every((k) => contrast(onTint(c), formatOklch(o(k)), bg) >= HAIRLINE_FLOOR),
    );
  });
  def("draft-foreground", () =>
    stepUntil(o("destructive"), ["background", "row-hover", "row-selected", "accent"].map((k) => formatOklch(o(k as ThemeToken))), 4.5, bg, o("foreground"), light),
  );
  // plan 285 (the owner's pick): Follow-ups' Late pill, words on a 10% wash of the late line's ink: that ink, stepped toward
  // the row's until it holds AA on the wash over every fill a row has (the ink alone is only held to 4.5 on the fills)
  def("late-ink", () => {
    const wash = oklchToRgb(withAlpha(o("draft-foreground"), 0.1));
    const ground = { ...oklchToRgb(o("background")), alpha: 1 };
    const fills = (["background", "pane", "row-hover", "row-selected"] as const).map((k) => formatOklch(rgbToOklch(composite(wash, { ...composite(oklchToRgb(o(k)), ground), alpha: 1 }))));
    return stepUntil(o("draft-foreground"), fills, 4.5, bg, o("foreground"), light);
  });
  // plan 158: a quiet control that's still plainly enabled: the ink, at most a quarter of the way to the ground, as far as it still reads
  // (plan 297: on dialogs too, the setup's Pro rows not chosen)
  def("foreground-soft", () => {
    for (let t = 0.25; t > 0; t = Math.round((t - 0.01) * 100) / 100) {
      const c = mixOklab(o("foreground"), o("background"), t);
      if (["background", "card", "popover"].every((k) => contrast(c, formatOklch(o(k as ThemeToken)), bg) >= 4.5)) return c;
    }
    return o("foreground");
  });
  // plan 193 (the owner): a one-line row's preview flows on after its subject, so it reads a step darker than the quiet ink
  // (toward the row's ink, so never less contrast than muted text), still plainly apart from the subject
  // (a custom theme's inverted selection can sit nearer the ink: there it steps less, at worst the quiet ink itself)
  def("row-preview", () => {
    const fills = (["background", "pane", "row-hover", "row-selected"] as const).map((k) => formatOklch(o(k)));
    // on each fill, AA, or the quiet ink's own contrast where that is already short of it
    const floor = fills.map((f) => Math.min(4.5, contrast(o("muted-foreground"), f, bg)));
    for (let t = 0.3; t > 0; t = Math.round((t - 0.05) * 100) / 100) {
      const c = mixOklab(o("muted-foreground"), o("foreground"), t);
      if (fills.every((f, i) => contrast(c, f, bg) >= floor[i]!)) return c;
    }
    return o("muted-foreground");
  });
  // plan 208 (after relief-r03): a read row's words a step back from the ink toward the quiet ink, still well above the
  // one-line preview (row-preview is at least 70% the quiet ink), so ink > read > preview > quiet holds in every palette.
  // Less of a step where a blend would fall under AA on a row's unselected fills (a custom theme's coloured ink), none at worst
  def("row-read", () => {
    const fills = (["background", "pane", "row-hover"] as const).map((k) => formatOklch(o(k)));
    const floor = fills.map((f) => Math.min(4.5, contrast(o("foreground"), f, bg)));
    for (let t = 0.28; t > 0; t = Math.round((t - 0.02) * 100) / 100) {
      const c = mixOklab(o("foreground"), o("muted-foreground"), t);
      if (fills.every((f, i) => contrast(c, f, bg) >= floor[i]!)) return c;
    }
    return o("foreground");
  });
  // plan 324 (the owner: "calmer, on all styles and palettes"): What matters' sentences, halfway from the ink to the quiet
  // ink, so ink > read > feed > preview > quiet; less of a step where a blend would fall under AA on a row's unselected fills
  def("feed-ink", () => {
    const fills = (["background", "pane", "row-hover"] as const).map((k) => formatOklch(o(k)));
    const floor = fills.map((f) => Math.min(4.5, contrast(o("foreground"), f, bg)));
    for (let t = 0.5; t > 0; t = Math.round((t - 0.02) * 100) / 100) {
      const c = mixOklab(o("foreground"), o("muted-foreground"), t);
      if (fills.every((f, i) => contrast(c, f, bg) >= floor[i]!)) return c;
    }
    return o("foreground");
  });
  // plan 324 (the owner, from a side-by-side: "the heavier lighter design"): the sentences themselves, medium weight, so a
  // step lighter than feed-ink (half again toward the quiet ink). In a light theme calmer still (the owner: "too dark … needs
  // to be calmer", dark "is actually fine"): past the quiet ink toward the background, as the reference's grey, held at 5:1
  // on a row's unselected fills. Less of a step where a blend would fall under AA on them
  def("feed-sentence", () => {
    const fills = (["background", "pane", "row-hover"] as const).map((k) => formatOklch(o(k)));
    const floor = fills.map((f) => Math.min(4.5, contrast(o("foreground"), f, bg)));
    if (light && fills.every((f, i) => contrast(o("muted-foreground"), f, bg) >= floor[i]!)) {
      let c = o("muted-foreground");
      for (let s = 0.02; s <= 0.6; s = Math.round((s + 0.02) * 100) / 100) {
        const next = mixOklab(o("muted-foreground"), o("background"), s);
        if (fills.some((f) => contrast(next, f, bg) < 5)) break;
        c = next;
      }
      return c;
    }
    for (let t = 0.78; t > 0; t = Math.round((t - 0.02) * 100) / 100) {
      const c = mixOklab(o("foreground"), o("muted-foreground"), t);
      if (fills.every((f, i) => contrast(c, f, bg) >= floor[i]!)) return c;
    }
    return o("foreground");
  });
  // plan 158: the popover stepped toward the ink until the keyboard's place shows, while its text still reads
  def("menu-highlight", () => {
    const pop = formatOklch(opaquePopover());
    const step = light ? 1.2 : 1.3;
    let c = mixOklab(o("popover"), o("foreground"), 0.06);
    for (let t = 0.07; t <= 0.3 && contrast(c, pop, bg) < step; t = Math.round((t + 0.01) * 100) / 100) {
      const next = mixOklab(o("popover"), o("foreground"), t);
      // never so far that the row's secondary text stops reading on it
      if (contrast(o("muted-foreground"), formatOklch(next), bg) < 4.5) break;
      c = next;
    }
    return c;
  });
  // the focus ring: primary at the lowest alpha ≥ .55 that reaches 3:1 on the background, on tint groups, on the sidebar and
  // on dialogs (plan 297: a quiet button in the setup's footer is found by its ring alone)
  def("ring", () => withAlpha(o("primary"), Math.max(...[bg, formatOklch(o("tint")), formatOklch(o("sidebar")), formatOklch(o("popover"))].map((s) => alphaOver(o("primary"), s, bg, 3, 0.55)))));
  def("sidebar-ring", () => o("ring"));
  // plan 08: error and "saved" text that reads on tint groups as well as on the background and menus
  const inkSurfaces = ["background", "tint", "popover"].map((k) => formatOklch(o(k as ThemeToken)));
  def("destructive-ink", () => stepUntil(o("destructive"), inkSurfaces, 4.5, bg, o("foreground"), light));
  def("success-ink", () => stepUntil(o("success"), inkSurfaces, 4.5, bg, o("foreground"), light));
  // plan 15: unread counts and "N unread" as text, on every surface they're drawn on
  // plan 66: a hovered row's translucent fill, as painted over the sidebar
  const hovered = formatOklch(rgbToOklch(composite(oklchToRgb(o("sidebar-hover")), { ...oklchToRgb(o("sidebar")), alpha: 1 })));
  def("unread-ink", () => stepUntil(o("unread"), [...["background", "pane", "sidebar", "sidebar-accent"].map((k) => formatOklch(o(k as ThemeToken))), hovered], 4.5, bg, o("foreground"), light));
  // plan 282 (the owner): a text link in blue on every palette: the primary where it's a colour (as the AI's accent), else
  // a blue, held to 4.5:1 on the surfaces a link is drawn on
  def("link", () => stepUntil(o("primary").c >= AI_MIN_CHROMA ? o("primary") : p(light ? "0.53 0.17 262" : "0.74 0.13 258"), ["background", "pane", "card", "popover"].map((k) => formatOklch(o(k as ThemeToken))), 4.5, bg, o("foreground"), light));
  def("sidebar-primary-ink", () => stepUntil(o("sidebar-primary"), [formatOklch(o("sidebar")), formatOklch(o("sidebar-accent"))], 4.5, bg, o("sidebar-foreground"), light));
  // plan 465: the sidebar's own inks and fills, each the page's own unless a palette sets it (one whose sidebar is another
  // lightness than its page, First Snow's deep green beside white, can't draw its sidebar in the page's inks)
  def("sidebar-muted", () => o("muted-foreground"));
  def("sidebar-count", () => o("unread-ink"));
  def("sidebar-destructive-ink", () => o("destructive-ink"));
  // a field or a key on the sidebar: the page's field (a custom palette's own included, Codex's code review); a palette
  // whose sidebar is another lightness sets the field's wash of its sidebar's ink
  def("sidebar-field", () => o("field"));
  // a quiet (ghost) button's hover and open fill on the sidebar
  def("sidebar-ghost", () => o("muted"));
  // a dot on the sidebar that marks something waiting (the Ask row's): the unread dot's own colour
  def("sidebar-unread", () => o("unread"));
  // plan 137: an unchecked box's edge and an off switch's track; `input` also tints fields, so a palette that holds these to 3:1 sets this instead
  def("control-edge", () => o("input"));
  def("control-edge-hover", () => withAlpha(o("foreground"), 0.3));
  // plan 435 (after the UI rating): an off switch's track holds 3:1 (non-text contrast) wherever a switch sits, in every
  // palette: the control edge where it already does (Graphite's dark), else the menu stepped toward the ink. Unchecked
  // boxes keep `control-edge` (plan 137)
  def("switch-off", () => {
    // where a switch sits: a page, a card, a menu, and a menu row the keyboard lights (send later's "unless they reply");
    // Settings' tint, and a row its search found, washed in the primary at 8% (globals.css, data-found; Codex's code review)
    const accent = o("accent").alpha < 1 ? rgbToOklch(composite(oklchToRgb(o("accent")), { ...oklchToRgb(opaquePopover()), alpha: 1 })) : o("accent");
    const tint = o("tint").alpha < 1 ? rgbToOklch(composite(oklchToRgb(o("tint")), { ...oklchToRgb(parseColor(bg)), alpha: 1 })) : o("tint");
    const found = rgbToOklch(composite(oklchToRgb(withAlpha(o("primary"), 0.08)), { ...oklchToRgb(tint), alpha: 1 }));
    const surfaces = [bg, formatOklch(o("card")), formatOklch(opaquePopover()), formatOklch(accent), formatOklch(o("menu-highlight")), formatOklch(tint), formatOklch(found)];
    if (surfaces.every((s) => contrast(o("control-edge"), s, bg) >= 3)) return o("control-edge");
    // else the menu stepped toward the ink, opaque: what's drawn under it (Relief's sunk track under its rim) never pales
    // it (Codex's code review). (3.1: a track at 3.0 here read 2.97 once rounded to sRGB in the browser, as primary-hover's 4.55 below)
    for (let t = 0.3; t <= 1; t = Math.round((t + 0.01) * 100) / 100) {
      const c = mixOklab(o("popover"), o("foreground"), t);
      if (surfaces.every((s) => contrast(c, s, bg) >= 3.1)) return c;
    }
    return o("foreground");
  });
  def("sidebar-glyph", () => stepUntil(o("sidebar-primary"), [formatOklch(o("sidebar")), formatOklch(o("sidebar-accent")), hovered], 3, bg, o("muted-foreground"), light));
  // plan 94: toward its text while that still reads at 4.5:1, else away from it (a fill already near 4.5:1 can only darken)
  def("primary-hover", () => {
    for (let t = 0.14; t >= 0.06; t = Math.round((t - 0.01) * 100) / 100) {
      const c = mixOklab(o("primary"), o("primary-foreground"), t);
      // (4.55: a hover a hair over 4.5 here came out at 4.49 once rounded to sRGB, where axe reads it: GitHub's light, first run)
      if (contrast(o("primary-foreground"), c, bg) >= 4.55) return c;
    }
    const pr = o("primary");
    return { ...pr, l: Math.max(0, Math.min(1, pr.l + (o("primary-foreground").l > pr.l ? -0.06 : 0.06))) };
  });
  // plan 125: the danger button's text, white on a red, or the theme's own dark where its red is light (dark palettes),
  // stepped further only if 4.5:1 needs it; then the lower stop of its top light, a shade darker that the text still reads on
  def("destructive-foreground", () => {
    const fill = formatOklch(o("destructive"));
    const best = [p("1 0 0"), o("background")].sort((a, b) => contrast(b, fill, bg) - contrast(a, fill, bg))[0]!;
    return stepUntil(best, [fill], 4.5, bg, o("foreground"), best.l < o("destructive").l);
  });
  def("destructive-shade", () => {
    const d = o("destructive");
    for (let step = 0.06; step >= 0.03; step = Math.round((step - 0.01) * 100) / 100) {
      const c = { ...d, l: Math.max(0, d.l - step) };
      if (contrast(o("destructive-foreground"), c, bg) >= 4.5) return c;
    }
    return { ...d, l: Math.min(1, d.l + 0.06) };
  });
  def("popover-glass", () => withAlpha(o("popover"), glassAlpha(o("popover"), GLASS_TEXT.map((k) => o(k)))));
  // badges and avatars: the reader and menus, and (plan 15) rows hovered, selected and checked, drafts and panes
  // (translucent surfaces as painted: over the background)
  const opaque = (c: Oklch) => (c.alpha < 1 ? rgbToOklch(composite(oklchToRgb(c), { ...oklchToRgb(o("background")), alpha: 1 })) : c);
  const surfaces = (["background", "card", "popover", "pane", "tint", "row-hover", "row-selected", "accent"] as const).map((k) => formatOklch(opaque(o(k))));
  for (const name of CAT_NAMES) def(`cat-${name}-ink`, () => inkFor(o(`cat-${name}`), o("ink-anchor"), surfaces));
  // plan 584: last and always derived, never a theme's own: they answer for its other colours
  for (const [k, v] of Object.entries(glassTokens(o, glass ?? glassStrength(o)))) set(k as ThemeToken, v);

  return Object.fromEntries(THEME_TOKENS.map((k) => [k, formatOklch(o(k))])) as Record<ThemeToken, string>;
}

/** Raw inputs, kept for custom themes that extend a built-in. */
const BUILTIN_INPUTS = new Map<string, ThemeInput>();

export function defineTheme(input: ThemeInput): Theme {
  BUILTIN_INPUTS.set(input.id, input);
  const theme: Theme = { id: input.id, name: input.name, mode: input.mode, vibrancy: input.vibrancy, tokens: derive(input, GLASS[input.id]) };
  if (input.scene) {
    theme.scene = input.scene.id;
    theme.sceneColors = Object.fromEntries(Object.entries(input.scene.colors).map(([k, v]) => [k, formatOklch(p(v))]));
  }
  return theme;
}

type Cats = ThemeInput["cats"];
const cats = (s: string) => s.split("|").map((x) => x.trim()) as unknown as Cats;

/**
 * Graphite's dark palette (plan 137): the ramp turned over, #EDEDED ink on #242424, a slight step above the #202020 sidebar
 * (the owner), and #AAAAAA (6.5:1; #A4A4A4 on the sidebar) carrying everything secondary. Atelier's dark wears it too
 * (plan 194, the owner: Atelier's own was too dark).
 */
const GRAPHITE_DARK = {
  tokens: {
    background: "#242424",
    foreground: "#EDEDED",
    pane: "#242424",
    card: "#2B2B2B",
    popover: "#2E2E2E",
    sidebar: "#202020",
    muted: "#343434",
    "muted-foreground": "#AAAAAA",
    accent: "#343434",
    "accent-foreground": "#EDEDED",
    border: "1 0 0 / 15%",
    input: "1 0 0 / 18%",
    primary: "#EDEDED",
    "primary-foreground": "#202020",
    destructive: "0.704 0.17 22",
    success: "0.75 0.13 150",
    unread: "0.74 0.13 237",
    star: "0.82 0.14 80",
    "row-hover": "1 0 0 / 6%",
    "row-selected": "#3D3D3D",
    "row-selected-foreground": "#EDEDED",
    "sidebar-accent": "0.344 0 0",
  },
  cats: cats(".72 .13 16 | .8 .12 75 | .78 .13 131 | .74 .11 163 | .76 .09 205 | .7 .07 50 | .72 .14 322 | .7 .01 257"),
  // plan 161: the keyboard's place as far toward the selection as #9E9E9E still reads on it (4.58:1): 1.27:1, BOUNDARY_STEPS' exception
  overrides: { "sidebar-foreground": "#A4A4A4", "sidebar-glyph": "#A4A4A4", "sidebar-accent-foreground": "#EDEDED", "control-edge": "#8A8A8A", "control-edge-hover": "#AAAAAA", "draft-foreground": "#EDEDED", "menu-highlight": "#3F3F3F" },
} satisfies Pick<ThemeInput, "tokens" | "cats" | "overrides">;

export const THEMES: readonly Theme[] = [
  defineTheme({
    id: "terno-light",
    name: "Terno Light",
    mode: "light",
    vibrancy: true,
    tokens: {
      background: "0.99 0.002 85",
      foreground: "0.22 0.01 265",
      pane: "0.99 0.002 85",
      card: "1 0 0",
      popover: "1 0 0",
      sidebar: "0.965 0.004 85",
      muted: "0.955 0.004 85",
      "muted-foreground": "0.464 0.012 265",
      accent: "0.945 0.012 268",
      "accent-foreground": "0.3 0.06 268",
      border: "0.22 0.01 265 / 15%",
      input: "0.22 0.01 265 / 18%",
      primary: "0.56 0.19 268",
      "primary-foreground": "0.99 0.004 268",
      destructive: "0.58 0.21 25",
      success: "0.54 0.13 160",
      unread: "0.56 0.19 268",
      star: "0.665 0.16 80",
      "row-hover": "0.966 0.004 85",
      "row-selected": "0.939 0.04 268",
      "row-selected-foreground": "0.22 0.04 268",
      "sidebar-accent": "0.22 0.01 265 / 0.063",
    },
    cats: cats(".645 .12 10 | .635 .12 75 | .62 .12 130 | .615 .12 165 | .62 .1 215 | .52 .075 50 | .61 .13 300 | .59 .02 265"),
    overrides: { "draft-foreground": "0.42 0.17 268" },
  }),
  defineTheme({
    id: "apple-light",
    name: "Apple",
    mode: "light",
    vibrancy: true,
    tokens: {
      background: "1 0 0",
      foreground: "0.232 0.004 286",
      pane: "1 0 0",
      card: "1 0 0",
      popover: "1 0 0",
      sidebar: "0.943 0 0",
      muted: "0.963 0.007 286",
      "muted-foreground": "0.472 0.008 286",
      accent: "0.932 0.007 286",
      "accent-foreground": "0.232 0.004 286",
      border: "0 0 0 / 10%",
      input: "0 0 0 / 15%",
      primary: "0.573 0.218 257",
      "primary-foreground": "1 0 0",
      destructive: "0.594 0.232 29",
      success: "0.54 0.194 147",
      unread: "0.597 0.218 257",
      star: "0.68 0.175 63",
      "row-hover": "0.976 0.003 286",
      "row-selected": "0.947 0.035 257",
      "row-selected-foreground": "0.232 0.004 286",
      "sidebar-accent": "0 0 0 / 0.058",
    },
    cats: cats(".65 .238 18 | .68 .175 63 | .665 .177 90 | .645 .194 147 | .63 .12 215 | .52 .075 50 | .615 .213 312 | .648 .007 286"),
    overrides: { "cat-slate-ink": "0.466 0.008 275.8" },
  }),
  defineTheme({
    id: "solarized-light",
    name: "Solarized Light",
    mode: "light",
    vibrancy: false,
    tokens: {
      background: "0.974 0.026 90",
      foreground: "0.309 0.052 220",
      pane: "0.974 0.026 90",
      card: "0.974 0.026 90",
      popover: "0.991 0.014 93",
      sidebar: "0.931 0.026 92",
      muted: "0.931 0.026 92",
      "muted-foreground": "0.445 0.029 222",
      accent: "0.931 0.026 92",
      "accent-foreground": "0.309 0.052 220",
      border: "0.897 0.029 92",
      input: "0.863 0.031 92",
      primary: "0.545 0.139 245",
      "primary-foreground": "0.974 0.026 90",
      destructive: "0.571 0.206 27",
      success: "0.539 0.151 119",
      unread: "0.57 0.139 245",
      star: "0.649 0.134 86",
      "row-hover": "0.951 0.026 90",
      "row-selected": "0.921 0.026 92",
      "row-selected-foreground": "0.309 0.052 220",
      "sidebar-accent": "0.891 0.029 92",
    },
    cats: cats(".592 .202 356 | .581 .173 40 | .649 .134 86 | .639 .151 119 | .634 .102 187 | .481 .075 50 | .582 .126 279 | .648 .016 197"),
  }),
  defineTheme({
    id: "gruvbox-light",
    name: "Gruvbox Light",
    mode: "light",
    vibrancy: false,
    tokens: {
      background: "0.956 0.055 96",
      foreground: "0.344 0.007 49",
      pane: "0.956 0.055 96",
      card: "0.965 0.039 101",
      popover: "0.965 0.039 101",
      sidebar: "0.922 0.055 93",
      muted: "0.894 0.057 89",
      "muted-foreground": "0.442 0.023 63",
      accent: "0.894 0.057 89",
      "accent-foreground": "0.344 0.007 49",
      border: "0.894 0.057 89",
      input: "0.825 0.051 85",
      primary: "0.471 0.082 216",
      "primary-foreground": "0.956 0.055 96",
      destructive: "0.437 0.179 28",
      success: "0.531 0.112 106",
      unread: "0.471 0.082 216",
      star: "0.618 0.128 71",
      "row-hover": "0.933 0.055 93",
      "row-selected": "0.905 0.057 89",
      "row-selected-foreground": "0.277 0 0",
      "sidebar-accent": "0.883 0.057 89",
    },
    cats: cats(".546 .203 29 | .622 .171 46 | .64 .143 78 | .631 .135 109 | .625 .094 145 | .52 .075 50 | .597 .111 352 | .619 .029 67"),
  }),
  defineTheme({
    id: "github-light",
    name: "GitHub Light",
    mode: "light",
    vibrancy: false,
    tokens: {
      background: "1 0 0",
      foreground: "0.254 0.011 254",
      pane: "1 0 0",
      card: "1 0 0",
      popover: "1 0 0",
      sidebar: "0.978 0.003 248",
      muted: "0.978 0.003 248",
      "muted-foreground": "0.471 0.022 251",
      accent: "0.957 0.005 248",
      "accent-foreground": "0.254 0.011 254",
      border: "0.881 0.013 244",
      input: "0.881 0.013 244",
      primary: "0.54 0.191 257",
      "primary-foreground": "1 0 0",
      destructive: "0.557 0.206 25",
      success: "0.524 0.14 148",
      unread: "0.54 0.191 257",
      star: "0.554 0.117 75",
      "row-hover": "0.976 0.003 248",
      "row-selected": "0.944 0.028 228",
      "row-selected-foreground": "0.254 0.011 254",
      "sidebar-accent": "0.936 0.007 248",
    },
    cats: cats(".552 .205 25 | .557 .16 45 | .554 .117 75 | .524 .14 148 | .537 .084 202 | .457 .075 50 | .563 .207 295 | .565 .019 251"),
  }),
  defineTheme({
    id: "catppuccin-latte",
    name: "Catppuccin Latte",
    mode: "light",
    vibrancy: false,
    tokens: {
      background: "0.958 0.006 265",
      foreground: "0.435 0.043 279",
      pane: "0.958 0.006 265",
      card: "0.958 0.006 265",
      popover: "0.979 0.003 265",
      sidebar: "0.933 0.009 265",
      muted: "0.933 0.009 265",
      "muted-foreground": "0.45 0.034 279",
      accent: "0.857 0.014 268",
      "accent-foreground": "0.435 0.043 279",
      border: "0.906 0.012 265",
      input: "0.857 0.014 268",
      primary: "0.555 0.25 297",
      "primary-foreground": "0.958 0.006 265",
      destructive: "0.55 0.216 20",
      success: "0.52 0.177 140",
      unread: "0.559 0.226 262",
      star: "0.644 0.149 68",
      "row-hover": "0.935 0.009 265",
      "row-selected": "0.909 0.043 299",
      "row-selected-foreground": "0.435 0.043 279",
      "sidebar-accent": "0.893 0.012 265",
    },
    cats: cats(".55 .216 20 | .657 .204 42 | .644 .149 68 | .62 .177 140 | .6 .12 205 | .52 .075 50 | .555 .25 297 | .601 .03 279"),
  }),
  defineTheme({
    id: "lumen-light",
    name: "Lumen",
    mode: "light",
    vibrancy: false,
    // plan 15: warm paper, a near-black ink for primary controls, gold for what's new
    tokens: {
      background: "1 0 0",
      foreground: "0.211 0.005 68",
      pane: "1 0 0",
      card: "1 0 0",
      popover: "1 0 0",
      sidebar: "0.986 0.002 68",
      muted: "0.967 0.003 85",
      "muted-foreground": "0.473 0.012 72",
      accent: "0.96 0.016 83",
      "accent-foreground": "0.5 0.1 74",
      border: "0.3 0.01 70 / 15%",
      input: "0.3 0.01 70 / 17%",
      primary: "0.211 0.005 68",
      "primary-foreground": "1 0 0",
      destructive: "0.56 0.19 30",
      success: "0.53 0.11 150",
      unread: "0.596 0.13 76",
      star: "0.595 0.135 74",
      "row-hover": "0.976 0.004 80",
      "row-selected": "0.946 0.03 83",
      "row-selected-foreground": "0.211 0.005 68",
      "sidebar-accent": "0.944 0.006 75",
    },
    cats: cats(".6 .14 25 | .6 .16 42 | .62 .11 125 | .58 .095 149 | .589 .079 208 | .5 .075 42 | .589 .109 306 | .58 .015 70"),
    overrides: { ring: "0.6 0.12 76", "draft-foreground": "0.47 0.1 74" },
  }),
  defineTheme({
    id: "atelier-light",
    name: "Atelier",
    mode: "light",
    vibrancy: false,
    // plan 15: quiet paper and ink navy
    tokens: {
      background: "1 0 0",
      foreground: "0.227 0.004 85",
      pane: "1 0 0",
      card: "1 0 0",
      popover: "1 0 0",
      sidebar: "0.97 0.004 91",
      muted: "0.961 0.004 91",
      "muted-foreground": "0.47 0.013 90",
      accent: "0.954 0.006 255",
      "accent-foreground": "0.326 0.061 256",
      border: "0.227 0.004 85 / 15%",
      input: "0.227 0.004 85 / 17%",
      primary: "0.326 0.061 256",
      "primary-foreground": "1 0 0",
      destructive: "0.55 0.17 30",
      success: "0.52 0.08 145",
      unread: "0.326 0.061 256",
      star: "0.588 0.119 47",
      "row-hover": "0.976 0.003 91",
      "row-selected": "0.945 0.018 255",
      "row-selected-foreground": "0.227 0.004 85",
      "sidebar-accent": "0.929 0.007 89",
    },
    cats: cats(".57 .12 15 | .6 .11 65 | .58 .08 125 | .559 .069 144 | .554 .055 209 | .5 .075 50 | .557 .065 306 | .56 .012 90"),
    overrides: { "draft-foreground": "0.326 0.061 256" },
  }),
  defineTheme({
    id: "luma-light",
    name: "Luma",
    mode: "light",
    vibrancy: false,
    // Luma: Tailwind's neutrals on white, a blue as the accent
    tokens: {
      background: "1 0 0",
      foreground: "0.145 0 0",
      pane: "1 0 0",
      card: "1 0 0",
      popover: "1 0 0",
      sidebar: "0.975 0 0",
      muted: "0.97 0 0",
      "muted-foreground": "0.465 0 0",
      accent: "0.97 0.014 255",
      "accent-foreground": "0.488 0.243 264",
      border: "0 0 0 / 8%",
      input: "0 0 0 / 14%",
      primary: "0.546 0.245 263",
      "primary-foreground": "1 0 0",
      destructive: "0.577 0.245 27",
      success: "0.54 0.15 145",
      unread: "0.546 0.245 263",
      star: "0.65 0.16 66",
      "row-hover": "0.976 0 0",
      "row-selected": "0.945 0.025 255",
      "row-selected-foreground": "0.2 0.03 262",
      "sidebar-accent": "0 0 0 / 0.058",
    },
    cats: cats(".645 .2 16 | .64 .15 66 | .62 .16 131 | .61 .13 163 | .61 .11 215 | .52 .075 50 | .606 .21 293 | .554 .046 257"),
  }),
  defineTheme({
    id: "graphite-light",
    name: "Graphite",
    mode: "light",
    vibrancy: false,
    // Graphite (plan 137): white panes, #171717 ink (plan 174: the owner's reference, searchbrowser.app; first #292929, too close to the greys), #5D5D5D for everything secondary, light selections (plan 173: the owner's lighter step, the sidebar's and the list's alike); a sky blue is the
    // one color. #9E9E9E is 2.7:1 on white, below AA for text and for marks, so unchecked boxes and off switches take #949494,
    // the nearest grey that holds 3:1
    tokens: {
      background: "1 0 0",
      foreground: "#171717",
      pane: "1 0 0",
      card: "1 0 0",
      popover: "1 0 0",
      sidebar: "1 0 0",
      muted: "#EDEDED",
      "muted-foreground": "#5D5D5D",
      accent: "#F4F4F4",
      "accent-foreground": "#171717",
      border: "0 0 0 / 14%",
      input: "0 0 0 / 16%",
      primary: "#171717",
      "primary-foreground": "1 0 0",
      destructive: "0.577 0.215 27",
      success: "0.54 0.13 150",
      unread: "0.55 0.15 237",
      star: "0.65 0.16 66",
      "row-hover": "#F7F7F7",
      "row-selected": "#EAEAEA",
      "row-selected-foreground": "#171717",
      "sidebar-accent": "0.957 0 0",
    },
    cats: cats(".645 .17 16 | .64 .13 66 | .62 .13 131 | .61 .11 163 | .61 .1 205 | .52 .075 50 | .6 .17 322 | .56 .01 257"),
    // plan 161: a state is only ever grey here, so the keyboard's place in a menu, the palette and Ask is the selection's grey
    overrides: { "sidebar-foreground": "#5D5D5D", "sidebar-glyph": "#5D5D5D", "sidebar-accent-foreground": "#171717", "control-edge": "#949494", "control-edge-hover": "#5D5D5D", "draft-foreground": "#171717", "menu-highlight": "#DCDCDC" },
  }),
  defineTheme({
    id: "relief-light",
    name: "Relief",
    mode: "light",
    vibrancy: false,
    // Relief (plan 208): the owner's light widget, a #E8E8E8 card in #1F1F1F and #565656, its controls in the ink (#1C1C1C)
    // or raised in pale grey. The sidebar is the card's step down; its chosen item is pressed into it, darker. Off switches
    // and unchecked boxes take #858585, the lightest grey that holds 3:1 on the card (the picture's #A8A8A8 is 1.9:1)
    // UI rating relief-r01: the reading surface a step lighter than the picture's card, so the panes separate from the
    // sidebar, and menus and the palette lighter again than the app
    // The owner (2026-11-14, from a reference): the sidebar the pale #F5F5F5 bar beside the content, which is a tad lighter
    // still (#FAFAFA, not white: white glared and flattened the raised controls); controls, menus and the palette white above it
    tokens: {
      background: "#FAFAFA",
      foreground: "#1F1F1F",
      pane: "#FAFAFA",
      card: "#FFFFFF",
      popover: "#FFFFFF",
      sidebar: "#F5F5F5",
      muted: "#E0E0E0",
      "muted-foreground": "#565656",
      accent: "#DEDEDE",
      "accent-foreground": "#1F1F1F",
      border: "0 0 0 / 14%",
      input: "0 0 0 / 16%",
      primary: "#1C1C1C",
      "primary-foreground": "1 0 0",
      destructive: "0.53 0.2 27",
      success: "0.5 0.13 150",
      unread: "0.52 0.15 237",
      // 3:1 on the open row's grey too (Codex code review: 0.6 was 2.8:1 there)
      star: "0.53 0.13 66",
      // 1.09:1 off the list, and a step under the open row so the two stay apart (1.09:1)
      "row-hover": "#F0F0F0",
      // the owner (after the fourth UI rating): the open row soft again, the step it had before round 1 (#D6D6D6 on #E8E8E8,
      // 1.19:1), kept at that step on the lighter list; round 2's firm #CCCCCC (1.4:1) read too heavy
      "row-selected": "#E7E7E7",
      "row-selected-foreground": "#1F1F1F",
      // a step down from the sidebar: the chosen item is pressed in (the owner: lighter, it read as the Compose pill), about
      // as soft as the open row (1.18:1)
      "sidebar-accent": "#E3E3E3",
    },
    cats: cats(".6 .17 16 | .6 .13 66 | .57 .13 131 | .56 .11 163 | .56 .1 205 | .5 .075 50 | .56 .17 322 | .52 .01 257"),
    // the raised controls' lit top edge and their shadows (designs/depth.ts) are stronger than the flat palettes'
    overrides: { "sidebar-foreground": "#4A4A4A", "sidebar-glyph": "#4A4A4A", "sidebar-accent-foreground": "#1F1F1F", "control-edge": "#858585", "control-edge-hover": "#565656", highlight: "1 0 0 / 60%", "shadow-color": "0 0 0 / 16%", overlay: "0 0 0 / 24%" },
  }),
  // plan 465 (the owner picked Astra's round-2 pair, light only): First Snow, a deep evergreen sidebar beside a white page,
  // its chosen item a deep crimson (as soft a step off the green as plan 173 holds light selections to), gold counts and
  // ring, and a snowy hillside with a decorated fir drawn at its foot. The sidebar's own inks carry everything on it
  defineTheme({
    id: "prism-light",
    name: "Prism",
    mode: "light",
    vibrancy: true,
    // Prism (plan 584): a cool white, a blue-black ink, the primary in the ink; the colour is in the light, not the controls.
    // Fills are washes of ink, so a row's state shows the pane's light through it
    tokens: {
      background: "0.99 0.004 240",
      foreground: "0.21 0.022 255",
      pane: "0.99 0.004 240",
      card: "0.998 0.001 240",
      popover: "0.992 0.003 240",
      sidebar: "0.95 0.013 240",
      muted: "0.922 0.014 245",
      "muted-foreground": "0.45 0.025 255",
      accent: "0.935 0.018 240",
      "accent-foreground": "0.21 0.022 255",
      border: "0.3 0.04 250 / 15%",
      input: "0.3 0.04 250 / 20%",
      primary: "0.24 0.028 255",
      "primary-foreground": "0.99 0.004 240",
      destructive: "0.54 0.21 25",
      success: "0.495 0.12 160",
      unread: "0.555 0.16 240",
      star: "0.58 0.14 60",
      "row-hover": "0.35 0.06 245 / 5%",
      "row-selected": "0.35 0.08 245 / 11%",
      "row-selected-foreground": "0.21 0.022 255",
      "sidebar-accent": "0.35 0.08 245 / 10%",
    },
    cats: cats(".59 .19 16 | .565 .125 62 | .55 .13 131 | .545 .11 163 | .545 .1 203 | .52 .075 50 | .59 .17 300 | .554 .03 257"),
    // (the sidebar's words are on the lit ground itself, so a step firmer than the panes')
    overrides: { "sidebar-muted": "0.37 0.027 255", "sidebar-count": "0.36 0.1 250", "sidebar-unread": "0.485 0.15 243", "ink-anchor": "0.1 0.01 255", "feed-sentence": "0.5 0.02 255", link: "0.48 0.17 258", ai: "0.58 0.15 240", "draft-foreground": "0.455 0.165 30", "destructive-ink": "0.455 0.18 25", highlight: "1 0 0 / 75%", "shadow-color": "0.35 0.06 250 / 16%", "control-edge": "0.57 0.02 250", "control-edge-hover": "0.45 0.025 255" },
  }),
  defineTheme({
    id: "first-snow-light",
    name: "First Snow",
    mode: "light",
    vibrancy: false,
    tokens: {
      background: "#FFFFFC",
      foreground: "#182820",
      pane: "#F9FCF9",
      card: "#FFFFFF",
      popover: "#FFFFFC",
      sidebar: "#084930",
      muted: "#EBF3ED",
      "muted-foreground": "#4C6155",
      accent: "#DEEFE4",
      "accent-foreground": "#154B36",
      border: "0.22 0.01 75 / 16%",
      input: "0.22 0.01 75 / 20%",
      primary: "#BE1B31",
      "primary-foreground": "#FFFFFF",
      destructive: "#B72B24",
      success: "#206E40",
      unread: "#C8192B",
      star: "#A36B00",
      "row-hover": "#EDF5EF",
      // a step lighter than Astra's #CEEAD8: plan 173's ceiling for a light palette's open row
      "row-selected": "#D3EEDD",
      "row-selected-foreground": "#0C3A27",
      // the owner (2026-12-14, "a different red shade for the selected items, its almost not visible"): Send's own red, 1.69:1
      // off the green. Plan 173's soft step is for a light sidebar; a deep one is held like dark's (contrast.test.ts)
      "sidebar-accent": "#BE1B31",
    },
    // Astra's hues, each at the lightness that holds 3:1 on the white page and on the green sidebar at once (a dot or diamond is on both)
    cats: cats(".665 .135 333 | .655 .123 83 | .64 .122 126 | .635 .105 164 | .64 .097 218 | .655 .076 60 | .66 .127 291 | .65 .031 253"),
    overrides: {
      "sidebar-foreground": "#F8FFF7",
      "sidebar-glyph": "#B9E1CA",
      "sidebar-accent-foreground": "#FFFFFF",
      "sidebar-primary": "#FFE59C",
      "sidebar-primary-foreground": "#0C3A27",
      "sidebar-primary-ink": "#FFE59C",
      "sidebar-muted": "#F5EEDD",
      "sidebar-count": "#FFE59C",
      "sidebar-unread": "#FFE59C",
      "sidebar-destructive-ink": "#FFB4A9",
      "sidebar-ghost": "#13573B",
      // the field's wash of the sidebar's white ink (the page's field is a dark wash, lost on the green)
      "sidebar-field": "1 0 0 / 7%",
      "sidebar-ring": "#FFE59C",
      "menu-highlight": "#DDEDE2",
      "draft-foreground": "#154B36",
      // links in the evergreen: a red link reads as an error beside red Send and unread
      link: "#006A41",
      ring: "#AE1930",
      "unread-ink": "#C8192B",
    },
    scene: {
      id: "first-snow",
      colors: { snow: "#E5F8EE", ice: "#B1DACB", grove: "#347862", pine: "#199364", shade: "#035134", berry: "#ED2634", gold: "#FFE59C", glint: "#FFF4CF" },
    },
  }),
  // plan 465: Glass Bauble, a mint sidebar and a snow globe on a red ribbon: a faceted fir under glass, its gold star tipping
  // out of the globe, on a red velvet base
  defineTheme({
    id: "glass-bauble-light",
    name: "Glass Bauble",
    mode: "light",
    vibrancy: false,
    tokens: {
      background: "#FFFFFF",
      foreground: "#152522",
      pane: "#FAFDFC",
      card: "#FFFFFF",
      popover: "#FFFFFF",
      sidebar: "#D0EFE2",
      muted: "#E8F3EF",
      "muted-foreground": "#475E56",
      accent: "#D4F0E1",
      "accent-foreground": "#06482F",
      border: "0.22 0.01 75 / 16%",
      input: "0.22 0.01 75 / 20%",
      primary: "#BC1430",
      "primary-foreground": "#FFFFFF",
      destructive: "#B72B24",
      success: "#206E40",
      unread: "#C40F2B",
      star: "#A36B00",
      "row-hover": "#EAF5F1",
      // lighter than Astra's #C0EBD7 and #8DD6B3: plan 173's ceiling for a light palette's selections
      "row-selected": "#CDF0E0",
      "row-selected-foreground": "#063E28",
      "sidebar-accent": "#A6E0C6",
    },
    cats: cats(".516 .134 333 | .516 .113 83 | .517 .119 126 | .508 .11 164 | .52 .097 218 | .458 .07 60 | .511 .122 291 | .51 .031 253"),
    overrides: {
      "sidebar-foreground": "#154A37",
      "sidebar-glyph": "#126444",
      "sidebar-accent-foreground": "#003E28",
      "sidebar-primary": "#8F0C28",
      "sidebar-primary-ink": "#8F0C28",
      "sidebar-muted": "#284F40",
      "sidebar-count": "#8F0C28",
      // the field's wash of the sidebar's own ink
      "sidebar-field": "0.322 0.07 162.2 / 7%",
      "sidebar-ring": "#8F0C28",
      "menu-highlight": "#D7EDE4",
      "draft-foreground": "#06482F",
      link: "#006442",
      ring: "#09643F",
      "unread-ink": "#C40F2B",
    },
    scene: {
      id: "glass-bauble",
      colors: {
        drift: "#D5F3EC", glass: "#A1DACA", shine: "#EFFFF9", snow: "#F8FFFF", edge: "#00583A", fir: "#12905B", fold: "#006A40", rim: "#FFFEF4",
        lacquer: "#D3132F", "red-dark": "#870F23", "red-light": "#F33A45", "gem-light": "#FF9383", "gem-dark": "#9D0015",
        "gold-dark": "#A6690B", gold: "#F6BA36", "gold-light": "#FFE598", "gold-pale": "#FFEFBA", "gold-deep": "#C7830C", cap: "#FFDE8F", white: "#FFFFFF", facet: "#9BFFBE",
      },
    },
  }),
  defineTheme({
    id: "terno-dark",
    name: "Terno Dark",
    mode: "dark",
    vibrancy: true,
    tokens: {
      background: "0.24 0.005 265",
      foreground: "0.95 0.004 85",
      pane: "0.24 0.005 265",
      card: "0.285 0.006 265",
      popover: "0.29 0.007 265",
      sidebar: "0.225 0.006 265",
      muted: "0.315 0.007 265",
      "muted-foreground": "0.745 0.01 265",
      accent: "0.345 0.03 268",
      "accent-foreground": "0.92 0.03 268",
      border: "1 0 0 / 15%",
      input: "1 0 0 / 18%",
      primary: "0.7 0.16 268",
      "primary-foreground": "0.16 0.03 268",
      destructive: "0.695 0.19 22",
      success: "0.72 0.13 160",
      unread: "0.72 0.15 268",
      star: "0.82 0.15 85",
      "row-hover": "1 0 0 / 0.065",
      "row-selected": "0.365 0.05 268",
      "row-selected-foreground": "0.97 0.01 268",
      "sidebar-accent": "1 0 0 / 0.11",
    },
    cats: cats(".72 .12 10 | .78 .12 75 | .78 .12 130 | .74 .12 165 | .76 .1 215 | .68 .07 50 | .72 .13 300 | .7 .02 265"),
    overrides: { "draft-foreground": "0.82 0.09 268" },
  }),
  defineTheme({
    id: "dracula",
    name: "Dracula",
    mode: "dark",
    vibrancy: false,
    tokens: {
      background: "0.288 0.022 278",
      foreground: "0.977 0.008 107",
      pane: "0.288 0.022 278",
      card: "0.319 0.03 279",
      popover: "0.34 0.027 276",
      sidebar: "0.255 0.019 280",
      muted: "0.34 0.027 276",
      "muted-foreground": "0.798 0.08 270",
      accent: "0.403 0.032 278",
      "accent-foreground": "0.977 0.008 107",
      border: "0.362 0.031 280",
      input: "0.403 0.032 278",
      primary: "0.742 0.149 302",
      "primary-foreground": "0.288 0.022 278",
      destructive: "0.777 0.206 24",
      success: "0.871 0.22 148",
      unread: "0.755 0.183 347",
      star: "0.955 0.134 113",
      "row-hover": "0.328 0.03 279",
      "row-selected": "0.403 0.032 278",
      "row-selected-foreground": "0.977 0.008 107",
      "sidebar-accent": "0.343 0.027 276",
    },
    cats: cats(".68 .2 25 | .834 .124 67 | .955 .134 113 | .871 .22 148 | .883 .093 213 | .734 .07 50 | .742 .149 302 | .56 .08 270"),
  }),
  defineTheme({
    id: "monokai",
    name: "Monokai",
    mode: "dark",
    vibrancy: false,
    tokens: {
      background: "0.274 0.011 115",
      foreground: "0.977 0.008 107",
      pane: "0.274 0.011 115",
      card: "0.302 0.011 115",
      popover: "0.314 0.011 115",
      sidebar: "0.237 0.006 122",
      muted: "0.357 0.018 103",
      "muted-foreground": "0.777 0.029 97",
      accent: "0.357 0.018 103",
      "accent-foreground": "0.977 0.008 107",
      border: "0.357 0.018 103",
      input: "0.399 0.016 102",
      primary: "0.841 0.204 127",
      "primary-foreground": "0.274 0.011 115",
      destructive: "0.772 0.24 7",
      success: "0.841 0.204 127",
      unread: "0.841 0.204 127",
      star: "0.879 0.125 103",
      "row-hover": "0.315 0.011 115",
      "row-selected": "0.399 0.016 102",
      "row-selected-foreground": "0.977 0.008 107",
      "sidebar-accent": "0.357 0.018 103",
    },
    cats: cats(".642 .24 7 | .767 .168 62 | .85 .14 95 | .8 .12 170 | .827 .108 212 | .667 .07 50 | .701 .181 298 | .547 .029 97"),
  }),
  defineTheme({
    id: "tokyo-night",
    name: "Tokyo Night",
    mode: "dark",
    vibrancy: false,
    tokens: {
      background: "0.226 0.021 280",
      foreground: "0.846 0.061 275",
      pane: "0.226 0.021 280",
      card: "0.261 0.034 274",
      popover: "0.261 0.034 274",
      sidebar: "0.204 0.016 285",
      muted: "0.306 0.037 273",
      "muted-foreground": "0.731 0.068 274",
      accent: "0.306 0.037 273",
      "accent-foreground": "0.846 0.061 275",
      border: "0.282 0.036 275",
      input: "0.332 0.036 271",
      primary: "0.719 0.132 264",
      "primary-foreground": "0.226 0.021 280",
      destructive: "0.723 0.159 10",
      success: "0.795 0.139 130",
      unread: "0.719 0.132 264",
      star: "0.784 0.106 75",
      "row-hover": "0.276 0.034 274",
      "row-selected": "0.332 0.064 268",
      "row-selected-foreground": "0.846 0.061 275",
      "sidebar-accent": "0.309 0.037 273",
    },
    cats: cats(".723 .159 10 | .787 .137 51 | .784 .106 75 | .795 .139 130 | .82 .105 210 | .687 .07 50 | .751 .134 299 | .589 .04 277"),
  }),
  defineTheme({
    id: "gruvbox-dark",
    name: "Gruvbox Dark",
    mode: "dark",
    vibrancy: false,
    tokens: {
      background: "0.277 0 0",
      foreground: "0.894 0.057 89",
      pane: "0.277 0 0",
      card: "0.311 0.003 49",
      popover: "0.344 0.007 49",
      sidebar: "0.241 0.005 220",
      muted: "0.344 0.007 49",
      "muted-foreground": "0.805 0.035 76",
      accent: "0.344 0.007 49",
      "accent-foreground": "0.894 0.057 89",
      border: "0.344 0.007 49",
      input: "0.411 0.012 52",
      primary: "0.708 0.042 170",
      "primary-foreground": "0.241 0.005 220",
      destructive: "0.8 0.218 30",
      success: "0.765 0.158 111",
      unread: "0.693 0.042 170",
      star: "0.832 0.159 83",
      "row-hover": "0.32 0.003 49",
      "row-selected": "0.411 0.012 52",
      "row-selected-foreground": "0.956 0.055 96",
      "sidebar-accent": "0.344 0.007 49",
    },
    cats: cats(".66 .218 30 | .731 .182 52 | .832 .159 83 | .765 .158 111 | .756 .108 138 | .631 .07 50 | .705 .098 2 | .619 .029 67"),
  }),
  defineTheme({
    id: "nord",
    name: "Nord",
    mode: "dark",
    vibrancy: false,
    tokens: {
      background: "0.324 0.023 264",
      foreground: "0.933 0.01 262",
      pane: "0.324 0.023 264",
      card: "0.379 0.029 266",
      popover: "0.379 0.029 266",
      sidebar: "0.301 0.021 266",
      muted: "0.379 0.029 266",
      "muted-foreground": "0.842 0.04 264",
      accent: "0.416 0.032 264",
      "accent-foreground": "0.951 0.007 261",
      border: "0.379 0.029 266",
      input: "0.416 0.032 264",
      primary: "0.775 0.062 217",
      "primary-foreground": "0.324 0.023 264",
      destructive: "0.766 0.121 15",
      success: "0.768 0.075 131",
      unread: "0.775 0.062 217",
      star: "0.855 0.089 84",
      "row-hover": "0.363 0.024 266",
      "row-selected": "0.416 0.032 264",
      "row-selected-foreground": "0.951 0.007 261",
      "sidebar-accent": "0.379 0.029 266",
    },
    cats: cats(".606 .121 15 | .693 .096 38 | .855 .089 84 | .768 .075 131 | .763 .048 194 | .62 .07 50 | .692 .062 333 | .625 .041 263"),
  }),
  defineTheme({
    // GitHub's dark default (Primer), with Apple's dark-mode blue (#0a84ff) as the primary: vivid like GitHub Light's.
    // White on any blue that also reads as text on this canvas is below AA, so buttons carry dark text, like every dark palette
    id: "github-dark",
    name: "GitHub Dark",
    mode: "dark",
    vibrancy: false,
    tokens: {
      background: "0.191 0.014 258",
      foreground: "0.943 0.011 244",
      pane: "0.191 0.014 258",
      card: "0.235 0.016 257",
      popover: "0.235 0.016 257",
      sidebar: "0.176 0.016 252",
      muted: "0.235 0.016 257",
      "muted-foreground": "0.704 0.016 255",
      accent: "0.282 0.015 257",
      "accent-foreground": "0.943 0.011 244",
      border: "0.33 0.015 252",
      input: "0.33 0.015 252",
      primary: "0.624 0.206 255",
      "primary-foreground": "0.176 0.014 258",
      destructive: "0.665 0.205 27",
      success: "0.695 0.181 146",
      unread: "0.624 0.206 255",
      star: "0.72 0.14 80",
      "row-hover": "0.256 0.016 257",
      "row-selected": "0.309 0.048 259",
      "row-selected-foreground": "0.943 0.011 244",
      "sidebar-accent": "0.3 0.015 257",
    },
    cats: cats(".665 .205 27 | .72 .14 80 | .766 .153 124 | .695 .181 146 | .755 .116 202 | .62 .07 50 | .688 .178 299 | .662 .018 251"),
  }),
  defineTheme({
    id: "catppuccin-mocha",
    name: "Catppuccin Mocha",
    mode: "dark",
    vibrancy: false,
    tokens: {
      background: "0.243 0.03 284",
      foreground: "0.879 0.043 272",
      pane: "0.243 0.03 284",
      card: "0.279 0.035 277",
      popover: "0.324 0.032 282",
      sidebar: "0.216 0.025 284",
      muted: "0.324 0.032 282",
      "muted-foreground": "0.784 0.04 274",
      accent: "0.324 0.032 282",
      "accent-foreground": "0.879 0.043 272",
      border: "0.324 0.032 282",
      input: "0.404 0.032 280",
      primary: "0.787 0.119 305",
      "primary-foreground": "0.243 0.03 284",
      destructive: "0.756 0.13 3",
      success: "0.858 0.109 143",
      unread: "0.766 0.111 260",
      star: "0.919 0.07 87",
      "row-hover": "0.296 0.031 282",
      "row-selected": "0.404 0.032 280",
      "row-selected-foreground": "0.879 0.043 272",
      "sidebar-accent": "0.324 0.032 282",
    },
    cats: cats(".756 .13 3 | .824 .101 53 | .919 .07 87 | .858 .109 143 | .847 .083 210 | .724 .07 50 | .787 .119 305 | .687 .037 275"),
  }),
  defineTheme({
    id: "lumen-dark",
    name: "Lumen",
    mode: "dark",
    vibrancy: false,
    tokens: {
      background: "0.255 0.006 70",
      foreground: "0.95 0.005 85",
      pane: "0.255 0.006 70",
      card: "0.29 0.006 70",
      popover: "0.3 0.007 70",
      sidebar: "0.24 0.006 70",
      muted: "0.325 0.007 70",
      "muted-foreground": "0.755 0.012 75",
      accent: "0.355 0.035 80",
      "accent-foreground": "0.87 0.09 85",
      border: "1 0 0 / 15%",
      input: "1 0 0 / 18%",
      primary: "0.94 0.006 85",
      "primary-foreground": "0.19 0.006 70",
      destructive: "0.7 0.19 22",
      success: "0.72 0.13 160",
      unread: "0.8 0.13 82",
      star: "0.82 0.14 82",
      "row-hover": "1 0 0 / 6%",
      "row-selected": "0.375 0.022 80",
      "row-selected-foreground": "0.96 0.01 85",
      "sidebar-accent": "1 0 0 / 0.105",
    },
    cats: cats(".72 .13 20 | .74 .15 45 | .78 .12 130 | .74 .1 150 | .76 .08 208 | .64 .07 42 | .74 .1 306 | .72 .015 75"),
    overrides: { ring: "0.8 0.13 82 / 80%", "draft-foreground": "0.87 0.09 85" },
  }),
  defineTheme({
    id: "atelier-dark",
    name: "Atelier",
    mode: "dark",
    vibrancy: false,
    // plan 194 (the owner): Graphite's dark palette; Atelier's own blue-black was too dark
    ...GRAPHITE_DARK,
  }),
  defineTheme({
    id: "luma-dark",
    name: "Luma",
    mode: "dark",
    vibrancy: false,
    // Luma dark: #121212 ground, neutral-900 panels, a lighter blue so text on the ground still reads
    tokens: {
      background: "0.245 0 0",
      foreground: "0.985 0 0",
      pane: "0.245 0 0",
      card: "0.28 0 0",
      popover: "0.315 0 0",
      sidebar: "0.23 0 0",
      muted: "0.315 0 0",
      "muted-foreground": "0.75 0 0",
      accent: "0.345 0.07 265",
      "accent-foreground": "0.86 0.07 252",
      border: "1 0 0 / 9%",
      input: "1 0 0 / 14%",
      primary: "0.7 0.16 256",
      "primary-foreground": "0.16 0.02 262",
      destructive: "0.72 0.191 22",
      success: "0.75 0.15 150",
      unread: "0.72 0.15 256",
      star: "0.82 0.15 80",
      "row-hover": "1 0 0 / 0.06",
      "row-selected": "0.363 0.07 265",
      "row-selected-foreground": "0.97 0.01 255",
      "sidebar-accent": "1 0 0 / 0.11",
    },
    cats: cats(".72 .15 16 | .8 .14 75 | .78 .16 131 | .74 .13 163 | .76 .1 215 | .7 .07 50 | .72 .15 293 | .7 .03 257"),
  }),
  defineTheme({
    id: "graphite-dark",
    name: "Graphite",
    mode: "dark",
    vibrancy: false,
    ...GRAPHITE_DARK,
  }),
  defineTheme({
    id: "relief-dark",
    name: "Relief",
    mode: "dark",
    vibrancy: false,
    // Relief's dark (plan 208): the owner's dark widget, a #1E1E1E card in #EDEDED, its quiet words a step lighter than the
    // picture's #969696 so they read on the open row and on a wash of the ink; wells sink toward black, raised things are lit at the top edge
    tokens: {
      background: "#1E1E1E",
      foreground: "#EDEDED",
      pane: "#1E1E1E",
      card: "#262626",
      popover: "#2A2A2A",
      sidebar: "#191919",
      muted: "#2C2C2C",
      "muted-foreground": "#AAAAAA",
      accent: "#2E2E2E",
      "accent-foreground": "#EDEDED",
      border: "1 0 0 / 14%",
      input: "1 0 0 / 16%",
      primary: "#E6E6E6",
      "primary-foreground": "#1A1A1A",
      destructive: "0.704 0.17 22",
      success: "0.75 0.13 150",
      unread: "0.74 0.13 237",
      star: "0.82 0.14 80",
      "row-hover": "1 0 0 / 6%",
      // the owner (after the second UI rating): a firm open row, 1.5:1 on the list
      "row-selected": "#3D3D3D",
      "row-selected-foreground": "#EDEDED",
      "sidebar-accent": "#333333",
    },
    cats: cats(".72 .13 16 | .8 .12 75 | .78 .13 131 | .74 .11 163 | .76 .09 205 | .7 .07 50 | .72 .14 322 | .7 .01 257"),
    overrides: { "sidebar-foreground": "#A4A4A4", "sidebar-glyph": "#A4A4A4", "sidebar-accent-foreground": "#EDEDED", "control-edge": "#858585", "control-edge-hover": "#A0A0A0", highlight: "1 0 0 / 9%", "shadow-color": "0 0 0 / 55%",
      overlay: "0 0 0 / 65%" },
  }),
  defineTheme({
    id: "prism-dark",
    name: "Prism",
    mode: "dark",
    vibrancy: true,
    // Prism's dark (plan 584): panes of smoked glass, a step above a blue-black ground, never black
    tokens: {
      background: "0.262 0.013 250",
      foreground: "0.955 0.006 240",
      pane: "0.262 0.013 250",
      card: "0.32 0.02 250",
      popover: "0.32 0.02 250",
      sidebar: "0.24 0.015 250",
      muted: "0.39 0.02 250",
      "muted-foreground": "0.81 0.014 245",
      accent: "0.41 0.03 245",
      "accent-foreground": "0.955 0.006 240",
      border: "0.9 0.03 240 / 17%",
      input: "0.9 0.03 240 / 19%",
      primary: "0.94 0.012 235",
      "primary-foreground": "0.2 0.02 250",
      destructive: "0.74 0.15 22",
      success: "0.76 0.13 160",
      unread: "0.77 0.13 230",
      star: "0.82 0.14 80",
      "row-hover": "0.9 0.04 235 / 6%",
      "row-selected": "0.9 0.05 235 / 12%",
      "row-selected-foreground": "0.97 0.006 240",
      "sidebar-accent": "0.9 0.05 235 / 12%",
    },
    cats: cats(".72 .14 16 | .8 .13 75 | .78 .14 131 | .75 .12 163 | .77 .1 196 | .74 .07 50 | .74 .14 300 | .74 .03 257"),
    overrides: { "sidebar-muted": "0.9 0.012 245", "sidebar-count": "0.905 0.055 230", "ink-anchor": "1 0 0", "late-ink": "0.9 0.06 30", "draft-foreground": "0.81 0.11 30", "destructive-ink": "0.8 0.12 22", ai: "0.75 0.13 232", highlight: "0.95 0.03 235 / 13%", "shadow-color": "0.08 0.02 255 / 55%", "control-edge": "0.62 0.02 250", "control-edge-hover": "0.72 0.02 250" },
  }),
];

const BY_ID = new Map(THEMES.map((t) => [t.id, t]));

/** A theme's name as shown: Terno's own two in the active language, the rest (product names, the user's own) as they are. */
export function themeName(theme: Pick<Theme, "id" | "name">): string {
  if (theme.id === "terno-light") return t("ui.theme.ternoLight");
  if (theme.id === "terno-dark") return t("ui.theme.ternoDark");
  // the style it belongs to has a Spanish name; its colors go by the same one
  if (theme.id === "graphite-light" || theme.id === "graphite-dark") return t("design.graphite");
  if (theme.id === "relief-light" || theme.id === "relief-dark") return t("design.relief");
  if (theme.id === "prism-light" || theme.id === "prism-dark") return t("design.prism");
  if (theme.id === "first-snow-light") return t("ui.theme.firstSnow");
  if (theme.id === "glass-bauble-light") return t("ui.theme.glassBauble");
  return theme.name;
}

export function builtinTheme(id: string): Theme | undefined {
  return BY_ID.get(id);
}

export function themesFor(mode: ThemeMode): Theme[] {
  return THEMES.filter((t) => t.mode === mode);
}

/** Plan 465: the Christmas palettes (light only), a group of their own at the top of the light palettes in December */
export const CHRISTMAS_THEMES: readonly string[] = ["first-snow-light", "glass-bauble-light"];

export interface ThemeGroup {
  /** "christmas" gets a heading; "all" is the palettes as they've always been listed */
  id: "christmas" | "all";
  themes: Theme[];
}

/**
 * A picker's palettes for `mode`, in groups: in December (the local month at `now`) the light palettes start with the
 * Christmas group, then the rest; the rest of the year they're one list, the Christmas palettes at its end (core's order)
 */
export function themeGroups(mode: ThemeMode, now: number = Date.now()): ThemeGroup[] {
  const all = themesFor(mode);
  if (mode !== "light" || new Date(now).getMonth() !== 11) return [{ id: "all", themes: all }];
  return [
    { id: "christmas", themes: all.filter((t) => CHRISTMAS_THEMES.includes(t.id)) },
    { id: "all", themes: everydayThemes(mode) },
  ];
}

/**
 * The palettes for `mode` but the seasonal ones, in any month: setup's list (the owner, 2026-12-15: a new user meets
 * the Christmas palettes through the sidebar's card and its First snowfall, never as a pick in setup)
 */
export function everydayThemes(mode: ThemeMode): Theme[] {
  return themesFor(mode).filter((t) => !CHRISTMAS_THEMES.includes(t.id));
}

/** A custom theme over its built-in base: its tokens, then everything derived from them that it didn't set. */
export function resolveCustomTheme(custom: CustomTheme): Theme {
  const base = BY_ID.get(custom.extends) ?? BY_ID.get(DEFAULT_THEME[custom.mode])!;
  const input = BUILTIN_INPUTS.get(base.id)!;
  const own = Object.fromEntries(Object.entries(custom.tokens).map(([k, v]) => [k, formatOklch(parseColor(v!))]));
  const tokens = { ...input.tokens } as BaseInput;
  const overrides: Partial<Record<ThemeToken, string>> = { ...input.overrides };
  for (const [k, v] of Object.entries(own)) {
    if ((BASE as readonly string[]).includes(k)) tokens[k as keyof BaseInput] = v;
    else overrides[k as ThemeToken] = v;
  }
  const catList = CAT_NAMES.map((n, i) => own[`cat-${n}`] ?? input.cats[i]!) as unknown as Cats;
  // custom colors render exactly: no native vibrancy behind them
  return { id: `custom:${custom.id}`, name: custom.name, mode: custom.mode, vibrancy: false, tokens: derive({ mode: custom.mode, tokens, cats: catList, overrides }) };
}
