import { t } from "@terno/i18n";
import { Stack } from "expo-router";
import { Platform, Pressable } from "react-native";
import { otherMailTitle } from "../lib/onboarding";
import { usePalette } from "../theme";
import { Icon } from "./icon";
import { ripple } from "./kit";
import { useReduceMotion } from "./reduce-motion";

/**
 * Plan 386: the onboarding's own stack, Welcome's inside the root's protected slot and Settings' Show Setup Again preview
 * (plan 400) alike. `index` is the intro's two pages (or, on Welcome, Add your mail itself when the person has been past
 * it before); `pro` is Terno Pro after the pages where the App Store offers it (§3); `add-mail` is Add your mail pushed
 * after them; `other-mail` the IMAP form. With Reduce Motion, pushes don't move. The preview's steps after the pages have
 * Close at the bar's end (the pages draw their own, beside Skip).
 */
export function OnboardingStack({ close }: { close?: () => void }) {
  const p = usePalette();
  const reduced = useReduceMotion();
  const end = close ? { headerRight: () => <CloseButton onPress={close} /> } : {};
  const bare = { headerShown: true, headerTransparent: true, headerTitle: "", headerShadowVisible: false, headerTintColor: p.accent, headerBackButtonDisplayMode: "minimal", ...end } as const;
  // the IMAP form is Settings' grouped rows: Settings' own bar and ground (settings/_layout.tsx)
  const grouped = { headerTintColor: p.accent, headerTitleStyle: { color: p.ink }, headerShadowVisible: false, headerStyle: { backgroundColor: p.grouped }, contentStyle: { backgroundColor: p.grouped }, ...end } as const;
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: p.bg }, animation: reduced ? "none" : "default" }}>
      {/* each step's title names the system's Back for VoiceOver on the step after it (the bar shows no words); the
          file names would be read otherwise ("index") */}
      {/* i18n-ignore: the app's name, the same in every language */}
      <Stack.Screen name="index" options={{ title: "Terno" }} />
      {/* Back to the pages (or Terno Pro): the system's own back, on a bar that shows nothing else */}
      <Stack.Screen name="pro" options={{ ...bare, title: t("mobile.pro.title") }} />
      {/* plan 540: notifications, before Add your mail */}
      <Stack.Screen name="notify" options={{ ...bare, title: t("mobile.notify.title") }} />
      <Stack.Screen name="add-mail" options={{ ...bare, title: t("mobile.onboarding.addMail.title") }} />
      {/* plan 387: iCloud and other mail, the IMAP form, on a bar with its title */}
      {/* Back names Add your mail on both paths: pushed after the pages, or at index on a later visit (Astra's review 5) */}
      <Stack.Screen name="other-mail" options={{ headerShown: true, title: t(otherMailTitle(Platform.OS)), headerBackTitle: t("mobile.onboarding.addMail.title"), ...grouped }} />
    </Stack>
  );
}

/** the preview's way out, from any step: the system's own close glyph */
export function CloseButton({ onPress, color }: { onPress: () => void; /** none: the accent, as the bar's Back */ color?: string }) {
  const p = usePalette();
  return (
    <Pressable {...ripple(p, "icon")} accessibilityRole="button" accessibilityLabel={t("common.close")} hitSlop={8} onPress={onPress}>
      <Icon name="close" size={20} color={color ?? p.accent} />
    </Pressable>
  );
}
