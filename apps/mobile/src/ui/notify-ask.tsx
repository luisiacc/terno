import { aiHidden } from "@terno/client/ai-offer";
import { onboardingSample } from "@terno/client/onboarding-sample";
import { t } from "@terno/i18n";
import { useRouter, type Href } from "expo-router";
import { useState, useSyncExternalStore } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { notifyRecord } from "../host/notify-record";
import { useBoot, useChangeSettings } from "../lib/boot";
import { useMailbox } from "../lib/mailbox-context";
import { cardAsks, fasterOffered } from "../lib/notify-ask";
import { useNotifyPermission } from "../lib/notify-permission";
import { useDevicesState } from "../lib/pro";
import { metrics, usePalette } from "../theme";
import { BrandMark } from "./brand-mark";
import { Pill } from "./kit";
import { PrimaryButton } from "./primary-button";
import { OfferTextButton } from "./pro-offer";
import { snack } from "./snack-store";
import { type } from "./type";

/** What the step and the card share: whether faster checks come with it, and what their buttons do (plan 540 stage 1) */
function useNotifyAsk() {
  const boot = useBoot();
  const save = useChangeSettings();
  const { state } = useDevicesState();
  const { permission, request } = useNotifyPermission();
  const faster = !!boot && fasterOffered({ push: state?.pushEligible === true, on: boot.settings.phoneMailPush, accounts: boot.accounts });
  const change = async (patch: Parameters<typeof save>[0]) => {
    if (!(await save(patch))) snack.error(t("mobile.settings.saveFailed"));
  };
  return {
    boot,
    permission,
    faster,
    /** iOS's prompt; allowed, notifications are on, and the faster checks this page said it turns on */
    async turnOn() {
      const answer = await request();
      // no answer (the module failed): asked again another time
      if (answer === null || answer === "notDetermined") return;
      const allowed = answer === "granted" || answer === "provisional";
      notifyRecord.note({ answered: true, ...(allowed && faster && { fasterAnswered: true }) });
      if (allowed) await change({ notifications: true, ...(faster && { phoneMailPush: true }) });
    },
    async turnOnFaster() {
      notifyRecord.note({ fasterAnswered: true });
      await change({ phoneMailPush: true });
    },
  };
}

/**
 * The whole-page step, over the first account's mail as it downloads: one notification drawn as iOS shows it, what it's
 * for, Turn On and Not Now. With Pro it says what faster checks share, since its button turns them on too.
 */
export function NotifyStep() {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { faster, turnOn } = useNotifyAsk();
  const [busy, setBusy] = useState(false);
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/mail" as Href));
  const press = async () => {
    if (busy) return;
    setBusy(true);
    await turnOn().finally(leave);
  };
  return (
    <View style={[styles.step, { backgroundColor: p.bg, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 16 }]}>
      <ScrollView style={styles.fill} contentContainerStyle={styles.words}>
        <NoticePicture />
        <Text accessibilityRole="header" style={[type.title, styles.center, styles.title, { color: p.ink }]}>{t("mobile.notify.title")}</Text>
        <Text lineBreakStrategyIOS="push-out" style={[type.body, styles.center, { color: p.ink2 }]}>{t("mobile.notify.lede")}</Text>
      </ScrollView>
      <View style={styles.dock}>
        {faster && <Text style={[type.footnote, styles.center, { color: p.ink2 }]}>{t("mobile.notify.shares")}</Text>}
        <PrimaryButton label={t("mobile.notify.turnOn")} onPress={() => void press()} busy={busy} />
        <OfferTextButton
          label={t("install.offer.notNow")}
          disabled={busy}
          onPress={() => {
            notifyRecord.note({ answered: true });
            leave();
          }}
        />
      </View>
    </View>
  );
}

/** a notification as iOS draws it: the app's icon, who, what about, and when; hidden from screen readers */
function NoticePicture() {
  const p = usePalette();
  const [mail] = useState(() => onboardingSample().inbox[0]!);
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.notice, { backgroundColor: p.fill }]}>
      <BrandMark size={38} />
      <View style={styles.fill}>
        <View style={styles.line}>
          <Text numberOfLines={1} style={[type.subhead, styles.from, { color: p.ink }]}>{mail.fromName}</Text>
          <Text style={[type.footnote, { color: p.ink2 }]}>{t("mobile.notify.now")}</Text>
        </View>
        <Text numberOfLines={2} style={[type.subhead, { color: p.ink }]}>{mail.subject}</Text>
      </View>
    </View>
  );
}

/**
 * The card, until it's answered, at the top of What matters (of the Inbox while AI is hidden, when that's the only tab):
 * notifications to someone past the step, or faster checks once Pro is here. Yours only.
 */
export function NotifyCard({ on }: { on: "matters" | "mail" }) {
  const p = usePalette();
  const { which } = useMailbox();
  const { boot, permission, faster, turnOn, turnOnFaster } = useNotifyAsk();
  const record = useSyncExternalStore(notifyRecord.subscribe, notifyRecord.read);
  if (which !== "mail" || !boot || aiHidden(boot) !== (on === "mail")) return null;
  const asks = cardAsks({ record, permission, notifications: boot.settings.notifications, faster });
  if (!asks) return null;
  const notify = asks === "notify";
  return (
    <View style={[styles.card, { backgroundColor: p.fill }]}>
      <Text accessibilityRole="header" style={[type.headline, { color: p.ink }]}>{t(notify ? "mobile.notify.title" : "mobile.notify.faster.title")}</Text>
      <Text style={[type.subhead, { color: p.ink2 }]}>{t(notify ? "mobile.notify.lede" : "mobile.notify.faster.lede")}</Text>
      {faster && <Text style={[type.footnote, { color: p.ink2 }]}>{t("mobile.notify.shares")}</Text>}
      <View style={styles.acts}>
        <Pill strong label={t(notify ? "mobile.notify.turnOn" : "mobile.notify.faster.turnOn")} onPress={() => void (notify ? turnOn() : turnOnFaster())} />
        <Pill label={t("install.offer.notNow")} onPress={() => notifyRecord.note(notify ? { answered: true } : { fasterAnswered: true })} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  step: { flex: 1, paddingHorizontal: metrics.gutter },
  fill: { flex: 1 },
  words: { flexGrow: 1, justifyContent: "center", gap: 10, paddingHorizontal: 12, paddingBottom: 24 },
  center: { textAlign: "center" },
  title: { marginTop: 32 },
  dock: { gap: 12 },
  notice: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 24, padding: 14 },
  line: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  from: { flex: 1, fontWeight: "600" },
  card: { marginHorizontal: metrics.gutter, marginTop: 4, marginBottom: 16, borderRadius: 20, padding: 16, gap: 6 },
  acts: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 6 },
});
