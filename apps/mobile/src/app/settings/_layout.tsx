import { Stack } from "expo-router";
import { usePalette } from "../../theme";

/** Settings' own stack inside its sheet (plan 377 §6): pages push within the sheet, on the grouped ground. */
export default function SettingsStack() {
  const p = usePalette();
  return (
    <Stack
      screenOptions={{
        headerTintColor: p.accent,
        headerTitleStyle: { color: p.ink },
        headerShadowVisible: false,
        headerStyle: { backgroundColor: p.grouped },
        contentStyle: { backgroundColor: p.grouped },
      }}
    />
  );
}
