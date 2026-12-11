import { appleOfferView } from "@terno/client/apple-purchase";
import { PRO_BENEFITS } from "@terno/client/pro";
import { legalPage } from "@terno/client/terno-links";
import { getLocale, rich, t } from "@terno/i18n";
import { Stack, usePreventRemove, useRouter, type Href } from "expo-router";
import { useEffect, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { appStore } from "../../modules/terno-iap";
import { appleAct } from "../lib/apple-purchase";
import { useBoot } from "../lib/boot";
import { useMailbox } from "../lib/mailbox-context";
import { successHaptic } from "../lib/haptics";
import { proStepNext, type ProStepNext } from "../lib/onboarding";
import { usePro } from "../lib/pro";
import { useApplePurchase } from "../lib/use-apple-purchase";
import { metrics, usePalette } from "../theme";
import { ripple, showsPressed } from "./kit";
import { useOnboardingFlow } from "./onboarding-flow";
import { PrimaryButton } from "./primary-button";
import { snack } from "./snack-store";
import { type } from "./type";

/** the four of Pro's six lines the step shows (§3): What matters, Summaries, Follow-ups, Ask your mail */
export const PRO_STEP_BENEFITS = [PRO_BENEFITS[0], PRO_BENEFITS[2], PRO_BENEFITS[4], PRO_BENEFITS[5]] as const;

/**
 * Plan 386 step 3: Terno Pro, before the account, where the App Store offers it (page 2's Continue decided that, once).
 * What Pro adds and what Terno AI sends; "Already have Pro?" to Add your mail (Restore can't bring back a terno.app
 * subscription, and a new install has no account to ask); Get Pro with StoreKit's price only once StoreKit gave one, its
 * renewal terms under it; Continue without Pro; Restore Purchases, Terms and Privacy.
 *
 * The purchase is My Account's (`useApplePurchase`), its result handled here once as it ends (`appleAct`, `proStepNext`):
 * a purchase made goes on to Add your mail in place of this step, so Back can't open Get Pro again; a closed sheet says
 * nothing; anything else is said under the buttons. While Get Pro or Restore runs the step can't be left, and it keeps
 * its button whatever the plan says meanwhile: eligibility decided only that it was entered (Astra's review, 3).
 */
export function ProStep() {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const onboarding = useOnboardingFlow();
  const addMailRoute = onboarding.way.route("add-mail") as Href;
  const boot = useBoot();
  const pro = usePro();
  const { flow, state } = useApplePurchase(true);
  const [said, setSaid] = useState<Extract<ProStepNext, { kind: "stay" }>["line"]>(null);
  // Terno's plans, read as a Pro screen opens (at most hourly), as My Account does
  useEffect(() => {
    pro.readPlans();
  }, [pro]);
  const busy = state?.busy ?? null;
  // what runs can't be left: the purchase's answer has a screen to come back to
  usePreventRemove(busy !== null, () => {});

  const act = async (action: "buy" | "restore") => {
    if (!flow) return;
    setSaid(null);
    const result = await appleAct(flow, action);
    if (!result) return;
    const next = proStepNext(result, action);
    if (next.kind === "stay") {
      setSaid(next.line);
      // VoiceOver has no live region (Android's says the line as it shows): the line's said once, as its action ends, even
      // when it's the same words as the last time (Astra's code review of step 3, 4)
      if (next.line && Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(lineText(next.line));
      return;
    }
    if (next.confirmed) successHaptic();
    snack.show(t(next.line));
    // Back from Add your mail and Continue again never offers it a second time, though the plan may read Free until it's confirmed
    onboarding.note({ proHandedOff: true });
    router.replace(addMailRoute);
  };
  const addMail = () => router.push(addMailRoute);
  const open = (url: string) => void Linking.openURL(url).catch(() => snack.error(t("mobile.settings.linkFailed", { url })));

  // Welcome is never the sample mail; Show Setup Again can be over it, and there nothing is bought or restored, as in My
  // Account (plan 400, Astra's code review 6)
  const sample = useMailbox().which === "demo";
  const view = appleOfferView(boot?.plan, { demo: sample, storeKit: !!appStore }, state);
  const price = state?.product?.displayPrice ?? null;
  // Get Pro only with StoreKit's price, while it's sold; one running keeps its button whatever the plan says meanwhile
  const getPro = !!price && (busy === "buy" || (busy === null && view.kind === "sell"));
  const waiting = view.kind === "sell" && !price && !view.missing;
  const why = getPro || busy ? null : view.kind === "closed" ? t("mobile.pro.closed") : view.kind === "sell" && view.missing ? t("mobile.pro.apple.missing") : view.kind === "confirming" ? t("mobile.onboarding.pro.received") : view.kind === "sample" ? t("mobile.pro.sample.note") : null;
  const line = said ? lineText(said) : null;
  // a failure, or a subscription that can't be taken here, reads as an error (as My Account says them)
  const alarm = !!said && ("said" in said || said.key === "mobile.pro.apple.linked" || said.key === "mobile.pro.apple.refused");

  return (
    <>
      <Stack.Screen options={{ gestureEnabled: busy === null, headerBackVisible: busy === null }} />
      <ScrollView style={{ backgroundColor: p.bg }} contentContainerStyle={[styles.page, { paddingTop: insets.top + 44, paddingBottom: insets.bottom + 16 }]}>
        <View style={styles.top}>
          {/* i18n-ignore: the product's name */}
          <Text accessibilityRole="header" style={[type.largeTitle, styles.center, { color: p.ink }]}>Terno Pro</Text>
          <Text lineBreakStrategyIOS="push-out" style={[type.body, styles.center, { color: p.ink2 }]}>{t("mobile.onboarding.pro.lede")}</Text>
          <View style={[styles.card, { backgroundColor: p.cell, borderColor: p.hair }]}>
            {PRO_STEP_BENEFITS.map((key, i) => (
              <Text key={key} style={[type.subhead, styles.benefit, { color: p.ink2 }, i > 0 && { borderTopColor: p.hair, borderTopWidth: StyleSheet.hairlineWidth }]}>
                {rich(key, { b: (chunk: string) => <Text key={chunk} style={{ color: p.ink, fontWeight: "600" }}>{chunk}</Text> })}
              </Text>
            ))}
          </View>
          <Text style={[type.footnote, styles.center, { color: p.ink2 }]}>{t("pro.buy.ai")}</Text>
          <Text style={[type.footnote, styles.center, { color: p.ink2 }]}>{t("mobile.onboarding.pro.without")}</Text>
        </View>
        <View style={styles.dock}>
          <TextButton label={t("mobile.onboarding.pro.already")} onPress={addMail} disabled={busy !== null} />
          {getPro ? <PrimaryButton label={busy === "buy" ? t("mobile.pro.apple.buying") : t("pro.get", { price })} busy={busy === "buy"} onPress={() => void act("buy")} /> : null}
          {waiting ? <ActivityIndicator accessibilityLabel={t("mobile.loading")} style={styles.waiting} /> : null}
          {why ? <Text style={[type.footnote, styles.center, { color: p.ink2 }]}>{why}</Text> : null}
          <TextButton label={t("mobile.onboarding.pro.skip")} onPress={addMail} disabled={busy !== null} strong />
          {line ? (
            <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[type.footnote, styles.center, { color: alarm ? p.danger : p.ink2 }]}>
              {line}
            </Text>
          ) : null}
          <View style={styles.links}>
            <TextButton small label={busy === "restore" ? t("mobile.pro.apple.restoring") : t("mobile.pro.apple.restore")} onPress={() => void act("restore")} disabled={busy !== null || !flow || sample} />
            <Text importantForAccessibility="no" accessibilityElementsHidden style={[type.footnote, { color: p.ink3 }]}>·</Text>
            <TextButton small label={t("mobile.onboarding.pro.terms")} a11y={t("mobile.settings.terms")} onPress={() => open(legalPage("terms", getLocale()))} />
            <Text importantForAccessibility="no" accessibilityElementsHidden style={[type.footnote, { color: p.ink3 }]}>·</Text>
            <TextButton small label={t("mobile.onboarding.pro.privacy")} a11y={t("mobile.settings.privacy")} onPress={() => open(legalPage("privacy", getLocale()))} />
          </View>
          {getPro && price ? <Text style={[type.caption, styles.center, { color: p.ink2 }]}>{t("mobile.pro.apple.terms", { price })}</Text> : null}
        </View>
      </ScrollView>
    </>
  );
}

/** a result's line under the buttons, in words */
const lineText = (line: NonNullable<Extract<ProStepNext, { kind: "stay" }>["line"]>) => ("said" in line ? line.said : t(line.key));

/** a quiet action in the accent: the step's ways on, and its small links (44 pt tall to the touch) */
function TextButton({ label, a11y, onPress, disabled = false, strong = false, small = false }: { label: string; a11y?: string; onPress: () => void; disabled?: boolean; strong?: boolean; small?: boolean }) {
  const p = usePalette();
  return (
    <Pressable
      {...ripple(p)}
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={small ? 4 : 0}
      style={({ pressed }) => [small ? styles.small : styles.text, showsPressed(pressed) && styles.pressed, disabled && styles.dim]}
    >
      <Text style={[small ? type.footnote : type.body, styles.center, { color: p.accent }, strong && styles.strong]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, paddingHorizontal: metrics.gutter },
  top: { flex: 1, justifyContent: "center", gap: 12, paddingBottom: 24 },
  center: { textAlign: "center" },
  card: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, marginVertical: 8 },
  benefit: { paddingVertical: 12 },
  dock: { gap: 8 },
  waiting: { minHeight: 52 },
  text: { minHeight: 44, alignItems: "center", justifyContent: "center", paddingHorizontal: 12 },
  strong: { fontWeight: "600" },
  small: { minHeight: 44, justifyContent: "center", paddingHorizontal: 4 },
  links: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "center", gap: 4 },
  pressed: { opacity: 0.6 },
  dim: { opacity: 0.5 },
});
