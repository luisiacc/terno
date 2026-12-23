/**
 * Plan 541: Terno's dawn, the brand's blue with the morning coming in at a corner. Not a palette's: art, as the app icon's own
 * blue is, the same in every palette, light or dark. Setup's opening fills the window with it, its mark holds it, its pictures
 * stand on it (brand/dawn.tsx).
 */
/** its colors out from the light: the phone draws its own lit corner with them (it has no `in oklab`) */
export const DAWN_SKY = "#fff0c9 0%, #ffcf8f 13%, #ffaa9c 26%, #b9b4f7 39%, #6ea6ff 51%, #3a86ff 65%, #1f55df 85%, #1a3bb4 100%";
const dawn = (light: string) => `radial-gradient(140% 150% at ${light} in oklab, ${DAWN_SKY})`;

export const DAWN = dawn("94% -14%");
/** its light at the other corner: under Windows' caption buttons it would hide their glyphs, light or dark */
export const DAWN_LEFT = dawn("6% -14%");
/** what is drawn on it */
export const ON_DAWN = "#ffffff";
/** the mark's own, along its radius: deeper at the light end, so it stands on a white page */
export const DAWN_INK = [[0, "#ffb469"], [0.17, "#ff9a8b"], [0.36, "#9d9cf5"], [0.54, "#3a86ff"], [1, "#2b64ee"]] as const;
