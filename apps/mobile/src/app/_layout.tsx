import { t } from "@terno/i18n";
import { DarkTheme, DefaultTheme, ThemeProvider } from "expo-router";
import { NativeTabs } from "expo-router/native-tabs";
import { StatusBar } from "expo-status-bar";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { ActivityIndicator, StyleSheet, useColorScheme, View } from "react-native";
import { engineState } from "../host/connect";
import { clearOpenedAttachments } from "../lib/attachment-open";
import { ClientProvider } from "../client-context";
import { BootProvider } from "../lib/boot";
import { client, connect } from "../rpc";
import { palettes, usePalette } from "../theme";
import { MenuSheetHost } from "../ui/action-sheet";
import { ComposerHost } from "../ui/composer";
import { EngineFailed } from "../ui/engine-failed";
import { HeldSendPill } from "../ui/held-send";
import { Snack } from "../ui/snack";
import { useTabBarHidden } from "../ui/tab-bar";

/** The phone's tabs (design 01–08): What matters, Mail, People, and iOS's own Search tab apart. */
export default function RootLayout() {
  const dark = useColorScheme() === "dark";
  const p = dark ? palettes.dark : palettes.light;
  // the navigation theme sets the native bars' light or dark look, so it follows the system with the palette
  const theme = useMemo(() => {
    const base = dark ? DarkTheme : DefaultTheme;
    return { ...base, dark, colors: { ...base.colors, primary: p.accent, background: p.bg, card: p.bg, text: p.ink, border: p.hair } };
  }, [dark, p]);
  // the tabs come once the engine is open, so no screen's call times out while it opens (a first launch seeds the demo
  // first, behind the system's spinner); a failed open shows what happened and Try Again in their place
  useEffect(connect, []);
  // files opened last time are copies: they go at launch (plan 377 §3)
  useEffect(clearOpenedAttachments, []);
  const engine = useSyncExternalStore(engineState.subscribe, () => engineState.get().kind);
  const tabBarHidden = useTabBarHidden();
  return (
    // gesture handler's root, for What matters' swipes (plan 375)
    <GestureHandlerRootView style={{ flex: 1 }}>
    <ClientProvider client={client}>
    <ThemeProvider value={theme}>
      <StatusBar style="auto" />
      {engine === "failed" ? <EngineFailed onRetry={connect} /> : engine === "opening" ? <Opening /> : (
      <BootProvider>
      <NativeTabs tintColor={p.tab} hidden={tabBarHidden}>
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
      <ComposerHost />
      <HeldSendPill />
      </BootProvider>
      )}
      <MenuSheetHost />
      <Snack />
    </ThemeProvider>
    </ClientProvider>
    </GestureHandlerRootView>
  );
}

/** While the engine opens: the system's spinner, which turns on the UI thread while a first launch seeds the demo. */
function Opening() {
  const p = usePalette();
  return (
    <View accessibilityLabel={t("mobile.loading")} style={[styles.opening, { backgroundColor: p.bg }]}>
      <ActivityIndicator />
    </View>
  );
}

const styles = StyleSheet.create({ opening: { flex: 1, alignItems: "center", justifyContent: "center" } });
