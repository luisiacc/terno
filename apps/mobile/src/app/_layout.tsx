import { t } from "@terno/i18n";
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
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
import { Overlay } from "../ui/overlay";
import { Snack } from "../ui/snack";

/** a link straight to Settings still has the tabs under it, so Done goes back to them (Astra's step 6 review, 4) */
export const unstable_settings = { initialRouteName: "(tabs)" };

/** The app: the tabs (`(tabs)`), with Settings as a sheet over them, the composer and the held send's pill over both. */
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
  return (
    // gesture handler's root, for What matters' swipes (plan 375)
    <GestureHandlerRootView style={{ flex: 1 }}>
    <ClientProvider client={client}>
    <ThemeProvider value={theme}>
      <StatusBar style="auto" />
      {engine === "failed" ? <EngineFailed onRetry={connect} /> : engine === "opening" ? <Opening /> : (
      <BootProvider>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(tabs)" />
        {/* Settings (plan 377 §6, design 09): a page sheet over everything, with its own stack */}
        <Stack.Screen name="settings" options={{ presentation: "modal" }} />
      </Stack>
      <ComposerHost />
      {/* above a native sheet too (Settings): Undo while it holds (Astra's step 6 review, 3) */}
      <Overlay>
        <HeldSendPill />
      </Overlay>
      </BootProvider>
      )}
      <MenuSheetHost />
      <Overlay>
        <Snack />
      </Overlay>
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
