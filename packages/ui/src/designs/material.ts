/**
 * What the shell is made of (plan 584): a design picks one preset, and generate.ts writes it as variables of its
 * `[data-design]` block, as `depth.ts` does for controls. Token references only, so any palette works in any material,
 * and a nested preview draws in its own.
 *
 * `solid` is exactly what the carded shell drew before (plan 250). `glass` lights the ground with a still, soft glow from
 * the palette's own accents and lets a little of it through the panes. A pane is painted once, by its card: what fills it
 * is transparent, so two translucent layers never add up. No blur on the panes (the glow has no detail to blur, and a
 * blur under a scrolling list costs every frame); only what floats over content blurs it.
 */
export const MATERIAL_IDS = ["solid", "glass"] as const;
export type MaterialId = (typeof MATERIAL_IDS)[number];

export const MATERIAL_VARS = [
  /** the light on the shell's ground (a background image over --shell) */
  "--ground-image",
  /** a pane's card: its corners, its fill, its edge and what it casts */
  "--pane-radius",
  "--pane-fill",
  "--pane-edge",
  "--pane-lift",
  /** the list's card, where its fill is its own */
  "--pane-list-card",
  /** what fills the list's card and the reader's */
  "--pane-list-fill",
  "--pane-reader-fill",
  /** what lies over a pane's own content (a sticky foot, a page over the reader), and its blur */
  "--pane-cover",
  "--pane-cover-filter",
  /** the ground's light under the list, evened out, where a patch of the pane is painted again (globals.css pane-patch) */
  "--pane-patch-light",
  /** a neutral raised control: Compose, an outline button, Reply and Forward */
  "--raised-fill",
  /** a dialog and the palette, and their blur */
  "--dialog-fill",
  "--dialog-filter",
] as const;
export type MaterialVar = (typeof MATERIAL_VARS)[number];

const mix = (token: string, pct: number) => `color-mix(in oklab, var(${token}) ${pct}%, transparent)`;

/**
 * What glass asks for. How much of it a palette gives is its own (themes/glass.ts writes the `glow-*` and `*-glass` tokens): less light and more fill where its words need it.
 */
/** The least of a pane that is its own fill (%); the rest is the ground's light. "Not a lot" (the owner) */
export const GLASS_PANE = 70;
/** and of a dialog, which may lie over anything */
export const GLASS_DIALOG = 90;
/** The ground's lights: the palette's accent, the token it is drawn with, its strength (%) at the centre, the centre and the radii (% of the window), fading evenly to nothing */
export const GLASS_LIGHTS = [
  { source: "ai", token: "--glow-start", pct: 22, at: [0, 0], radii: [70, 60] },
  { source: "cat-cyan", token: "--glow-end", pct: 20, at: [100, 100], radii: [60, 70] },
  { source: "cat-violet", token: "--glow-top", pct: 15, at: [62, 0], radii: [50, 45] },
] as const;

export const MATERIALS: Record<MaterialId, Record<MaterialVar, string>> = {
  solid: {
    "--ground-image": "none",
    "--pane-radius": "calc(var(--ds-radius-sm) + 2px)",
    "--pane-fill": "var(--background)",
    "--pane-edge": "var(--hairline)",
    "--pane-lift": "0 0 transparent",
    "--pane-list-card": "var(--background)",
    "--pane-list-fill": "var(--pane)",
    "--pane-reader-fill": "var(--background)",
    "--pane-cover": "var(--background)",
    "--pane-cover-filter": "none",
    "--pane-patch-light": "transparent",
    "--raised-fill": "var(--card)",
    "--dialog-fill": "var(--popover)",
    "--dialog-filter": "none",
  },
  glass: {
    "--ground-image": GLASS_LIGHTS.map((l) => `radial-gradient(${l.radii[0]}% ${l.radii[1]}% at ${l.at[0]}% ${l.at[1]}%, var(${l.token}), transparent)`).join(", "),
    "--pane-radius": "var(--ds-radius-2xl)",
    "--pane-fill": "var(--pane-glass)",
    "--pane-edge": "var(--hairline)",
    // lit along the top edge, as a pane of glass is, over a wide soft shadow
    "--pane-lift": `inset 0 1px var(--highlight), 0 1px 2px ${mix("--shadow-color", 50)}, 0 16px 40px -24px var(--shadow-color)`,
    "--pane-list-card": "var(--list-glass)",
    "--pane-list-fill": "transparent",
    "--pane-reader-fill": "transparent",
    "--pane-cover": mix("--background", 92),
    "--pane-cover-filter": "blur(20px) saturate(1.4)",
    "--pane-patch-light": "color-mix(in oklab, var(--glow-start) 45%, transparent)",
    "--raised-fill": "var(--raised-glass)",
    "--dialog-fill": "var(--dialog-glass)",
    "--dialog-filter": "blur(28px) saturate(1.6)",
  },
};

/** With the OS asking for less transparency, glass keeps its shape and light but nothing shows through (globals.css's rule for vibrancy, too) */
export const GLASS_OPAQUE: Partial<Record<MaterialVar, string>> = {
  "--pane-fill": "var(--background)",
  "--pane-list-card": "var(--pane)",
  "--raised-fill": "var(--card)",
  "--pane-cover": "var(--background)",
  "--pane-cover-filter": "none",
  "--dialog-fill": "var(--popover)",
  "--dialog-filter": "none",
};
