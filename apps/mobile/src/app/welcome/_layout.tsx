import { Stack } from "expo-router";
import { usePalette } from "../../theme";
import { useReduceMotion } from "../../ui/reduce-motion";

/**
 * Plan 386: the onboarding's own stack, inside the root's protected Welcome slot, so every step leaves with it once an
 * account (or the sample mail) is there. `index` is the intro's two pages, or Add your mail itself when the person has
 * been past Welcome before; `add-mail` is Add your mail pushed after the pages. With Reduce Motion, pushes don't move.
 */
export default function WelcomeStack() {
  const p = usePalette();
  const reduced = useReduceMotion();
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: p.bg }, animation: reduced ? "none" : "default" }}>
      {/* Back to the pages: the system's own back, on a bar that shows nothing else */}
      <Stack.Screen name="add-mail" options={{ headerShown: true, headerTransparent: true, headerTitle: "", headerShadowVisible: false, headerTintColor: p.accent, headerBackButtonDisplayMode: "minimal" }} />
    </Stack>
  );
}
