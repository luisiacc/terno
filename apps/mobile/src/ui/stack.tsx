import { Stack } from "expo-router";
import { Platform } from "react-native";
import { usePalette } from "../theme";

/** Each tab's navigation stack: iOS's large title over glass, collapsing as the list scrolls. */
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
