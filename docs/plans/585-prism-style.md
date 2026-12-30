# Plan 585: Prism, a glass style

## Request (verbatim)

> can you make a new style(not palette) that's more transparent-ish(not a lot) but looks really modern and futuristic, show me how it looks

Then: "i like it, finish the list and land it on main".

## What existed

Six styles over plan 250's carded shell. Each pane painted an opaque fill of its own over its card's, 2 px apart in every style, so no style could be see-through. Relief (plan 208) set the pattern for a look that is neither type nor colour: a preset of token references (`surfaces.depth`).

## Design

- **`surfaces.material: "solid" | "glass"`** (`designs/material.ts`): the ground's light, the panes' fill, edge and corners, raised controls, covers and dialogs. `solid` is what every style drew before, held by a test. Token references only.
- **How clear the glass is belongs to the palette** (`themes/glass.ts`): six derived tokens, as `popover-glass` is. A pane is 70 % its own fill or as much more as its words need; the ground's lights are as strong as the sidebar's words allow; a dialog holds its words over a white mail or a black one. Prism's own pair gets everything; First Snow's panes are 88 %, Apple's opaque.
- **A pane is painted once, by its card**; what fills it is transparent in glass. No blur on them: the ground is soft gradients, and a blur under a scrolling list costs every frame. Covers and dialogs blur.
- **`layout.paneGap`**: 2 px as before, 8 in Prism; `lib/panes.ts` takes it from the design.
- **Depth `glass`**: a lit top edge and a short soft shadow.
- **Prism**: Geist, 1.25 icons, large medium-weight titles, 82 px rows, 16 px panes, pill buttons. On macOS the desktop's vibrancy shows through the ground.
- **Its colour pair** (every style names one): cool white and smoked blue-grey, ink controls.
- Drafts and the command palette stay solid: writing and commands read best on an even surface (the palette's sticky headings showed as bands on glass).
- Reduced transparency (the OS setting) makes panes, controls, covers and dialogs opaque.
- Pickers: rows of four and three.

## Tests

Unit: solid's literals, no glass value outside the palette's tokens, the opaque fallback; in all 28 palettes, every contrast pair drawn on a pane, a raised control, the sidebar and a dialog reads through the glass (`glass.test.ts`); over the desktop, Prism's sidebar reads at least as well as Terno's own; the pane math with a wider gap.

e2e: `prism.spec.ts` (each pane painted once, 8 px apart, dialogs glass, the palette solid, everything opaque with less transparency, the title bar on the window buttons' line), an `e2e-prism` project (@design and the axe and motion sweeps) with its baselines, the pickers' rows and counts, Settings' baselines in every style. Perf: Prism in the scrolling matrix and in the timed style switch.

## Revisions after the Codex review of the plan

1. Draft and Late words and the star fell under AA on Prism's own selected row: the pair's inks are firmer, and the test takes its pairs from `CONTRAST_PAIRS` instead of a list of its own.
2. "Works in any palette" was wrong: First Snow's green ground took a preview to 3.8:1 through a fixed 70 %. The strength is derived per palette.
3. Vibrancy: the sidebar's words over the desktop are held to what Terno's palettes already give there. Plain black or white can't be held by any palette with vibrancy, and the system's material is neither.
4. Dialogs have a contrast contract of their own (`dialog-glass`), not the menus'.
5. Not taken: an imported palette with a translucent background keeps it with less transparency on, in every style, as before this plan.
6. The site counts and shows seven styles and 26 palettes.
7. The title bar is lifted by the style's own gap, so the switch stays on the Mac's window buttons' line.
8. The original and the full message are one layer: what they cover is hidden already.
9. Prism is in the perf gate.
10. The palette's hints were on glass under a solid list: the whole panel is solid.
11. The digest's foot in the column is the list's surface again, not the page's.
12. The scripts, density bars, rating and contrast lists name Prism.

Also found while looking: What matters' hover controls drew a lighter box over a glass row (`pane-patch`), and the setup's colours left one swatch alone on a row (eight to a row now).

## Revisions after the Codex code review

1. The panes were held to AA over the shell, not over the desktop a vibrant window lets through: both now, against the system material's greys (`DESKTOP_GREYS`).
2. Category badges and their dots, the Late badge and a season's own sidebar pairs weren't in the check: the strength comes from the whole of `CONTRAST_PAIRS` (and `SIDEBAR_GROUND_PAIRS` for a season). Prism's own inks are firmer where that asked for it, so its panes stay at 70 %.
3. A translucent accent in a custom palette lit the ground at full strength in the sums and faintly on screen: the light's own alpha counts.
4. The list's pane has its own colour (`list-glass`): a palette whose `pane` differs from its page kept neither.
5. A dialog's lit edge took its words under AA in light: glass has no card sheen.
6. The patch under hover controls is opaque even where the shell lets the desktop through.
7. Launch derived every palette's glass: the built-in ones are worked out ahead (`glass.generated.ts`, `gen:themes`), and a test says when it's out of date.
8. The line over a scrolled conversation (`reader-context`) is tested in both transparency modes, and reading under it is a perf gate.

### Its second look

9. A palette's translucent surface (`pane: #00000008`) became solid black glass: surfaces are flattened over the page first.
10. In List, a conversation over the list kept the list's fill: the card is the page's once something covers the list.
11. Category dots in hovered and selected rows are in the check, where the solid row holds them; Prism's own dots are firmer in light.
12. The sidebar's lights are held against the desktop's greys too, each against that grey unlit; Prism's quiet sidebar inks are firmer.
13. A dialog's own words (`popover-foreground`) are in its check.
14. Not taken: a raised button's light takes a destructive label from 4.54 to 4.35 in Nord. It's Relief's sheen too, in one palette on one button.

Also found while looking: a mail's own frame painted the solid page over the glass, a whiter box around the words. On glass a themed mail's page paints nothing.

## The real window

Looked at in the Electron app over the desktop, light and dark: the system's material is grey 237 in light and 55 in a dark window, inside the ranges the contrast is held to.

## UI rating

One narrowed round on `cacb011b1` (everyday set, Prism, both raters): **the bar was not met**. Both give 7 overall, screens 6.5 to 8.5, 214 of 216 cells under 9. The styles already shipped were under it too, in plan 578's round (1,082 cells across five styles), over mostly the same complaints: the Christmas card over the small sidebar, faint placeholders, the search field moving with its count line, a dot in Split where List names the category, the draft shown three times.

Prism's own, fixed since and not rated again: in dark, recipient chips, menus and the draft card were too close to the pane under them.

Found by a rater, in every style and not this plan's: New message chosen from the palette while the sidebar has focus gives focus back to the sidebar, not To.
