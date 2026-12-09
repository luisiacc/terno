/** The window's smallest size: the reader keeps its minimum beside a sidebar and a list. */
export const MIN_WINDOW = { width: 980, height: 600 } as const;
/** Past this a mail client only gets emptier: the reader has a measure, the list a width. */
const MAX_WINDOW = { width: 1920, height: 1200 } as const;
/** How much of the screen a new window takes: most of it, with the desktop still showing around it. */
const SHARE = 0.92;

/** A new window's size on a screen whose usable area is `workArea`: large, never past the screen, never below the minimum. */
export function initialWindowSize(workArea: { width: number; height: number }): { width: number; height: number } {
  const fit = (area: number, min: number, max: number) => Math.max(min, Math.min(max, Math.round(area * SHARE)));
  return { width: fit(workArea.width, MIN_WINDOW.width, MAX_WINDOW.width), height: fit(workArea.height, MIN_WINDOW.height, MAX_WINDOW.height) };
}

export interface Rect { x: number; y: number; width: number; height: number }
/** Where a window was: its restored bounds (also while maximized) and whether it was maximized. */
export interface WindowPlace { bounds: Rect; maximized: boolean }

/** How much of the window's top band must be on a screen for it to come back there: enough to grab and drag. */
const GRAB = { width: 120, height: 40 } as const;
/** Windows' minimise, maximise and close at the band's right end: on screen, but nothing to drag by (Codex review). */
const CAPTION_BUTTONS = 138;

/**
 * Whether a window was maximized as it closed. Windows reads a minimized window as not maximized, so one closed from
 * its taskbar thumbnail answers with what was seen before it was minimized (Codex review).
 */
export function closedMaximized(w: { minimized: boolean; maximized: boolean; seenMaximized: boolean }): boolean {
  return w.minimized ? w.seenMaximized : w.maximized;
}

/**
 * Plan 366: where a window closed to the tray comes back (Windows closes far more often than macOS): its last place,
 * while its top band is still on a screen to grab; a screen unplugged or rearranged since gives null (a new window's default).
 */
export function placeOnScreen(place: WindowPlace | null, workAreas: readonly Rect[]): WindowPlace | null {
  if (!place) return null;
  const b = { ...place.bounds, width: Math.max(MIN_WINDOW.width, place.bounds.width), height: Math.max(MIN_WINDOW.height, place.bounds.height) };
  const grabbable = workAreas.some((a) => {
    const wide = Math.min(b.x + b.width - CAPTION_BUTTONS, a.x + a.width) - Math.max(b.x, a.x);
    const high = Math.min(b.y + GRAB.height, a.y + a.height) - Math.max(b.y, a.y);
    return wide >= GRAB.width && high >= GRAB.height;
  });
  return grabbable ? { bounds: b, maximized: place.maximized } : null;
}
