import type { ReactNode } from "react";
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePalette } from "../theme";

/**
 * A full-screen modal's page (the composer, the whole message). iOS shows it as a page sheet, below the status bar; on
 * Android a Modal is a window of its own, drawn edge to edge under the status and navigation bars (plan 384, Neon 7), so
 * the page pads by their insets there, on the page's ground.
 */
export function ModalPage({ style, children }: { style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const edges = Platform.OS === "android" ? { paddingTop: insets.top, paddingBottom: insets.bottom } : null;
  return <View style={[styles.page, { backgroundColor: p.bg }, style, edges]}>{children}</View>;
}

const styles = StyleSheet.create({ page: { flex: 1 } });
