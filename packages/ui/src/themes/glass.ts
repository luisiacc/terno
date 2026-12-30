/**
 * Plan 584: how much of the light behind it a palette's glass can let through, from the palette's own colours (as
 * `popover-glass` is) and the pairs contrast.ts already holds: what reads on a solid pane, sidebar or dialog reads through
 * the glass. A deep sidebar beside a white page (First Snow), or a count that only just reads, takes less; a palette with
 * no room at all comes out opaque. The built-in palettes' strengths are worked out by gen:themes (glass.generated.ts); a
 * palette of the user's, when it's made.
 */
import type { ThemeToken } from "@terno/core";
import { GLASS_DIALOG, GLASS_LIGHTS, GLASS_PANE } from "../designs/material";
import { composite, luminance, oklchToRgb, rgbToOklch, withAlpha, type Oklch, type Rgb } from "./color";
import { CAT_NAMES } from "./constants";
import { CONTRAST_PAIRS, SIDEBAR_GROUND_PAIRS, type ContrastPair } from "./contrast";

type Read = (k: ThemeToken) => Oklch;

/** What a palette gives of what glass asks for: its lights (a share of theirs), and how much of a pane and of a dialog is its own fill */
export interface GlassStrength {
  light: number;
  pane: number;
  dialog: number;
}

/** The greys the system's sidebar material takes from the desktop, in a light window and a dark one: never plain black or white */
export const DESKTOP_GREYS = { light: [150, 200, 255], dark: [0, 50, 100] } as const;

const grey = (v: number): Rgb => ({ r: v / 255, g: v / 255, b: v / 255, alpha: 1 });
const LIST: readonly ThemeToken[] = ["pane", "row-hover", "row-selected"];
/** what a pair is drawn over in the end: the surface that turns to glass */
const surfaceOf = (p: ContrastPair): ThemeToken => p.overToken ?? (p.tint || p.alpha !== undefined ? "background" : p.bg);
const ON_LIST = pairsOn((p) => LIST.includes(surfaceOf(p)));
const ON_READER = pairsOn((p) => surfaceOf(p) === "background");
/** a category's dot and an account's diamond in a row: held where the solid row holds them (contrast.ts asks it of the page alone) */
const DOTS: readonly ContrastPair[] = CAT_NAMES.flatMap((c) => LIST.map((bg): ContrastPair => ({ fg: `cat-${c}`, bg, min: 3 })));
/** (a raised control: Compose, Reply, an outline button) */
const ON_RAISED = pairsOn((p) => p.bg === "card" && ["foreground", "foreground-soft", "muted-foreground"].includes(p.fg));
const ON_SIDEBAR = pairsOn((p) => surfaceOf(p).startsWith("sidebar") && p.bg !== "sidebar-primary");
const ON_DIALOG: readonly ContrastPair[] = [...pairsOn((p) => surfaceOf(p) === "popover"), { fg: "success-ink", bg: "popover", min: 4.5 }, { fg: "popover-foreground", bg: "popover", min: 4.5 }];

/** (`over`: a menu's own glass, over anything) */
function pairsOn(on: (p: ContrastPair) => boolean): readonly ContrastPair[] {
  return CONTRAST_PAIRS.filter((p) => !p.over && on(p));
}

const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** How strong a light is at a point of the window (both in %), as a share of its strength at the centre */
export const lightAt = (l: (typeof GLASS_LIGHTS)[number], x: number, y: number): number => Math.max(0, 1 - Math.hypot((x - l.at[0]) / l.radii[0], (y - l.at[1]) / l.radii[1]));

/**
 * The palette with its surfaces opaque, as they're painted on a solid style: a translucent page over the window, the rest
 * over the page. How much of them is clear is the glass's to say.
 */
function solidSurfaces(read: Read, mode: "light" | "dark"): Read {
  const flat = (k: ThemeToken, under: Rgb): Oklch => (read(k).alpha === 1 ? read(k) : rgbToOklch(composite(oklchToRgb(read(k)), under)));
  const background = flat("background", grey(mode === "light" ? 255 : 0));
  const page = oklchToRgb(background);
  const own: Partial<Record<ThemeToken, Oklch>> = { background, pane: flat("pane", page), card: flat("card", page), popover: flat("popover", page) };
  return (k) => own[k] ?? read(k);
}
const modeOf = (read: Read) => (read("background").l > 0.5 ? "light" : "dark");

/** A light as it's drawn: its accent at the light's strength, or less (a translucent accent stays as translucent) */
const glow = (accent: Oklch, l: (typeof GLASS_LIGHTS)[number], light: number) => withAlpha(accent, accent.alpha * (l.pct / 100) * light);

