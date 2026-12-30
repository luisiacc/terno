import { BUILTIN_THEMES, CATEGORY_COLORS, customThemeSchema, DEFAULT_THEME, THEME_TOKENS } from "@terno/core";
import { describe, expect, it } from "vitest";
import { composite, contrast, oklchToRgb, parseColor } from "./color";
import { builtinTheme, CHRISTMAS_THEMES, everydayThemes, glassAlpha, resolveCustomTheme, SCENES, themeGroups, THEMES, themesFor } from "./registry";

describe("theme registry", () => {
  it("matches core's built-in list, in order, with unique ids", () => {
    expect(THEMES.map((t) => ({ id: t.id, mode: t.mode }))).toEqual(BUILTIN_THEMES.map((t) => ({ id: t.id, mode: t.mode })));
    expect(new Set(THEMES.map((t) => t.id)).size).toBe(THEMES.length);
    expect(themesFor("light")).toHaveLength(14);
    expect(themesFor("dark")).toHaveLength(14);
  });

  it("draws every palette's sidebar in the page's own inks and fills, so plan 465's sidebar tokens changed nothing", () => {
    // (plan 585: Prism's sidebar is on its lit ground, so two of its inks are a step firmer)
    // (the palettes that draw a scene have a sidebar of their own lightness, in inks of its own)
    for (const t of THEMES.filter((t) => !t.id.startsWith("prism-") && !t.scene)) {
      const k = t.tokens;
      expect(k["sidebar-muted"], t.id).toBe(k["muted-foreground"]);
      expect(k["sidebar-count"], t.id).toBe(k["unread-ink"]);
      expect(k["sidebar-destructive-ink"], t.id).toBe(k["destructive-ink"]);
      expect(k["sidebar-field"], t.id).toBe(k.field);
      expect(k["sidebar-ghost"], t.id).toBe(k.muted);
      expect(k["sidebar-unread"], t.id).toBe(k.unread);
      // the strong ink on the sidebar (Settings' heading, a hovered control) is the page's ink
      expect(k["sidebar-accent-foreground"], t.id).toBe(k.foreground);
      expect(k["sidebar-ring"], t.id).toBe(k.ring);
    }
  });

  // Codex's code review: a custom palette keeps its own field on the sidebar too (its keycaps, Settings' search)
  it("a custom palette's own field is its sidebar's field", () => {
    const custom = resolveCustomTheme({ id: "mine", name: "Mine", mode: "light", extends: "atelier-light", tokens: { field: "0.5 0.2 30 / 12%" } } as never);
    expect(custom.tokens["sidebar-field"]).toBe(custom.tokens.field);
  });

  it("has defaults for both modes", () => {
    expect(builtinTheme(DEFAULT_THEME.light)?.mode).toBe("light");
    expect(builtinTheme(DEFAULT_THEME.dark)?.mode).toBe("dark");
  });

  it("gives every theme every token as a parseable oklch color", () => {
    for (const t of THEMES) {
      expect(Object.keys(t.tokens).sort()).toEqual([...THEME_TOKENS].sort());
      for (const [k, v] of Object.entries(t.tokens)) {
        expect(v, `${t.id} ${k}`).toMatch(/^oklch\(/);
        expect(() => parseColor(v)).not.toThrow();
      }
    }
  });

  it("derives tokens: copies, ring alpha, light/dark chrome", () => {
    const light = builtinTheme("terno-light")!.tokens;
    const dark = builtinTheme("terno-dark")!.tokens;
    expect(light["card-foreground"]).toBe(light.foreground);
    expect(light["sidebar-primary"]).toBe(light.primary);
    expect(light["row-rail"]).toBe(light.primary);
    expect(light.secondary).toBe(light.muted);
    // ring: primary at the lowest alpha ≥ .55 that still reaches 3:1 on the background and on the sidebar
    expect(parseColor(light.ring).alpha).toBe(0.8);
    expect(parseColor(dark.ring).alpha).toBe(0.65);
    expect(parseColor(light.overlay).alpha).toBe(0.16);
    expect(parseColor(dark.overlay).alpha).toBe(0.6);
    expect(parseColor(dark["sidebar-translucent"]).alpha).toBe(0.62);
  });

  it("the shell's ground is always the sidebar's, a touch deeper in dark, never a theme's own (plan 250)", () => {
    const light = builtinTheme("lumen-light")!.tokens;
    const dark = builtinTheme("lumen-dark")!.tokens;
    expect(light.shell).toBe(light.sidebar);
    expect(parseColor(dark.shell).l).toBeCloseTo(parseColor(dark.sidebar).l - 0.02, 3);
    expect(parseColor(dark["shell-translucent"]).alpha).toBe(0.62);
    // a custom theme can't set it to something its sidebar ink wasn't checked on
    const custom = resolveCustomTheme({ id: "custom-x", name: "x", extends: "lumen-dark", mode: "dark", tokens: { shell: "oklch(0.9 0 0)" } } as never);
    expect(parseColor(custom.tokens.shell).l).toBeCloseTo(parseColor(custom.tokens.sidebar).l - 0.02, 3);
  });

  it("only Terno, Apple and Prism (plan 585) sit on the native vibrancy; fonts belong to designs, not palettes (plan 15)", () => {
    expect(THEMES.filter((t) => t.vibrancy).map((t) => t.id)).toEqual(["terno-light", "apple-light", "prism-light", "terno-dark", "prism-dark"]);
    expect(THEMES.every((t) => !("font" in t))).toBe(true);
  });
});

describe("plan 07 tokens", () => {
  it("hairline is ink at 11 %; highlight is white at 16 % / 6 %", () => {
    expect(parseColor(builtinTheme("terno-light")!.tokens.hairline).alpha).toBe(0.11);
    expect(parseColor(builtinTheme("terno-dark")!.tokens.hairline).alpha).toBe(0.11);
    expect(parseColor(builtinTheme("terno-light")!.tokens.highlight).alpha).toBe(0.16);
    expect(parseColor(builtinTheme("nord")!.tokens.highlight).alpha).toBe(0.06);
  });

  it("tint sits between the background and the ink, and text on it still reads", () => {
    for (const t of THEMES) {
      const [bg, tint, fg] = [t.tokens.background, t.tokens.tint, t.tokens.foreground].map((c) => parseColor(c).l);
      expect(Math.abs(tint! - bg!), t.id).toBeLessThanOrEqual(Math.abs(fg! - bg!) * 0.08);
      expect(contrast(t.tokens["muted-foreground"], t.tokens.tint, t.tokens.background), t.id).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("the draft label steps away from destructive only when a row would make it unreadable", () => {
    // Dracula's destructive reads at 3.52:1 on its selected row: stepped lighter
    const dracula = builtinTheme("dracula")!.tokens;
    expect(parseColor(dracula["draft-foreground"]).l).toBeGreaterThan(parseColor(dracula.destructive).l);
    expect(contrast(dracula["draft-foreground"], dracula["row-selected"])).toBeGreaterThanOrEqual(4.5);
    // Gruvbox's reads everywhere already: unchanged (plan 160: GitHub's selection deepened to the tint floor, so it steps now)
    const gv = builtinTheme("gruvbox-light")!.tokens;
    expect(gv["draft-foreground"]).toBe(gv.destructive);
  });

  it("menus are translucent only as far as their text stays readable over black and white", () => {
    const white = parseColor("oklch(1 0 0)");
    // dark ink reads on a white menu over anything at the lowest alpha
    expect(glassAlpha(white, [parseColor("oklch(0.15 0 0)")])).toBe(0.88);
    // light grey text on a white menu fails over black until the menu is solid enough
    expect(glassAlpha(white, [parseColor("oklch(0.56 0 0)")])).toBeGreaterThan(0.88);
    // Nord's muted text would read 3.74:1 at 88 % over white: its menus go solid
    expect(parseColor(builtinTheme("nord")!.tokens["popover-glass"]).alpha).toBe(1);
  });

  it("custom themes re-derive the plan 07 tokens from their own colors", () => {
    const custom = customThemeSchema.parse({ id: "gris", name: "Gris", mode: "light", extends: "terno-light", tokens: { popover: "#f0f0f0", "muted-foreground": "#777777" } });
    const t = resolveCustomTheme(custom);
    expect(t.tokens["popover-glass"]).not.toBe(builtinTheme("terno-light")!.tokens["popover-glass"]);
  });

  // plan 193 (Codex review): stepping the preview toward the ink must not sink it on a selection that sits near the ink
  it("a one-line row's preview reads on every row fill, even where the selection is inverted", () => {
    const custom = customThemeSchema.parse({ id: "negro", name: "Negro", mode: "light", extends: "terno-light", tokens: { foreground: "#000000", "row-selected": "#000000", "row-selected-foreground": "#ffffff", "muted-foreground": "#757575" } });
    const t = resolveCustomTheme(custom);
    // never below the quiet ink it replaces, or AA, on any of a row's fills
    for (const fill of ["background", "pane", "row-hover", "row-selected"] as const) {
      const floor = Math.min(4.5, contrast(t.tokens["muted-foreground"], t.tokens[fill], t.tokens.background));
      expect(contrast(t.tokens["row-preview"], t.tokens[fill], t.tokens.background), fill).toBeGreaterThanOrEqual(floor - 0.01);
    }
    // and in the built-in themes it is a step darker than the quiet ink, never lighter
    const base = builtinTheme("terno-light")!;
    expect(contrast(base.tokens["row-preview"], base.tokens.pane)).toBeGreaterThan(contrast(base.tokens["muted-foreground"], base.tokens.pane));
  });

  it("plan 208 (after relief-r03): a read row's words sit between the ink and the one-line preview, in every built-in theme", () => {
    for (const t of THEMES) {
      const on = (k: "foreground" | "row-read" | "row-preview") => contrast(t.tokens[k], t.tokens.pane, t.tokens.background);
      expect(on("row-read"), t.id).toBeLessThan(on("foreground"));
      expect(on("row-read"), t.id).toBeGreaterThan(on("row-preview"));
    }
  });

  it("plan 324: What matters' sentences sit between a read row's words and the one-line preview, in every built-in theme", () => {
    for (const t of THEMES) {
      const on = (k: "row-read" | "feed-ink" | "row-preview") => contrast(t.tokens[k], t.tokens.pane, t.tokens.background);
      expect(on("feed-ink"), t.id).toBeLessThan(on("row-read"));
      expect(on("feed-ink"), t.id).toBeGreaterThan(on("row-preview"));
      expect(on("feed-ink"), t.id).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("plan 324 (the owner: \"the heavier lighter design\"): the medium-weight sentences a step lighter than feed-ink, still AA", () => {
    for (const t of THEMES) {
      const on = (k: "feed-ink" | "feed-sentence" | "muted-foreground") => contrast(t.tokens[k], t.tokens.pane, t.tokens.background);
      expect(on("feed-sentence"), t.id).toBeLessThan(on("feed-ink"));
      expect(on("feed-sentence"), t.id).toBeGreaterThanOrEqual(4.5);
      // light: calmer than the quiet ink, about the reference's grey (the owner: "too dark"); dark as it was ("fine")
      if (t.mode === "light") expect(on("feed-sentence"), t.id).toBeLessThan(Math.min(on("muted-foreground"), 6));
      else expect(on("feed-sentence"), t.id).toBeGreaterThan(on("muted-foreground"));
    }
  });

  it("plan 208 (after relief-r03): a read row's words hold AA where a blend of two passing inks wouldn't (Codex code review)", () => {
    const custom = customThemeSchema.parse({ id: "azul", name: "Azul", mode: "light", extends: "terno-light", tokens: { background: "#ffffff", pane: "#ffffff", "row-hover": "#ffffff", foreground: "#1e6efa", "muted-foreground": "#767676" } });
    const t = resolveCustomTheme(custom);
    // the plain 28% blend is 4.46:1 here
    expect(contrast(t.tokens["row-read"], t.tokens.background, t.tokens.background)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("plan 194: unread owns its hue", () => {
  it("Atelier's dark is Graphite's dark palette (the owner: Atelier's own was too dark)", () => {
    expect(builtinTheme("atelier-dark")!.tokens).toEqual(builtinTheme("graphite-dark")!.tokens);
  });

  // a color this grey reads as no hue at all (slate), and an unread this grey (Gruvbox Dark) owns none
  const HUED = 0.05;
  const hueGap = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
  it("keeps every category and account color 30° of hue from the palette's unread mark", () => {
    const clashes: string[] = [];
    for (const t of THEMES) {
      const unread = parseColor(t.tokens.unread);
      if (unread.c < HUED) continue;
      for (const name of CATEGORY_COLORS) {
        const cat = parseColor(t.tokens[`cat-${name}`]);
        if (cat.c >= HUED && hueGap(cat.h, unread.h) < 30) clashes.push(`${t.id}: ${name} ${Math.round(hueGap(cat.h, unread.h))}°`);
      }
    }
    expect(clashes).toEqual([]);
  });
});

describe("custom themes", () => {
  it("keep a theme saved with the retired indigo tokens, its colors under brown's names (plan 194)", () => {
    const only = customThemeSchema.parse({ id: "old", name: "Old", mode: "light", extends: "terno-light", tokens: { "cat-indigo": "oklch(0.5 0.2 265)", "cat-indigo-ink": "#112266" } });
    expect(only.tokens).toEqual({ "cat-brown": "oklch(0.5 0.2 265)", "cat-brown-ink": "#112266" });
    expect(resolveCustomTheme(only).tokens["cat-brown"]).toBe("oklch(0.5 0.2 265)");
    // one the theme set under the new name wins
    expect(customThemeSchema.parse({ id: "both", name: "Both", mode: "light", extends: "terno-light", tokens: { "cat-indigo": "#3355ff", "cat-brown": "#884422" } }).tokens).toEqual({ "cat-brown": "#884422" });
  });

  it("extend a built-in to a full map and re-derive what follows from their colors", () => {
    const custom = customThemeSchema.parse({ id: "rosa", name: "Rosa", mode: "dark", extends: "dracula", tokens: { primary: "#ff79c6", "cat-rose": "oklch(0.7 0.2 0)" } });
    const t = resolveCustomTheme(custom);
    const base = builtinTheme("dracula")!.tokens;
    expect(t.id).toBe("custom:rosa");
    expect(Object.keys(t.tokens)).toHaveLength(THEME_TOKENS.length);
    expect(t.tokens.background).toBe(base.background);
    expect(t.tokens.primary).not.toBe(base.primary);
    // derived from the new primary
    expect(t.tokens["row-rail"]).toBe(t.tokens.primary);
    expect(t.tokens["chart-1"]).toBe(t.tokens.primary);
    expect(t.tokens["cat-rose"]).toBe("oklch(0.7 0.2 0)");
    expect(contrast(t.tokens["cat-rose-ink"], { ...parseColor(t.tokens["cat-rose"]), alpha: 0.15 }, t.tokens.background)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("plan 94: a filled button under the pointer", () => {
  it.each(THEMES.map((t) => [t.id, t] as const))("%s: is a visible step from the fill", (_, t) => {
    const [a, b] = [oklchToRgb(parseColor(t.tokens.primary)), oklchToRgb(parseColor(t.tokens["primary-hover"]))];
    expect(Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b)).toBeGreaterThan(0.04);
  });
});

describe("plan 125: the danger button's top light", () => {
  it.each(THEMES.map((t) => [t.id, t] as const))("%s: its lower stop is a visible step darker than the fill", (_, t) => {
    expect(parseColor(t.tokens["destructive-shade"]).l).toBeLessThan(parseColor(t.tokens.destructive).l);
    const [a, b] = [oklchToRgb(parseColor(t.tokens.destructive)), oklchToRgb(parseColor(t.tokens["destructive-shade"]))];
    expect(Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b)).toBeGreaterThan(0.04);
  });
});

describe("plan 66: a hovered sidebar row", () => {
  // a fill as painted over the sidebar, and how far it sits from the bare sidebar
  const away = (fill: string, sidebar: string) => {
    const under = { ...oklchToRgb(parseColor(sidebar)), alpha: 1 };
    const c = composite(oklchToRgb(parseColor(fill)), under);
    return Math.hypot(c.r - under.r, c.g - under.g, c.b - under.b);
  };

  it.each(THEMES.map((t) => [t.id, t] as const))("%s: is filled, and a step lighter than the selected row", (_, t) => {
    const hover = away(t.tokens["sidebar-hover"], t.tokens.sidebar);
    const selected = away(t.tokens["sidebar-accent"], t.tokens.sidebar);
    expect(hover).toBeGreaterThan(0);
    expect(hover / selected).toBeCloseTo(0.6, 1);
  });

  it("follows a custom theme's own selected fill", () => {
    const t = resolveCustomTheme({ id: "custom-x", name: "X", mode: "light", extends: "terno-light", tokens: { "sidebar-accent": "oklch(0.9 0.02 250)" } })!;
    expect(t.tokens["sidebar-hover"]).toBe("oklch(0.9 0.02 250 / 0.6)");
  });
});

describe("plan 465: the Christmas palettes", () => {
  const ids = (ts: { id: string }[]) => ts.map((t) => t.id);
  const at = (y: number, m: number, d: number) => new Date(y, m, d, 12).getTime();

  it("are light only, each with a scene of its own, and no other palette has one", () => {
    expect(CHRISTMAS_THEMES).toEqual(["first-snow-light", "glass-bauble-light"]);
    for (const id of CHRISTMAS_THEMES) expect(builtinTheme(id)?.mode).toBe("light");
    expect(THEMES.filter((t) => t.scene).map((t) => [t.id, t.scene])).toEqual([["first-snow-light", "first-snow"], ["glass-bauble-light", "glass-bauble"]]);
    expect([...new Set(THEMES.flatMap((t) => (t.scene ? [t.scene] : [])))].sort()).toEqual([...SCENES].sort());
  });

  it("lead the light palettes under their own group in December, any year", () => {
    for (const now of [at(2026, 11, 1), at(2027, 11, 31)]) {
      const [christmas, rest] = themeGroups("light", now);
      expect(christmas!.id).toBe("christmas");
      expect(ids(christmas!.themes)).toEqual(CHRISTMAS_THEMES);
      expect(rest!.id).toBe("all");
      expect(ids(rest!.themes)).toEqual(ids(themesFor("light")).filter((id) => !CHRISTMAS_THEMES.includes(id)));
    }
  });

  it("are at the end of the one light list the rest of the year, and never among the dark ones", () => {
    for (const now of [at(2026, 10, 30), at(2027, 0, 1)]) {
      const groups = themeGroups("light", now);
      expect(groups).toHaveLength(1);
      expect(ids(groups[0]!.themes).slice(-2)).toEqual(CHRISTMAS_THEMES);
    }
    const dark = themeGroups("dark", at(2026, 11, 24));
    expect(dark).toHaveLength(1);
    expect(ids(dark[0]!.themes)).toEqual(ids(themesFor("dark")));
  });

  it("are never in setup's list, in any month (the owner: a new user meets them through the card and its snowfall)", () => {
    expect(ids(everydayThemes("light"))).toEqual(ids(themesFor("light")).filter((id) => !CHRISTMAS_THEMES.includes(id)));
    expect(ids(everydayThemes("light"))).toHaveLength(themesFor("light").length - CHRISTMAS_THEMES.length);
    expect(ids(everydayThemes("dark"))).toEqual(ids(themesFor("dark")));
  });

  it("a custom palette over one draws no scene", () => {
    const custom = resolveCustomTheme({ id: "mine", name: "Mine", mode: "light", extends: "first-snow-light", tokens: { primary: "#112233" } } as never);
    expect(custom.scene).toBeUndefined();
  });
});
