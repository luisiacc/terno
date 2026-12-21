import { aiHidden } from "@terno/client/ai-offer";
import { appleOfferView, type AppleInterval } from "@terno/client/apple-purchase";
import { legalPage } from "@terno/client/terno-links";
import { getLocale, t } from "@terno/i18n";
import { Stack, usePreventRemove, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, Linking, Platform, StyleSheet } from "react-native";
import { appStore } from "../../../modules/terno-iap";
import { appleAct, APPLE_OUTCOME_LINE } from "../../lib/apple-purchase";
import { useBoot, useCounts } from "../../lib/boot";
import { useMailbox, useSwitchMailbox } from "../../lib/mailbox-context";
import { usePro } from "../../lib/pro";
import { offerButtons } from "../../lib/pro-offer";
import { useApplePurchase } from "../../lib/use-apple-purchase";
import { palettes } from "../../theme";
import { PrimaryButton } from "../../ui/primary-button";
import { OfferBuy, OfferLine, OfferLinks, OfferTextButton, ProOfferPage } from "../../ui/pro-offer";
import { useProWelcome } from "../../ui/pro-welcome";
import { snack } from "../../ui/snack-store";

/**
 * Plan 421: Terno Pro's offer from Settings → My Account's Free row, the setup's page (`ProOfferPage`) with this place's
 * buttons. Its title names the person's own unread where there are enough to name. Get Pro and Restore as My Account had
 * them (plan 372): Pro confirmed is felt and shown (plan 477 §5: a check in the buttons' place), and the page closes onto
 * My Account, which shows it; anything else is said under the buttons. While one runs the page can't be left. In the
 * sample mail nothing is sold (plan 347): its one button is the way to your own mail.
 *
 * Plan 505: with AI hidden the page isn't there, however it was reached (a link, a hide on another device): it closes, once
 * nothing runs. Restore Purchases is a row in My Account meanwhile.
 */
export default function ProOffer() {
  const boot = useBoot();
  const counts = useCounts();
  const router = useRouter();
  const pro = usePro();
  const sample = useMailbox().which === "demo";
  const switchMailbox = useSwitchMailbox();
  // the sample mail sells nothing, so StoreKit isn't asked there
  const { flow, state } = useApplePurchase(!!boot && !!appStore && !sample);
  // the person's own Inbox unread, every account's, as the desktop's sidebar box counts it (plan 334; Codex's critique, 4)
  const unread = counts && !sample ? counts.inboxUnread : null;
  // Terno's plans, read once as the page opens: the answer publishes a new boot, so never on the boot itself (Astra's
  // code review, 1)
  const reads = !!boot && !sample;
  useEffect(() => {
    if (reads) pro.readPlans();
  }, [pro, reads]);
  const busy = state?.busy ?? null;
  usePreventRemove(busy !== null, () => {});
  // Pro arriving while the page is open (Ask to Buy approved, a purchase confirmed late): the page closes onto My
  // Account, which says it; the outcome line it had goes with it (Astra's code review, 6)
  const left = useRef(false);
  const leave = () => {
    if (left.current) return;
    left.current = true;
    router.back();
  };
  const isPro = boot?.plan?.plan.tier === "pro";
  // plan 477 §5: Pro confirmed, by the purchase or arriving meanwhile, has its check before the page goes; the purchase's
  // own end also says it on My Account
  const { welcomed, welcome } = useProWelcome();
  // Pro arriving while the page is open (Ask to Buy approved) has its check from its first render, so the buttons it
  // takes away are the ones that fade (Codex's code review, 2)
  const welcoming = welcomed || isPro;
  const says = useRef(false);
  const finish = () => {
    if (says.current) snack.show(t("mobile.pro.apple.bought"));
    leave();
  };
  useEffect(() => {
    if (isPro && busy === null) welcome(finish);
  });

  const hidden = !!boot && aiHidden(boot) && busy === null && !welcoming;
  useEffect(() => {
    if (hidden) leave();
  });

  const view = appleOfferView(boot?.plan, { demo: sample, storeKit: !!appStore }, state);
  const price = state?.products.month?.displayPrice ?? null;
  // plan 461 (Codex review #9): whether Get Pro showed as Restore started, so it stays while Restore runs
  const [shownAtRestore, setShownAtRestore] = useState(false);
  const { getPro, waiting, why } = offerButtons(view, price, busy, "settings", shownAtRestore);
  const said = state?.outcome && state.outcome !== "pro" ? t(APPLE_OUTCOME_LINE[state.outcome]) : null;
  const alarm = state?.outcome === "linked" || state?.outcome === "refused";

  const act = async (action: "buy" | "restore", interval: AppleInterval = "month") => {
    if (!flow) return;
    if (action === "restore") setShownAtRestore(getPro);
    const result = await appleAct(flow, action, interval);
    // only Pro confirmed is felt (plan 400, Astra's review 23); pending, later and a closed sheet are silent
    if (result?.outcome === "pro") {
      says.current = true;
      welcome(finish);
    } else if (result?.error) snack.error(result.error);
    // VoiceOver has no live region: the line under the buttons is said once as its action ends, the same words again too
    // (Astra's code review, 7); Android's live region says it
    else if (result?.outcome && Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(t(APPLE_OUTCOME_LINE[result.outcome]));
  };
  const open = (url: string) => void Linking.openURL(url).catch(() => snack.error(t("mobile.settings.linkFailed", { url })));
  const legal = [
    <OfferTextButton key="terms" small label={t("mobile.onboarding.pro.terms")} a11y={t("mobile.settings.terms")} onPress={() => open(legalPage("terms", getLocale()))} />,
    <OfferTextButton key="privacy" small label={t("mobile.onboarding.pro.privacy")} a11y={t("mobile.settings.privacy")} onPress={() => open(legalPage("privacy", getLocale()))} />,
  ];

  if (hidden) return <Stack.Screen options={{ title: t("mobile.pro.title"), headerTitle: "" }} />;

  return (
    <>
      <Stack.Screen options={{ title: t("mobile.pro.title"), headerTitle: "", headerTransparent: true, headerStyle: { backgroundColor: "transparent" }, headerTintColor: palettes.dark.accent, contentStyle: { backgroundColor: palettes.dark.bg }, gestureEnabled: busy === null && !welcoming, headerBackVisible: busy === null && !welcoming }} />
      <ProOfferPage
        unread={unread}
        sample={sample}
        welcomed={welcoming}
        dock={
          sample ? (
            <>
              <PrimaryButton label={t("mobile.pro.sample.add")} onPress={() => void switchMailbox("mail")} />
              <OfferLine text={t("mobile.pro.sample.note")} />
              <OfferLinks>{legal}</OfferLinks>
            </>
          ) : (
            <>
              {getPro && state ? <OfferBuy products={state.products} busy={busy} onBuy={(interval) => void act("buy", interval)} /> : null}
              {waiting ? <ActivityIndicator accessibilityLabel={t("mobile.loading")} style={styles.waiting} /> : null}
              {why ? <OfferLine text={t(why)} /> : null}
              {said ? <OfferLine text={said} alarm={alarm} alert /> : null}
              <OfferLinks>
                {[
                  <OfferTextButton key="restore" small label={busy === "restore" ? t("mobile.pro.apple.restoring") : t("mobile.pro.apple.restore")} onPress={() => void act("restore")} disabled={busy !== null || !flow} />,
                  ...legal,
                ]}
              </OfferLinks>
            </>
          )
        }
      />
    </>
  );
}

const styles = StyleSheet.create({
  waiting: { minHeight: 52 },
});
