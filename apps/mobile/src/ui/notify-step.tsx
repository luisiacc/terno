import { t } from "@terno/i18n";
import { useNavigation, useRouter, type Href } from "expo-router";
import { useState } from "react";
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { notifyRecord } from "../host/notify-record";
import { onboardingRecord } from "../host/onboarding-record";
import { useNotifyTurnOn } from "../lib/notify-turn-on";
import { metrics, usePalette } from "../theme";
import { LockScreen, PICTURE_UNDER } from "./lock-screen";
import { useOnboardingFlow } from "./onboarding-flow";
import { PrimaryButton } from "./primary-button";
import { OfferTextButton } from "./pro-offer";
import { type } from "./type";

/**
 * Plan 540 stage 1, in setup: the pop-up's question as the step before Add your mail, so a person who answers here isn't
 * asked again over What matters. Either answer goes on, in this step's place: Back never asks twice. A purchase made in
 * setup turns on faster checks with it, as the pop-up does for Pro (there's no account yet to ask Terno about).
 */
export function NotifyStep() {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const router = useRouter();
  const navigation = useNavigation();
  const flow = useOnboardingFlow();
  const { faster, turnOn } = useNotifyTurnOn();
  const [busy, setBusy] = useState(false);
  const onward = () => {
    // Back, or the preview's Close, meanwhile: the screen in front now isn't this one's to replace
    if (navigation.isFocused()) router.replace(flow.way.route("add-mail") as Href);
  };
  const yes = async () => {
    setBusy(true);
    await turnOn("notify", faster || (!flow.way.preview && onboardingRecord.read().proHandedOff)).finally(onward);
  };
  const notNow = () => {
    if (!flow.way.preview) notifyRecord.note({ answered: true });
    onward();
  };
  return (
    <View style={[styles.screen, { backgroundColor: p.bg }]}>
      <ScrollView style={styles.screen} contentContainerStyle={[styles.page, { paddingTop: insets.top + 52 }]}>
        {fontScale < PICTURE_UNDER && <LockScreen size="page" />}
        <View style={styles.words}>
          <Text accessibilityRole="header" maxFontSizeMultiplier={1.8} lineBreakStrategyIOS="push-out" style={[type.title, styles.center, { color: p.ink }]}>{t("mobile.notify.title")}</Text>
          <Text lineBreakStrategyIOS="push-out" style={[type.body, styles.center, { color: p.ink2 }]}>{t("mobile.notify.lede")}</Text>
        </View>
      </ScrollView>
      <View style={[styles.bar, { paddingBottom: insets.bottom + 4 }]}>
        <PrimaryButton label={t("mobile.notify.turnOn")} busy={busy} onPress={() => void yes()} />
        <OfferTextButton label={t("install.offer.notNow")} disabled={busy} onPress={notNow} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  page: { flexGrow: 1, paddingHorizontal: metrics.gutter, paddingBottom: 12 },
  words: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10, paddingHorizontal: 12, paddingTop: 24 },
  center: { textAlign: "center" },
  bar: { paddingHorizontal: metrics.gutter, paddingTop: 12, gap: 4 },
});
