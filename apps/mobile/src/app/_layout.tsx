import { t } from "@terno/i18n";
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, useRouter, type Href } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, StyleSheet, useColorScheme, View } from "react-native";
import type { Which } from "../host/mailbox";
import { clearOpenedAttachments } from "../lib/attachment-open";
import { ClientProvider } from "../client-context";
import { BootProvider, useBoot } from "../lib/boot";
import { SenderIconsProvider } from "../lib/sender-icons";
import { MailboxProvider, type MailboxControl } from "../lib/mailbox-context";
import { useNoticeOpen } from "../lib/notice-open";
import { landsOnMail, welcomeShown } from "../lib/sign-in";
import { onboardingRecord } from "../host/onboarding-record";
import { noticeOpen } from "../host/phone-notices";
import { notifyRecord } from "../host/notify-record";
import { stepAsks } from "../lib/notify-ask";
import { useNotifyPermission } from "../lib/notify-permission";
import { mailbox } from "../rpc";
import { palettes, usePalette } from "../theme";
import { MenuSheetHost } from "../ui/action-sheet";
import { StoreWatch } from "../ui/store-watch";
import { SpaceProvider } from "../lib/space";
import { ComposerHost } from "../ui/composer";
import { DevicesWatch } from "../ui/devices-watch";
import { EngineFailed } from "../ui/engine-failed";
import { HeldSendPill } from "../ui/held-send";
import { Overlay } from "../ui/overlay";
import { useReduceMotion } from "../ui/reduce-motion";
import { Snack } from "../ui/snack";

/** a link straight to Settings still has the tabs under it, so Done goes back to them (Astra's step 6 review, 4) */
export const unstable_settings = { initialRouteName: "(tabs)" };

/**
 * The app: the open mailbox's tabs (`(tabs)`), with Settings as a sheet over them, the composer and the held send's pill
 * over both; Welcome in their place while your mailbox has no account (plan 379 §2; its onboarding steps, plan 386).
 */
