import { Stack } from "expo-router";
import { feltLayout } from "../../lib/nav-feedback";
import { usePalette } from "../../theme";
import { useReduceMotion } from "../../ui/reduce-motion";
import { ROOT_FIRST } from "../../ui/stack";

/** a link to a page of Settings has Settings under it */
export const unstable_settings = ROOT_FIRST;

/** Settings' own stack inside its sheet (plan 397 §6): pages push within the sheet, on the grouped ground; instant under Reduce Motion; going back felt (plan 437 §7). */
export default function SettingsStack() {
  const p = usePalette();
  const reduced = useReduceMotion();
  return (
    <Stack
      screenLayout={feltLayout}
      screenOptions={{
        ...(reduced ? { animation: "none" as const } : {}),
        headerTintColor: p.accent,
        headerTitleStyle: { color: p.ink },
        headerShadowVisible: false,
        headerStyle: { backgroundColor: p.grouped },
        contentStyle: { backgroundColor: p.grouped },
      }}
    />
  );
}