export function glassStrength(palette: Read, { mode = modeOf(palette), vibrancy = false, scene = false }: { mode?: "light" | "dark"; vibrancy?: boolean; scene?: boolean } = {}): GlassStrength {
  const read = solidSurfaces(palette, mode);
  // each colour converted once
  const known = new Map<ThemeToken, Rgb>();
  const rgb = (k: ThemeToken) => known.get(k) ?? (known.set(k, oklchToRgb(read(k))), known.get(k)!);
  const over = (k: ThemeToken, under: Rgb, alpha?: number) => composite(alpha === undefined ? rgb(k) : { ...rgb(k), alpha }, under);

  /** A pair's contrast on a ground that stands for `surfaces` */
  const on = (p: ContrastPair, surfaces: readonly ThemeToken[], ground: Rgb) => {
    const under = p.overToken && !surfaces.includes(p.overToken) ? over(p.overToken, ground) : ground;
    const alpha = p.tint ? 0.15 : p.alpha;
    const c = alpha === undefined && surfaces.includes(p.bg) ? under : over(p.bg, under, alpha);
    return ratio(luminance(composite(rgb(p.fg), c)), luminance(c));
  };
  /** Do these read over the grounds, as they must on the solid surface (the bar, or the palette's own where that's already under it)? */
  const reads = (pairs: readonly ContrastPair[], surfaces: readonly ThemeToken[], grounds: readonly Rgb[], solid: Rgb) =>
    pairs.every((p) => {
      const bar = Math.min(p.min, on(p, surfaces, solid));
      // (a hair of slack: a rounding isn't a change)
      return grounds.every((g) => on(p, surfaces, g) >= bar - 0.005);
    });

  /** The darkest and the lightest a ground gets with the lights on it, up to `maxX` % across */
  const lit = (ground: Rgb, light: number, maxX: number): Rgb[] => {
    const lights = GLASS_LIGHTS.map((l) => ({ l, rgb: oklchToRgb(glow(read(l.source), l, light)) }));
    let dark = ground, bright = ground;
    for (let x = 0; x <= maxX; x += 10)
      for (let y = 0; y <= 100; y += 10) {
        // the first light is painted on top
        const c = lights.reduceRight((under, { l, rgb: at }) => composite({ ...at, alpha: at.alpha * lightAt(l, x, y) }, under), ground);
        if (luminance(c) < luminance(dark)) dark = c;
        if (luminance(c) > luminance(bright)) bright = c;
      }
    return [dark, bright];
  };
  /** The least opacity from `from` (%) at which `ok` holds */
  const least = (from: number, ok: (alpha: number) => boolean) => {
    for (let pct = from; pct < 100; pct += 2) if (ok(pct / 100)) return pct / 100;
    return 1;
  };

  const page = over("background", grey(255));
  const shell = over("shell", page);
  // the sidebar's words are on the ground itself, at most 40 % of the window (lib/panes.ts: 360 px of 980). A palette with a
  // scene in it holds more there (plan 465)
  const sidebar = scene ? [...ON_SIDEBAR, ...SIDEBAR_GROUND_PAIRS] : ON_SIDEBAR;
  const desktops = vibrancy ? DESKTOP_GREYS[mode].map((v) => over("shell-translucent", grey(v))) : [];
  const light = [1, 0.8, 0.6, 0.4, 0.2].find((k) => [shell, ...desktops].every((g) => reads(sidebar, ["sidebar"], lit(g, k, 40), g))) ?? 0;
  // under the panes, the desktop too where the window lets it through
  const grounds = [shell, ...desktops].flatMap((g) => lit(g, light, 100));
  const dots = DOTS.filter((p) => on(p, ["pane"], over("pane", page)) >= p.min);
  const pane = least(GLASS_PANE, (a) => {
    const list = grounds.map((g) => over("pane", g, a));
    const reader = grounds.map((g) => over("background", g, a));
    return reads([...ON_LIST, ...dots], ["pane"], list, over("pane", page)) && reads(ON_READER, ["background"], reader, page) && reads(ON_RAISED, ["card"], [...list, ...reader, ...grounds].map((g) => over("card", g, a)), over("card", page));
  });
  // anything may be behind a dialog: a white newsletter, a dark one
  const dialog = least(GLASS_DIALOG, (a) => reads(ON_DIALOG, ["popover"], [0, 255].map((v) => over("popover", grey(v), a)), over("popover", page)));
  return { light, pane, dialog };
}

/** The palette's glass at a strength */
export function glassTokens(palette: Read, { light, pane, dialog }: GlassStrength): Record<"glow-start" | "glow-end" | "glow-top" | "list-glass" | "pane-glass" | "raised-glass" | "dialog-glass", Oklch> {
  const read = solidSurfaces(palette, modeOf(palette));
  const [start, end, top] = GLASS_LIGHTS.map((l) => glow(read(l.source), l, light)) as [Oklch, Oklch, Oklch];
  return { "glow-start": start, "glow-end": end, "glow-top": top, "list-glass": withAlpha(read("pane"), pane), "pane-glass": withAlpha(read("background"), pane), "raised-glass": withAlpha(read("card"), pane), "dialog-glass": withAlpha(read("popover"), dialog) };
}
