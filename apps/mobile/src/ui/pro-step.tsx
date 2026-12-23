import { aiHidden } from "@terno/client/ai-offer";
import { appleOfferView, type AppleInterval } from "@terno/client/apple-purchase";
import { legalPage } from "@terno/client/terno-links";
import { getLocale, t } from "@terno/i18n";
import { Redirect, Stack, usePreventRemove, useRouter, type Href } from "expo-router";
import { useEffect, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, Linking, Platform, StyleSheet } from "react-native";
import { appStore } from "../../modules/terno-iap";
import { appleAct } from "../lib/apple-purchase";
import { useBoot, useCounts } from "../lib/boot";
import { useMailbox } from "../lib/mailbox-context";
import { useSetupAsks } from "../lib/notify-turn-on";
import { proStepNext, type ProStepNext } from "../lib/onboarding";
import { offerButtons } from "../lib/pro-offer";
import { usePro } from "../lib/pro";
import { useApplePurchase } from "../lib/use-apple-purchase";
import { palettes, SchemeLock } from "../theme";
import { CloseButton } from "./onboarding-stack";
import { useOnboardingFlow } from "./onboarding-flow";
import { OfferBuy, OfferLine, OfferLinks, OfferTextButton, ProOfferPage } from "./pro-offer";
import { useProWelcome } from "./pro-welcome";
import { snack } from "./snack-store";

/**
 * Plan 386 step 3: Terno Pro, before the account, where the App Store offers it (page 2's Continue decided that, once).
 * Plan 421's offer (`ProOfferPage`: the problem, the three that matter, the rest of what hurts) over this step's buttons:
 * Get Pro with StoreKit's price only once StoreKit gave one, its renewal terms under it; Continue without Pro; "Already
 * have Pro?" to Add your mail (Restore can't bring back a terno.app subscription, and a new install has no account to ask);
 * Restore Purchases, Terms and Privacy.
 *
 * The purchase is My Account's (`useApplePurchase`), its result handled here once as it ends (`appleAct`, `proStepNext`):
 * a purchase made goes on to Add your mail in place of this step, so Back can't open Get Pro again; a closed sheet says
 * nothing; anything else is said under the buttons. While Get Pro or Restore runs the step can't be left, and it keeps
 * its button whatever the plan says meanwhile: eligibility decided only that it was entered (Astra's review, 3).
 * Plan 477 §5: Pro confirmed (not a purchase still to be confirmed: Codex's critique, 2) shows its check in the buttons'
 * place before the step goes on; the step can't be left meanwhile.
 *
 * Plan 505: with AI hidden there's no such step, however it was reached (a link, a hide on another device): Add your mail
 * takes its place, once nothing runs.
 */
