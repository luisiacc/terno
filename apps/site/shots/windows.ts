/**
 * The windows the site's pictures are taken in (plan 97), in CSS pixels: what the capture scripts set and what
 * render.test.ts holds each section picture inside. Plain data, so the test can read it without the scripts.
 */

/** A laptop-sized window, so the app reads large on the site; captured at 2×. */
export const VIEWPORT = { width: 1280, height: 800 };
/** The shortcuts sheet is as tall as the window lets it be: a taller one shows more of the keyboard. */
export const SHORTCUTS_WINDOW = { width: VIEWPORT.width, height: 900 };
/** The filed newsletter with the offer under it: short enough that the snackbar sits just under the reply bar. */
export const FILED_WINDOW = { width: VIEWPORT.width, height: 510 };
/** Settings → Agents' rows (plan 341): the desktop app's narrowest window (apps/desktop's window-size.ts), never a layout it can't reach */
export const AGENTS_WINDOW = { width: 980, height: 800 };
/**
 * The hero's Inbox (plan 341, the owner's follow-up): a bigger window, so the app reads smaller and roomier in the picture
 * the page shows at the same size, still legible at 1440 wide; its 2× file is sharp on Retina and at the browser's zoom.
 */
export const HERO_WINDOW = { width: 1520, height: 950 };
