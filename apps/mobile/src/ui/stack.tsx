import { Stack } from "expo-router";
import type { ReactNode } from "react";
import { Platform } from "react-native";
import { usePalette } from "../theme";

/**
 * Each tab's navigation stack: iOS's large title over glass, collapsing as the list scrolls; on Android a flat Material top
 * bar on the page's ground, no shadow (plan 384 §4: the hairlines draw the edges). A tab's layout also exports
 * `unstable_settings` so a screen reached by a link still has the tab's root under it, and Back names it.
 */
export function TabStack({ children }: { children?: ReactNode }) {
  const p = usePalette();
  return (
    <Stack
      screenOptions={{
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

/** The root screen kept under anything pushed, even by a deep link (expo-router's initialRouteName). */
export const ROOT_FIRST = { initialRouteName: "index" } as const;