export function ProStep() {
  const router = useRouter();
  const onboarding = useOnboardingFlow();
  const addMailRoute = onboarding.way.route("add-mail") as Href;
  // plan 540: the notifications step while they're unanswered; "Already have Pro? Add your mail first." says where it goes
  const asks = useSetupAsks(onboarding.way.preview);
  const nextRoute = onboarding.way.route(asks ? "notify" : "add-mail") as Href;
  const boot = useBoot();
  const counts = useCounts();
  const pro = usePro();
  // Welcome is never the sample mail; Show Setup Again can be over it, and there nothing is bought or restored, as in My
  // Account (plan 400, Astra's code review 6): neither StoreKit nor Terno's plans are asked (plan 421, Astra's code review, 8)
  const sample = useMailbox().which === "demo";
  const { flow, state } = useApplePurchase(!sample);
  const [said, setSaid] = useState<Extract<ProStepNext, { kind: "stay" }>["line"]>(null);
  // Terno's plans, read as a Pro screen opens (at most hourly), as My Account does
  useEffect(() => {
    if (!sample) pro.readPlans();
  }, [pro, sample]);
  const busy = state?.busy ?? null;
  // what runs can't be left: the purchase's answer has a screen to come back to
  usePreventRemove(busy !== null, () => {});
  const { welcomed, welcome } = useProWelcome();

  const act = async (action: "buy" | "restore", interval: AppleInterval = "month") => {
    if (!flow) return;
    if (action === "restore") setShownAtRestore(getPro);
    setSaid(null);
    const result = await appleAct(flow, action, interval);
    if (!result) return;
    const next = proStepNext(result, action);
    if (next.kind === "stay") {
      setSaid(next.line);
      // VoiceOver has no live region (Android's says the line as it shows): the line's said once, as its action ends, even
      // when it's the same words as the last time (Astra's code review of step 3, 4)
      if (next.line && Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(lineText(next.line));
      return;
    }
    // Back from Add your mail and Continue again never offers it a second time, though the plan may read Free until it's confirmed
    onboarding.note({ proHandedOff: true });
    const onward = () => {
      snack.show(t(next.line));
      // bought, not waiting for approval (which may never come): faster checks can come with notifications
      router.replace(asks && next.line !== "mobile.onboarding.pro.pending" ? (`${nextRoute}?pro=1` as Href) : nextRoute);
    };
    if (next.confirmed) welcome(onward);
    else onward();
  };
  const addMail = () => router.push(addMailRoute);
  const open = (url: string) => void Linking.openURL(url).catch(() => snack.error(t("mobile.settings.linkFailed", { url })));

  const view = appleOfferView(boot?.plan, { demo: sample, storeKit: !!appStore }, state);
  const price = state?.products.month?.displayPrice ?? null;
  // Get Pro only with StoreKit's price, while it's sold; one running keeps its button whatever the plan says meanwhile
  // plan 461 (Codex review #9): whether Get Pro showed as Restore started, so it stays while Restore runs
  const [shownAtRestore, setShownAtRestore] = useState(false);
  const { getPro, waiting, why } = offerButtons(view, price, busy, "setup", shownAtRestore);
  const line = said ? lineText(said) : null;
  // a failure, or a subscription that can't be taken here, reads as an error (as My Account says them)
  const alarm = !!said && ("said" in said || said.key === "mobile.pro.apple.linked" || said.key === "mobile.pro.apple.refused");
  // the preview's Close, drawn in the page's dark (the stack's own is in the system's scheme); gone while an action runs,
  // as Back is: a close the held page refused would spend the preview's one close (Astra's code review, 5)
  const close = busy === null && !welcomed ? onboarding.close : null;

  if (boot && aiHidden(boot) && busy === null && !welcomed) return <Redirect href={addMailRoute} />;

  return (
    <>
      <Stack.Screen options={{ gestureEnabled: busy === null && !welcomed, headerBackVisible: busy === null && !welcomed, headerTintColor: palettes.dark.accent, headerRight: close ? () => <SchemeLock scheme="dark"><CloseButton onPress={close} /></SchemeLock> : undefined }} />
      <ProOfferPage
        unread={counts?.inboxUnread ?? null}
        sample={sample}
        welcomed={welcomed}
        dock={
          <>
            {getPro && state ? <OfferBuy products={state.products} busy={busy} onBuy={(interval) => void act("buy", interval)} /> : null}
            {waiting ? <ActivityIndicator accessibilityLabel={t("mobile.loading")} style={styles.waiting} /> : null}
            {why ? <OfferLine text={t(why)} /> : null}
            <OfferTextButton label={t("mobile.onboarding.pro.skip")} onPress={() => router.push(nextRoute)} disabled={busy !== null} strong />
            {line ? <OfferLine text={line} alarm={alarm} alert /> : null}
            <OfferTextButton small label={t("mobile.onboarding.pro.already")} onPress={addMail} disabled={busy !== null} />
            <OfferLinks>
              {[
                <OfferTextButton key="restore" small label={busy === "restore" ? t("mobile.pro.apple.restoring") : t("mobile.pro.apple.restore")} onPress={() => void act("restore")} disabled={busy !== null || !flow || sample} />,
                <OfferTextButton key="terms" small label={t("mobile.onboarding.pro.terms")} a11y={t("mobile.settings.terms")} onPress={() => open(legalPage("terms", getLocale()))} />,
                <OfferTextButton key="privacy" small label={t("mobile.onboarding.pro.privacy")} a11y={t("mobile.settings.privacy")} onPress={() => open(legalPage("privacy", getLocale()))} />,
              ]}
            </OfferLinks>
          </>
        }
      />
    </>
  );
}

/** a result's line under the buttons, in words */
const lineText = (line: NonNullable<Extract<ProStepNext, { kind: "stay" }>["line"]>) => ("said" in line ? line.said : t(line.key));

const styles = StyleSheet.create({
  waiting: { minHeight: 52 },
});