export default function RootLayout() {
  const dark = useColorScheme() === "dark";
  const p = dark ? palettes.dark : palettes.light;
  // the navigation theme sets the native bars' light or dark look, so it follows the system with the palette
  const theme = useMemo(() => {
    const base = dark ? DarkTheme : DefaultTheme;
    return { ...base, dark, colors: { ...base.colors, primary: p.accent, background: p.bg, card: p.bg, text: p.ink, border: p.hair } };
  }, [dark, p]);
  // the last mailbox opened (plan 379 §1); its screens come once its engine is open, so no call's deadline runs while it
  // opens (the sample mail seeds first, behind the system's spinner); a failed open shows what happened and Try Again
  useEffect(() => mailbox.boot(), []);
  // files opened last time are copies: they go at launch (plan 397 §3)
  useEffect(clearOpenedAttachments, []);
  const box = useSyncExternalStore(mailbox.subscribe, mailbox.get);
  // set by a sign-in on Welcome, for the client it signed in on: the tabs open on Mail once the account is there, whichever
  // comes first, the accounts' event or the sign-in's answer (Astra's plan 379 review)
  const [landing, setLanding] = useState<object | null>(null);
  // a landing settles once Mail is open: the choices stay busy until Welcome has gone (Astra's plan 386 code review, 2)
  const landed = useRef<(() => void)[]>([]);
  const onLanded = useCallback(() => {
    setLanding(null);
    for (const done of landed.current.splice(0)) done();
  }, []);
  const control = useMemo<MailboxControl>(
    () => ({
      which: box.which,
      switchTo: mailbox.switchTo,
      landOnMail: () =>
        new Promise<void>((done) => {
          landed.current.push(done);
          setLanding(box.client);
        }),
    }),
    [box.which, box.client],
  );
  return (
    // gesture handler's root, for What matters' swipes (plan 375)
    <GestureHandlerRootView style={{ flex: 1 }}>
    <ClientProvider client={box.client}>
    <MailboxProvider value={control}>
    <ThemeProvider value={theme}>
      <StatusBar style="auto" />
      {box.engine === "failed" ? <EngineFailed onRetry={mailbox.retry} /> : box.engine === "opening" ? <Opening /> : (
      <BootProvider>
        {/* plan 445: the open mailbox's website icons, for every avatar under it */}
        <SenderIconsProvider>
          <SpaceProvider key={box.which} which={box.which}>
            <Screens which={box.which} landing={landing === box.client} onLanded={onLanded} />
          </SpaceProvider>
        </SenderIconsProvider>
        {/* plan 380 §3: what the account's devices ask, said on every screen (yours only: the sample mail has no account) */}
        {box.which === "mail" && <DevicesWatch />}
        {/* plan 372: the App Store's transactions, sent to Terno's server and finished on its word (yours only) */}
        {box.which === "mail" && <StoreWatch />}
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
    </MailboxProvider>
    </ClientProvider>
    </GestureHandlerRootView>
  );
}

/**
 * The stack, once the mailbox's accounts are known: Welcome or the tabs, by a guard rather than a redirect, so the router
 * itself leaves a screen that's no longer there (Neon on plan 379, 4).
 */
function Screens({ which, landing, onLanded }: { which: Which; landing: boolean; onLanded: () => void }) {
  const boot = useBoot();
  const router = useRouter();
  const accounts = boot?.accounts ?? null;
  const welcome = welcomeShown(which, accounts);
  const reduced = useReduceMotion();
  // plan 386: this install has shown mail, so a Welcome after it (the sample mail left, the last account removed) opens on
  // Add your mail, on this launch and any later one (Astra's code review, 3)
  useEffect(() => {
    if (boot && !welcome) onboardingRecord.note({ mailShown: true });
  }, [boot, welcome]);
  const { permission } = useNotifyPermission();
  useEffect(() => {
    if (!landsOnMail(landing, welcome, accounts)) return;
    onLanded();
    router.navigate("/mail");
    // plan 540 stage 1: the first account's mail is on its way; its notifications are asked about over it
    if (stepAsks({ record: notifyRecord.read(), permission })) router.push("/notify" as Href);
  }, [welcome, accounts, landing, onLanded, router, permission]);
  // plan 381 §4: a notification's tap, once yours is on the screen
  useNoticeOpen(noticeOpen, which, accounts, welcome, boot?.settings.hideAi === true, boot?.settings.calendarEnabled === true);
  if (!boot) return <Opening />;
  return (
    <>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Protected guard={!welcome}>
          <Stack.Screen name="(tabs)" />
          {/* Settings (plan 397 §6, design 09): a page sheet over everything, with its own stack */}
          <Stack.Screen name="settings" options={{ presentation: "modal", ...(reduced ? { animation: "none" } : {}) }} />
          <Stack.Screen name="notify" options={{ presentation: "fullScreenModal", gestureEnabled: false, ...(reduced ? { animation: "none" } : {}) }} />
          {/* plan 400: Settings' Show Setup Again, the onboarding's steps over everything, as Welcome shows them */}
          <Stack.Screen name="setup" options={{ presentation: "fullScreenModal", ...(reduced ? { animation: "none" } : {}) }} />
        </Stack.Protected>
        {/* plan 386: the onboarding's steps, a stack of their own inside this slot */}
        <Stack.Protected guard={welcome}>
          <Stack.Screen name="welcome" options={{ animation: reduced ? "none" : "fade" }} />
        </Stack.Protected>
      </Stack>
      {!welcome && <ComposerHost />}
    </>
  );
}

/** While the engine opens: the system's spinner, which turns on the UI thread while the sample mail seeds. */
function Opening() {
  const p = usePalette();
  return (
    <View accessibilityLabel={t("mobile.loading")} style={[styles.opening, { backgroundColor: p.bg }]}>
      <ActivityIndicator />
    </View>
  );
}

const styles = StyleSheet.create({ opening: { flex: 1, alignItems: "center", justifyContent: "center" } });
