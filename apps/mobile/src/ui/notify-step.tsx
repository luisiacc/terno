import { t } from "@terno/i18n";
import { useLocalSearchParams, useNavigation, useRouter, type Href } from "expo-router";
import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { notifyRecord } from "../host/notify-record";
import { useNotifyTurnOn } from "../lib/notify-turn-on";
import { metrics, usePalette } from "../theme";
import { BUZZ_AT, GROWS, LockScreen, pictureSize } from "./lock-screen";
import { MarkedTitle } from "./marked-title";
import { useOnboardingFlow } from "./onboarding-flow";
import { GAP, overlayStack } from "./overlay-stack";
import { PrimaryButton } from "./primary-button";
import { OfferTextButton } from "./pro-offer";
import { type } from "./type";

/**
 * Plan 540 stage 1, in setup: the pop-up's question as the step before Add your mail, so a person who answers here isn't
 * asked again over What matters. Either answer goes on, in this step's place: Back never asks twice. A purchase made in
 * setup (`?pro=1`) turns on faster checks with it, as the pop-up does for Pro (there's no account yet to ask Terno about).
 */
export function NotifyStep() {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const picture = pictureSize("page", useWindowDimensions());
  const router = useRouter();
  const navigation = useNavigation();
  const flow = useOnboardingFlow();
  const { pro } = useLocalSearchParams<{ pro?: string }>();
  const { faster, turnOn } = useNotifyTurnOn();
  const [busy, setBusy] = useState(false);
  // what the overlays keep clear of, over their own foot: the purchase's snack stands above Not Now, never on it
  const [bar, setBar] = useState(0);
  useEffect(() => {
    overlayStack.measure("foot", Math.max(0, bar - insets.bottom - GAP));
    return () => overlayStack.measure("foot", 0);
  }, [bar, insets.bottom]);
  const onward = () => {
    // Back, or the preview's Close, meanwhile: the screen in front now isn't this one's to replace
    if (navigation.isFocused()) router.replace(flow.way.route("add-mail") as Href);
  };
  const yes = async () => {
    setBusy(true);
    await turnOn("notify", faster || pro === "1").finally(onward);
  };
  const notNow = () => {
    if (!flow.way.preview) notifyRecord.note({ answered: true });
    onward();
  };
  return (
    <View style={[styles.screen, { backgroundColor: p.bg }]}>
      <ScrollView style={styles.screen} contentContainerStyle={[styles.page, { paddingTop: insets.top + 52 }]}>
        {picture && <LockScreen size={picture} here={() => navigation.isFocused()} />}
        <View style={styles.words}>
          <MarkedTitle text={t("mobile.notify.title")} mark={t("mobile.notify.title.mark")} after={picture ? BUZZ_AT : 0} grows={GROWS.title} />
          <Text maxFontSizeMultiplier={GROWS.body} lineBreakStrategyIOS="push-out" style={[type.body, styles.center, styles.lede, { color: p.ink2 }]}>{t("mobile.notify.lede")}</Text>
        </View>
      </ScrollView>
      <View onLayout={(e) => setBar(e.nativeEvent.layout.height)} style={[styles.bar, { paddingBottom: insets.bottom + 4 }]}>
        <PrimaryButton grows={GROWS.button} label={t("mobile.notify.turnOn")} busy={busy} onPress={() => void yes()} />
        <OfferTextButton grows={GROWS.button} label={t("install.offer.notNow")} disabled={busy} onPress={notNow} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  page: { flexGrow: 1, paddingHorizontal: metrics.gutter, paddingBottom: 12 },
  words: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10, paddingTop: 24 },
  center: { textAlign: "center" },
  lede: { paddingHorizontal: 12 },
  bar: { paddingHorizontal: metrics.gutter, paddingTop: 12, gap: 4 },
});
