import { describe, expect, it } from "vitest";
import type { ThemeToken } from "@terno/core";
import { GLASS_DIALOG, GLASS_LIGHTS, GLASS_PANE } from "../designs/material";
import { composite, luminance, oklchToRgb, parseColor, withAlpha, type Rgb } from "./color";
import { CAT_NAMES } from "./constants";
import { CONTRAST_PAIRS, contrastFailures, SIDEBAR_GROUND_PAIRS, STAR_ON_ROWS, type ContrastPair } from "./contrast";
import { strengthOf } from "./generate";
import { DESKTOP_GREYS, glassStrength, lightAt } from "./glass";
import { GLASS } from "./glass.generated";
import { builtinTheme, resolveCustomTheme, THEMES, type Theme } from "./registry";

const WHITE: Rgb = { r: 1, g: 1, b: 1, alpha: 1 };
const BLACK: Rgb = { r: 0, g: 0, b: 0, alpha: 1 };
const paint = (theme: Theme) => {
  const known = new Map<ThemeToken, Rgb>();
  const of = (k: ThemeToken) => known.get(k) ?? (known.set(k, oklchToRgb(parseColor(theme.tokens[k]))), known.get(k)!);
  return { of, on: (k: ThemeToken, under: Rgb, alpha?: number) => composite(alpha === undefined ? of(k) : { ...of(k), alpha }, under) };
};
const contrastOf = (fg: Rgb, on: Rgb) => {
  const [a, b] = [luminance(composite(fg, on)), luminance(on)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};
/** The lit ground as the browser paints it (each light's own token at its centre, fading to nothing), at every 5 % of the window */
function groundOf(theme: Theme, maxX: number, shell = paint(theme).on("shell", paint(theme).on("background", WHITE))): Rgb[] {
  const { of } = paint(theme);
  const out: Rgb[] = [];
  for (let x = 0; x <= maxX; x += 5)
    for (let y = 0; y <= 100; y += 5)
      out.push(GLASS_LIGHTS.reduceRight((under, l) => {
        const light = of(l.token.slice(2) as ThemeToken);
        return composite({ ...light, alpha: light.alpha * lightAt(l, x, y) }, under);
      }, shell));
  return out;
}
/** The pairs drawn on `base` surfaces (replaced by what's really under them): their ratio at its worst, and on the solid one */
function shortfalls(theme: Theme, pairs: readonly ContrastPair[], replaced: readonly ThemeToken[], grounds: readonly Rgb[], solid: Rgb, bar = (p: ContrastPair, own: number) => Math.min(p.min, own)): string[] {
  const { of, on } = paint(theme);
  const out: string[] = [];
  for (const p of pairs) {
    const drawn = (ground: Rgb) => {
      const under = !p.overToken || replaced.includes(p.overToken) ? ground : on(p.overToken, ground);
      return replaced.includes(p.bg) && !p.tint && p.alpha === undefined ? under : on(p.bg, under, p.tint ? 0.15 : p.alpha);
    };
    const own = contrastOf(of(p.fg), drawn(solid));
    const worst = Math.min(...grounds.map((g) => contrastOf(of(p.fg), drawn(g))));
    if (worst < bar(p, own) - 0.03) out.push(`${p.fg} / ${p.bg}${p.overToken ? ` over ${p.overToken}` : ""}: ${worst.toFixed(2)}, ${own.toFixed(2)} solid`);
  }
  return out;
}
const ROWS: readonly ThemeToken[] = ["background", "pane", "row-hover", "row-selected"];
/** everything drawn on a pane: words, marks, a category's badge and its dot */
const onPane = (p: ContrastPair) => !p.over && ROWS.includes(p.overToken ?? (p.tint || p.alpha !== undefined ? "background" : p.bg));
/** the lit ground under the panes: over the shell, and over the desktop in a palette whose window shows it (Codex on the code) */
function underPanes(theme: Theme): Rgb[] {
  const desktops = theme.vibrancy ? DESKTOP_GREYS[theme.mode].map((v) => paint(theme).on("shell-translucent", { r: v / 255, g: v / 255, b: v / 255, alpha: 1 })) : [];
  return [...groundOf(theme, 100), ...desktops.flatMap((g) => groundOf(theme, 100, g))];
}
/** a category's dot in a row, where the palette's solid row holds it (Codex's second look) */
const DOTS: readonly ContrastPair[] = CAT_NAMES.flatMap((c) => (["pane", "row-hover", "row-selected"] as const).map((bg): ContrastPair => ({ fg: `cat-${c}`, bg, min: 3 })));
const onSidebar = (p: ContrastPair) => (p.overToken ?? p.bg).startsWith("sidebar") && !["sidebar-primary"].includes(p.bg);

describe("glass in every palette (plan 585)", () => {
  it.each(THEMES.map((t) => [t.id, t] as const))("%s: what's drawn on a pane, the ground and a dialog reads through the glass as it does on the solid surface", (_id, theme) => {
    const { on } = paint(theme);
    const page = on("background", WHITE);
    const under = underPanes(theme);
    const panes = under.map((g) => on("pane-glass", g));
    const lists = under.map((g) => on("list-glass", g));
    const pairs = CONTRAST_PAIRS.filter(onPane);
    expect(pairs.length).toBeGreaterThan(80);
    const reader = (p: ContrastPair) => (p.overToken ?? p.bg) === "background";
    expect(shortfalls(theme, pairs.filter(reader), ["background"], panes, page)).toEqual([]);
    expect(shortfalls(theme, pairs.filter((p) => !reader(p)), ["background", "pane"], lists, on("pane", page))).toEqual([]);
    expect(shortfalls(theme, DOTS, ["pane"], lists, on("pane", page), (p, own) => (own >= p.min ? p.min : 0))).toEqual([]);
    // raised controls, on a pane and on the ground
    const raised = [...panes, ...lists, ...under].map((g) => on("raised-glass", g));
    expect(shortfalls(theme, CONTRAST_PAIRS.filter((p) => p.bg === "card" && ["foreground", "foreground-soft", "muted-foreground"].includes(p.fg)), ["card"], raised, on("card", page))).toEqual([]);
    // the sidebar's words are on the ground itself (at most 360 of 980 px, lib/panes.ts)
    const sidebar = [...CONTRAST_PAIRS.filter(onSidebar), ...(theme.scene ? SIDEBAR_GROUND_PAIRS : [])];
    expect(sidebar.length).toBeGreaterThan(20);
    const unlit = [on("shell", page), ...(theme.vibrancy ? DESKTOP_GREYS[theme.mode].map((v) => on("shell-translucent", { r: v / 255, g: v / 255, b: v / 255, alpha: 1 })) : [])];
    for (const ground of unlit) expect(shortfalls(theme, sidebar, ["sidebar"], groundOf(theme, 40, ground), ground)).toEqual([]);
    // a dialog, with a white mail or a black one behind it
    const dialogs = [BLACK, WHITE].map((g) => on("dialog-glass", g));
    const onDialog = CONTRAST_PAIRS.filter((p) => !p.over && (p.overToken ?? p.bg) === "popover");
    expect(shortfalls(theme, onDialog, ["popover"], dialogs, on("popover", page))).toEqual([]);
    expect(shortfalls(theme, [{ fg: "success-ink", bg: "popover", min: 4.5 }, { fg: "popover-foreground", bg: "popover", min: 4.5 }], ["popover"], dialogs, on("popover", page))).toEqual([]);
  });

  it.each(["prism-light", "prism-dark"])("%s gives all glass asks for, and holds AA itself, stars and drafts on the open row too", (id) => {
    const theme = builtinTheme(id)!;
    const alpha = (k: ThemeToken) => parseColor(theme.tokens[k]).alpha;
    expect([alpha("pane-glass"), alpha("raised-glass")]).toEqual([GLASS_PANE / 100, GLASS_PANE / 100]);
    expect(GLASS_LIGHTS.map((l) => alpha(l.token.slice(2) as ThemeToken))).toEqual(GLASS_LIGHTS.map((l) => l.pct / 100));
    expect(alpha("dialog-glass")).toBeGreaterThanOrEqual(GLASS_DIALOG / 100);
    expect(alpha("dialog-glass")).toBeLessThan(1);
    const panes = underPanes(theme).map((g) => paint(theme).on("pane-glass", g));
    const full = (p: ContrastPair) => p.min;
    expect(shortfalls(theme, DOTS, ["pane"], panes, paint(theme).of("pane"), full)).toEqual([]);
    expect(shortfalls(theme, [...CONTRAST_PAIRS.filter(onPane), ...STAR_ON_ROWS.filter((p) => p.bg !== "accent")], ["background", "pane"], panes, paint(theme).of("background"), full)).toEqual([]);
    expect(shortfalls(theme, CONTRAST_PAIRS.filter(onSidebar), ["sidebar"], groundOf(theme, 40), paint(theme).of("shell"), full)).toEqual([]);
  });

  it("the built-in palettes' strengths are worked out ahead (run `pnpm --filter @terno/ui gen:themes`), so launching works nothing out", () => {
    expect(GLASS).toEqual(Object.fromEntries(THEMES.map((t) => [t.id, strengthOf(t)])));
    expect(glassStrength((k) => parseColor(builtinTheme("prism-light")!.tokens[k]), { vibrancy: true })).toEqual(GLASS["prism-light"]);
  });

  // the system's sidebar material is a grey it takes from the desktop: anywhere in these, never plain black or white (Codex on the plan)
  it.each([["prism-light", "terno-light", [150, 180, 215, 255]], ["prism-dark", "terno-dark", [0, 40, 70, 100]]] as const)("%s: over the desktop, lights and all, the sidebar's words read at least as well as %s's do", (id, was, greys) => {
    const worst = (theme: Theme, grey: number, lit: boolean) => {
      const { of, on } = paint(theme);
      const desktop: Rgb = { r: grey / 255, g: grey / 255, b: grey / 255, alpha: 1 };
      const grounds = lit ? groundOf(theme, 40, on("shell-translucent", desktop)) : [on("shell-translucent", desktop)];
      return Math.min(...(["sidebar-foreground", "sidebar-muted", "sidebar-count"] as const).flatMap((ink) => grounds.flatMap((g) => [g, on("sidebar-accent", g)].map((c) => contrastOf(of(ink), c)))));
    };
    for (const grey of greys) expect(worst(builtinTheme(id)!, grey, true), `on ${grey}`).toBeGreaterThanOrEqual(worst(builtinTheme(was)!, grey, false));
  });

  it("a palette with less room lets less through: a deep sidebar beside a white page, and the user's own", () => {
    const alpha = (t: Theme, k: ThemeToken) => parseColor(t.tokens[k]).alpha;
    expect(alpha(builtinTheme("first-snow-light")!, "pane-glass")).toBeGreaterThan(GLASS_PANE / 100);
    // its own theme can't set the glass itself, and one that says nothing readable is opaque
    const own = resolveCustomTheme({ id: "x", name: "X", mode: "light", extends: "prism-light", tokens: { "muted-foreground": "oklch(0.7 0 0)", "pane-glass": "oklch(1 0 0 / 0.1)" } } as never);
    expect(alpha(own, "pane-glass")).toBeGreaterThan(0.9);
    // (Codex on the code) a translucent accent lights the ground as faintly as it was worked out, never at the full strength
    const faint = resolveCustomTheme({ id: "y", name: "Y", mode: "dark", extends: "lumen-dark", tokens: { ai: "#fff4" } } as never);
    expect(alpha(faint, "glow-start")).toBeLessThan((GLASS_LIGHTS[0].pct / 100) * 0.3);
    expect(shortfalls(faint, CONTRAST_PAIRS.filter(onSidebar), ["sidebar"], groundOf(faint, 40), paint(faint).of("shell"))).toEqual([]);
    // and a Late line close to the bar keeps to it
    const late = resolveCustomTheme({ id: "z", name: "Z", mode: "light", extends: "prism-light", tokens: { "late-ink": "#5a5a5a" } } as never);
    expect(contrastFailures(late).filter((f) => f.pair.startsWith("late-ink"))).toEqual([]);
    expect(shortfalls(late, CONTRAST_PAIRS.filter((p) => p.fg === "late-ink"), ["background", "pane"], underPanes(late).map((g) => paint(late).on("list-glass", g)), paint(late).of("pane"))).toEqual([]);
    // (Codex's second look) a translucent surface is the colour it shows over the page, never its own ink made solid
    const veil = resolveCustomTheme({ id: "v", name: "V", mode: "light", extends: "prism-light", tokens: { pane: "#00000008" } } as never);
    expect(withAlpha(parseColor(veil.tokens["list-glass"]), 1).l).toBeGreaterThan(0.9);
    // and a dialog's own words hold over a dark mail too
    const title = resolveCustomTheme({ id: "p", name: "P", mode: "light", extends: "first-snow-light", tokens: { "popover-foreground": "#696969" } } as never);
    expect(shortfalls(title, [{ fg: "popover-foreground", bg: "popover", min: 4.5 }], ["popover"], [BLACK, WHITE].map((g) => paint(title).on("dialog-glass", g)), paint(title).of("popover"))).toEqual([]);
    expect(withAlpha(parseColor(own.tokens["pane-glass"]), 1).l).toBeCloseTo(parseColor(own.tokens.background).l, 2);
  });
});
