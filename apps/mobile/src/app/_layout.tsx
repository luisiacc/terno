import { t } from "@terno/i18n";
import { DarkTheme, DefaultTheme, ThemeProvider } from "expo-router";
import { NativeTabs } from "expo-router/native-tabs";
import { StatusBar } from "expo-status-bar";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useMemo, useSyncExternalStore } from "react";
import { useColorScheme } from "react-native";
import { engineState } from "../host/connect";
import { connect } from "../rpc";
import { palettes } from "../theme";
import { EngineFailed } from "../ui/engine-failed";
import { Snack } from "../ui/snack";

/** The phone's tabs (design 01–08): What matters, Mail, People, and iOS's own Search tab apart. */
export default function RootLayout() {
  const dark = useColorScheme() === "dark";
  const p = dark ? palettes.dark : palettes.light;
  // the navigation theme sets the native bars' light or dark look, so it follows the system with the palette
  const theme = useMemo(() => {
    const base = dark ? DarkTheme : DefaultTheme;
    return { ...base, dark, colors: { ...base.colors, primary: p.accent, background: p.bg, card: p.bg, text: p.ink, border: p.hair } };
  }, [dark, p]);
  // the screens wait on their own calls while it opens; only a failed open replaces them
  const failed = useSyncExternalStore(engineState.subscribe, () => engineState.get().kind === "failed");
  return (
    // gesture handler's root, for What matters' swipes (plan 375)
    <GestureHandlerRootView style={{ flex: 1 }}>
    <ThemeProvider value={theme}>
      <StatusBar style="auto" />
      {failed ? <EngineFailed onRetry={connect} /> : (
      <NativeTabs tintColor={p.tab}>
        <NativeTabs.Trigger name="(matters)">
          {/* SF Symbols has no outline sparkles: the selected tab shows by its capsule and tint */}
          <NativeTabs.Trigger.Icon sf="sparkles" md="auto_awesome" />
          <NativeTabs.Trigger.Label>{t("today.title")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="mail">
          <NativeTabs.Trigger.Icon sf={{ default: "tray", selected: "tray.fill" }} md="inbox" />
          <NativeTabs.Trigger.Label>{t("mobile.tab.mail")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="people">
          <NativeTabs.Trigger.Icon sf={{ default: "person.2", selected: "person.2.fill" }} md="group" />
          <NativeTabs.Trigger.Label>{t("people.title")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="search" role="search">
          <NativeTabs.Trigger.Label>{t("common.search")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      </NativeTabs>
      )}
      <Snack />
    </ThemeProvider>
    </GestureHandlerRootView>
  );
}
