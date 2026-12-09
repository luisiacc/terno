/**
 * Plan 366: on Windows the system draws minimise, maximise and close over Terno's top band (the Window Controls
 * Overlay) instead of a title bar of its own. The rightmost pane keeps room for them on its title band and dialogs
 * centre below them (globals.css: `data-window-controls`, `data-wco`). Nothing is marked anywhere else: macOS keeps its
 * traffic lights in the sidebar's band, Linux its system title bar, the web none.
 */
export const windowsChrome = (): boolean => typeof window !== "undefined" && window.ternoDesktop?.platform === "win32";

/** The document's mark, set once at boot. */
export function markWindowControls(root: HTMLElement = document.documentElement): void {
  if (windowsChrome()) root.dataset.wco = "";
}
