import { describe, expect, it } from "vitest";
import { closedMaximized, initialWindowSize, MIN_WINDOW, placeOnScreen } from "./window-size";

describe("a new window's size", () => {
  it("takes most of the screen: bigger than the old fixed 1400×880 on a 16-inch MacBook Pro, and it fits a 13-inch Air", () => {
    expect(initialWindowSize({ width: 1728, height: 1079 })).toEqual({ width: 1590, height: 993 });
    // the old 1400×880 overflowed this one
    expect(initialWindowSize({ width: 1440, height: 875 })).toEqual({ width: 1325, height: 805 });
  });

  it("stops growing on a big display, and never goes below the minimum", () => {
    expect(initialWindowSize({ width: 3008, height: 1667 })).toEqual({ width: 1920, height: 1200 });
    expect(initialWindowSize({ width: 800, height: 500 })).toEqual(MIN_WINDOW);
  });
});

describe("plan 366: a window back from the tray", () => {
  const screen = { x: 0, y: 0, width: 1920, height: 1040 };
  const left = { x: -1600, y: 100, width: 1600, height: 860 };
  const place = (x: number, y: number, maximized = false) => ({ bounds: { x, y, width: 1200, height: 800 }, maximized });

  it("comes back where it was, maximized or not", () => {
    expect(placeOnScreen(place(300, 120), [screen])).toEqual(place(300, 120));
    expect(placeOnScreen(place(300, 120, true), [screen])).toEqual(place(300, 120, true));
    expect(placeOnScreen(place(-1400, 200), [screen, left])).toEqual(place(-1400, 200));
  });

  it("takes the default when there's no place, or its top band is no longer on a screen to grab", () => {
    expect(placeOnScreen(null, [screen])).toBeNull();
    // the second display was unplugged
    expect(placeOnScreen(place(-1400, 200), [screen])).toBeNull();
    // only a sliver of the band shows at the right edge, or the band is below the screen
    expect(placeOnScreen(place(1850, 120), [screen])).toBeNull();
    expect(placeOnScreen(place(300, 1020), [screen])).toBeNull();
    // the band above the top of the screen can't be grabbed
    expect(placeOnScreen(place(300, -30), [screen])).toBeNull();
    // the left display unplugged, the window's right 125 px left on screen: only Windows' buttons, nothing to drag
    expect(placeOnScreen(place(-1075, 120), [screen])).toBeNull();
    expect(placeOnScreen(place(-1075 + 140, 120), [screen])).not.toBeNull();
  });

  it("closed from its taskbar thumbnail while minimized, a maximized window still counts as maximized", () => {
    expect(closedMaximized({ minimized: true, maximized: false, seenMaximized: true })).toBe(true);
    expect(closedMaximized({ minimized: true, maximized: false, seenMaximized: false })).toBe(false);
    expect(closedMaximized({ minimized: false, maximized: true, seenMaximized: false })).toBe(true);
    expect(closedMaximized({ minimized: false, maximized: false, seenMaximized: true })).toBe(false);
  });

  it("never comes back below the minimum size", () => {
    expect(placeOnScreen({ bounds: { x: 10, y: 10, width: 400, height: 300 }, maximized: false }, [screen])?.bounds).toEqual({ x: 10, y: 10, ...MIN_WINDOW });
  });
});
