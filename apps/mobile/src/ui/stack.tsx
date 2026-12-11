import { Stack } from "expo-router";
import { Platform } from "react-native";
import { usePalette } from "../theme";

/**
 * Each tab's navigation stack: iOS's large title over glass, collapsing as the list scrolls. A tab's layout also exports
 * `unstable_settings` so a screen reached by a link still has the tab's root under it, and Back names it.
 */
export function TabStack() {
  const p = usePalette();
  return (
    <Stack
      screenOptions={{
        headerLargeTitleEnabled: true,
        headerTransparent: Platform.OS === "ios",
        headerLargeTitleShadowVisible: false,
        headerTintColor: p.accent,
        headerTitleStyle: { color: p.ink },
        headerLargeTitleStyle: { color: p.ink },
        contentStyle: { backgroundColor: p.bg },
      }}
    />
  );
}

/** The root screen kept under anything pushed, even by a deep link (expo-router's initialRouteName). */
export const ROOT_FIRST = { initialRouteName: "index" } as const;
