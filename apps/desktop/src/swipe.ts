/**
 * Plan 473: a three-finger swipe (macOS, when System Settings → Trackpad → More Gestures → Swipe between pages allows
 * three fingers) goes back and forward, as the menu's Back and Forward do. Electron's documented `swipe` event only;
 * two-finger page swipes would mean guessing from raw wheel deltas, which fights mail that scrolls sideways.
 */
import type { MenuCommand } from "./print-commands";

/** left is Back, right Forward (as in Finder and VS Code); up and down are nothing. */
export function swipeCommand(direction: string): MenuCommand | null {
  return direction === "left" ? "nav.back" : direction === "right" ? "nav.forward" : null;
}
