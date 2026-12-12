import { appleOfferView } from "@terno/client/apple-purchase";
import { legalPage } from "@terno/client/terno-links";
import { getLocale, t } from "@terno/i18n";
import { Stack, usePreventRemove, useRouter } from "expo-router";
import { useEffect } from "react";
import { ActivityIndicator, Linking, StyleSheet } from "react-native";
import { appStore } from "../../../modules/terno-iap";
import { appleAct, APPLE_OUTCOME_LINE } from "../../lib/apple-purchase";
import { useBoot } from "../../lib/boot";
import { haptic } from "../../lib/haptics";
import { useMailbox, useSwitchMailbox } from "../../lib/mailbox-context";
import { usePro } from "../../lib/pro";
import { offerButtons } from "../../lib/pro-offer";
import { useApplePurchase } from "../../lib/use-apple-purchase";
import { palettes } from "../../theme";
import { PrimaryButton } from "../../ui/primary-button";
import { OfferLine, OfferLinks, OfferTerms, OfferTextButton, ProOfferPage } from "../../ui/pro-offer";
import { snack } from "../../ui/snack-store";

/**
 * Plan 416: Terno Pro's offer from Settings → My Account's Free row, the setup's page (`ProOfferPage`) with this place's
 * buttons. Its title names the person's own unread where there are enough to name. Get Pro and Restore as My Account had
 * them (plan 372): Pro confirmed is felt and said, and the page closes onto My Account, which shows it; anything else is
 * said under the buttons. While one runs the page can't be left. In the sample mail nothing is sold (plan 347): its one
 * button is the way to your own mail.
 */
export default function ProOffer() {
  const boot = useBoot();
  const router = useRouter();
  const pro = usePro();
  const sample = useMailbox().which === "demo";
  const switchMailbox = useSwitchMailbox();
  // the sample mail sells nothing, so StoreKit isn't asked there
  const { flow, state } = useApplePurchase(!!boot && !!appStore && !sample);
  // the person's own Inbox unread, every account's, as the desktop's sidebar box counts it (plan 334; Codex's critique, 4)
  const unread = boot && !sample ? boot.counts.inboxUnread : null;
  useEffect(() => {
    if (boot && !sample) pro.readPlans();
  }, [pro, boot, sample]);
  const busy = state?.busy ?? null;
  usePreventRemove(busy !== null, () => {});

  const view = appleOfferView(boot?.plan, { demo: sample, storeKit: !!appStore }, state);
  const price = state?.product?.displayPrice ?? null;
  const { getPro, waiting, why } = offerButtons(view, price, busy);
  const said = state?.outcome && state.outcome !== "pro" ? t(APPLE_OUTCOME_LINE[state.outcome]) : null;
  const alarm = state?.outcome === "linked" || state?.outcome === "refused";

  const act = async (action: "buy" | "restore") => {
    if (!flow) return;
    const result = await appleAct(flow, action);
    // only Pro confirmed is felt (plan 400, Astra's review 23); pending, later and a closed sheet are silent
    if (result?.outcome === "pro") {
      haptic.success();
      snack.show(t("mobile.pro.apple.bought"));
      router.back();
    } else if (result?.error) snack.error(result.error);
  };
  const open = (url: string) => void Linking.openURL(url).catch(() => snack.error(t("mobile.settings.linkFailed", { url })));
  const legal = [
    <OfferTextButton key="terms" small label={t("mobile.onboarding.pro.terms")} a11y={t("mobile.settings.terms")} onPress={() => open(legalPage("terms", getLocale()))} />,
    <OfferTextButton key="privacy" small label={t("mobile.onboarding.pro.privacy")} a11y={t("mobile.settings.privacy")} onPress={() => open(legalPage("privacy", getLocale()))} />,
  ];

  return (
    <>
      <Stack.Screen options={{ title: t("mobile.pro.title"), headerTitle: "", headerTransparent: true, headerStyle: { backgroundColor: "transparent" }, headerTintColor: palettes.dark.accent, contentStyle: { backgroundColor: palettes.dark.bg }, gestureEnabled: busy === null, headerBackVisible: busy === null }} />
      <ProOfferPage
        unread={unread}
        sample={sample}
        dock={
          sample ? (
            <>
              <PrimaryButton label={t("mobile.pro.sample.add")} onPress={() => void switchMailbox("mail")} />
              <OfferLine text={t("mobile.pro.sample.note")} />
              <OfferLinks>{legal}</OfferLinks>
            </>
          ) : (
            <>
              {getPro && price ? <PrimaryButton label={busy === "buy" ? t("mobile.pro.apple.buying") : t("pro.get", { price })} busy={busy === "buy"} onPress={() => void act("buy")} /> : null}
              {waiting ? <ActivityIndicator accessibilityLabel={t("mobile.loading")} style={styles.waiting} /> : null}
              {getPro && price ? <OfferTerms price={price} /> : null}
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
