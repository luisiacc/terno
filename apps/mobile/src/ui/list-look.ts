import { Platform } from "react-native";
import { useBoot } from "../lib/boot";
import { GLOW, type Palette } from "../theme";

/**
 * Plan 454: the Mail tab's lists of conversations as cards or as rows, the phone's own setting (Settings → Appearance), off
 * until the bootstrap says otherwise. Read here once; the rows themselves stay props-only (`card`).
 */
export function useListCards(): boolean {
  const chosen = useBoot()?.settings.phoneListCards ?? false;
  // Glow's conversations are its glass cards
  return GLOW || chosen;
}

/** the page under a list: the canvas under cards, so a card stands off it; the page itself under rows */
export const listGround = (p: Palette, cards: boolean): string => (cards ? p.canvas : p.bg);

/**
 * A list screen's own options on its ground: Android's flat bar and the screen's content take it (iOS's bar is glass over
 * the list, which paints its own). The same object while the color is, as the bar re-renders on a new one (plan 425).
 */
export function groundOptions(ground: string) {
  let options = grounded.get(ground);
  if (!options) grounded.set(ground, (options = { contentStyle: { backgroundColor: ground }, ...(Platform.OS === "android" ? { headerStyle: { backgroundColor: ground } } : {}) }));
  return options;
}
/** by color: two palettes, two grounds each */
const grounded = new Map<string, { contentStyle: { backgroundColor: string }; headerStyle?: { backgroundColor: string } }>();
