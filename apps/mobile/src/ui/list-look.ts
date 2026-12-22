import { Platform } from "react-native";
import { useBoot } from "../lib/boot";
import type { Palette } from "../theme";

/**
 * Plan 454: the Mail tab's lists of conversations as cards or as rows, the phone's own setting (Settings → Appearance), off
 * until the bootstrap says otherwise. Read here once; the rows themselves stay props-only (`card`).
 */
export function useListCards(): boolean {
  return useBoot()?.settings.phoneListCards ?? false;
}

/** the page under a list: the canvas under cards, so a card stands off it; the page itself under rows */
export const listGround = (p: Palette, cards: boolean): string => (cards ? p.canvas : p.bg);

/** the list's ground as a bar takes it: opaque, on the field too (plan 530) */
export const barGround = (p: Palette, cards: boolean): string => (p.field ? p.ground : listGround(p, cards));

/**
 * A list screen's own options on its ground: Android's flat bar and the screen's content take it (iOS's bar is glass over
 * the list, which paints its own). The same object while the color is, as the bar re-renders on a new one (plan 425).
 */
export function groundOptions(ground: string) {
  let options = grounded.get(ground);
  if (!options) grounded.set(ground, (options = { contentStyle: { backgroundColor: ground }, ...(Platform.OS === "android" ? { headerStyle: { backgroundColor: ground } } : {}) }));
  return options;
}
/** by color: two palettes, three grounds each */
const grounded = new Map<string, { contentStyle: { backgroundColor: string }; headerStyle?: { backgroundColor: string } }>();
