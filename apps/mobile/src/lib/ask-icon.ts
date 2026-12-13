/**
 * Plan 431: Ask's icon, the owner's pick of round 2 (Opus 3): a round speech bubble with the logo's bold T inside. One
 * shape for both places it's drawn: the tab bar's slot takes it as images (`pnpm --filter @terno/mobile ask-icon` draws
 * assets/icons/ask*.png from here), Search's Ask row as a vector (`AskIcon`). On a 28-unit square, the glyph within
 * the middle 20 as SF Symbols sit in a tab bar; line weights at SF's Regular (the bubble) and the mark's bold T.
 */
export const ASK_ICON = {
  box: 28,
  paths: [
    { d: "M10.37 20.99A8.6 8.6 0 1 0 6.55 17.5L5.2 22.2Z", width: 1.7 },
    { d: "M10.4 10.3h7.2M14 10.3v6.9", width: 2.5 },
  ],
} as const;

/** the icon as an SVG document, in `color` */
export const askIconSvg = (color: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ASK_ICON.box} ${ASK_ICON.box}" fill="none" stroke="${color}" stroke-linecap="round" stroke-linejoin="round">${ASK_ICON.paths.map((p) => `<path stroke-width="${p.width}" d="${p.d}"/>`).join("")}</svg>`;

/** the tab bar's image sizes: 28 pt at 1x, 2x and 3x (Metro picks by the screen's scale) */
export const ASK_ICON_PNGS = { "ask.png": 28, "ask@2x.png": 56, "ask@3x.png": 84 } as const;
