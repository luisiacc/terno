import { Stack } from "expo-router";
import type { ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { feltLayout } from "../lib/nav-feedback";
import { GLOW, usePalette } from "../theme";
import { Aurora } from "./aurora";
import { useReduceMotion } from "./reduce-motion";

/**
 * Each tab's navigation stack: iOS's large title over glass, collapsing as the list scrolls; on Android a flat Material top
 * bar on the page's ground, no shadow (plan 384 §4: the hairlines draw the edges). A tab's layout also exports
 * `unstable_settings` so a screen reached by a link still has the tab's root under it, and Back names it. Reduce Motion:
 * a push or pop is instant (plan 399 §6). Going back is felt (plan 437 §7). Under Glow each screen sits on the field
 * (`Aurora`), which a screen with a ground of its own (a conversation) covers.
 */
export function TabStack({ children, animate = true }: { children?: ReactNode; animate?: boolean }) {
  const p = usePalette();
  const reduced = useReduceMotion();
  return (
    <Stack
      screenLayout={GLOW ? glowLayout : feltLayout}
      screenOptions={{
        ...(reduced || !animate ? { animation: "none" as const } : {}),
        headerLargeTitleEnabled: true,
        headerTransparent: Platform.OS === "ios",
        headerLargeTitleShadowVisible: false,
        ...(Platform.OS === "android" ? { headerShadowVisible: false, headerStyle: { backgroundColor: p.bg } } : {}),
        headerTintColor: p.accent,
        headerTitleStyle: { color: p.ink },
        headerLargeTitleStyle: { color: p.ink },
        contentStyle: { backgroundColor: p.bg },
      }}
    >
      {children}
    </Stack>
  );
}

/** a screen on Glow's field: the field behind it, fixed while the screen scrolls over it */
const glowLayout = (props: Parameters<typeof feltLayout>[0]) => (
  <View style={styles.fill}>
    <Aurora />
    {feltLayout(props)}
  </View>
);

const styles = StyleSheet.create({ fill: { flex: 1 } });

/** The root screen kept under anything pushed, even by a deep link (expo-router's initialRouteName). */
export const ROOT_FIRST = { initialRouteName: "index" } as const;
