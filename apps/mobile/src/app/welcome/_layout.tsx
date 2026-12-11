import { t } from "@terno/i18n";
import { Stack } from "expo-router";
import { Platform } from "react-native";
import { otherMailTitle } from "../../lib/onboarding";
import { usePalette } from "../../theme";
import { useReduceMotion } from "../../ui/reduce-motion";

/**
 * Plan 386: the onboarding's own stack, inside the root's protected Welcome slot, so every step leaves with it once an
 * account (or the sample mail) is there. `index` is the intro's two pages, or Add your mail itself when the person has
 * been past Welcome before; `pro` is Terno Pro after the pages where the App Store offers it (§3); `add-mail` is Add your
 * mail pushed after them (in Terno Pro's place once a purchase is made). With Reduce Motion, pushes don't move.
 */
export default function WelcomeStack() {
  const p = usePalette();
  const reduced = useReduceMotion();
  const bare = { headerShown: true, headerTransparent: true, headerTitle: "", headerShadowVisible: false, headerTintColor: p.accent, headerBackButtonDisplayMode: "minimal" } as const;
  // the IMAP form is Settings' grouped rows: Settings' own bar and ground (settings/_layout.tsx)
  const grouped = { headerTintColor: p.accent, headerTitleStyle: { color: p.ink }, headerShadowVisible: false, headerStyle: { backgroundColor: p.grouped }, contentStyle: { backgroundColor: p.grouped } } as const;
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: p.bg }, animation: reduced ? "none" : "default" }}>
      {/* each step's title names the system's Back for VoiceOver on the step after it (the bar shows no words); the
          file names would be read otherwise ("index") */}
      {/* i18n-ignore: the app's name, the same in every language */}
      <Stack.Screen name="index" options={{ title: "Terno" }} />
      {/* Back to the pages (or Terno Pro): the system's own back, on a bar that shows nothing else */}
      <Stack.Screen name="pro" options={{ ...bare, title: t("mobile.pro.title") }} />
      <Stack.Screen name="add-mail" options={{ ...bare, title: t("mobile.onboarding.addMail.title") }} />
      {/* plan 387: iCloud and other mail, the IMAP form, on a bar with its title */}
      {/* Back names Add your mail on both paths: pushed after the pages, or at index on a later visit (Astra's review 5) */}
      <Stack.Screen name="other-mail" options={{ headerShown: true, title: t(otherMailTitle(Platform.OS)), headerBackTitle: t("mobile.onboarding.addMail.title"), ...grouped }} />
    </Stack>
  );
}
