import type { PressableAndroidRippleConfig } from "react-native";

/**
 * Plan 384 §4: Android's touch feedback, a ripple in the state layer's colour (the palette's hairline: the ink at about
 * 12 %, Material's pressed state). `bounded` for rows, cells, pills and sheets' entries (drawn over the content, so an
 * opaque child doesn't hide it); `icon` for a bar's icon button, unbounded within its 48 dp target; `under`
 * for a see-through row (plan 530), behind its words, which a darker state over them would dim. iOS keeps its own
 * pressed fills and gets nothing here.
 */
export type RippleShape = "bounded" | "icon" | "under";

export function rippleFor(os: string, color: string, shape: RippleShape = "bounded"): { android_ripple?: PressableAndroidRippleConfig } {
  if (os !== "android") return {};
  return { android_ripple: shape === "icon" ? { color, borderless: true, radius: 24 } : shape === "under" ? { color, foreground: false } : { color, foreground: true } };
}
