import type { ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { FullWindowOverlay } from "react-native-screens";

/**
 * What must stay in sight whatever is presented (Astra's step 6 review, 3): the snack and the held send's pill. On iOS a
 * native sheet (Settings) is a controller of its own over the app's views, so they go in a window above it; on Android
 * the root's views already draw over a modal screen. Touches pass through except on what's drawn.
 */
export function Overlay({ children }: { children: ReactNode }) {
  const layer = (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {children}
    </View>
  );
  return Platform.OS === "ios" ? <FullWindowOverlay>{layer}</FullWindowOverlay> : layer;
}
