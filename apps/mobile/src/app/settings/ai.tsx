import { proStanding } from "@terno/client/pro";
import type { SettingsChange } from "@terno/client/boot";
import { t } from "@terno/i18n";
import { Stack } from "expo-router";
import { ScrollView, StyleSheet } from "react-native";
import { useBoot, useChangeSettings } from "../../lib/boot";
import { useMailbox } from "../../lib/mailbox-context";
import { aiOffer } from "../../lib/offer";
import { aiStateLine, aiSwitches } from "../../lib/settings";
import { Row, Section } from "../../ui/grouped";
import { Loading } from "../../ui/kit";
import { snack } from "../../ui/snack-store";

/**
 * Settings → AI (plan 380 §7): Terno AI's state in a line (its yes is given in My Account, not here), then the features'
 * switches with the desktop's words: Summaries, Reply answers, Ask and Follow-ups. A Free mailbox has none to show. Each
 * change shows at once and is put back if it can't be saved. No month's use: under Terno AI there's no bill to count.
 *
 * Plan 505: first, the switch that hides AI and Terno Pro's offers; on, it's all there is here (the way back), and a
 * subscriber is told the plan goes on.
 */
export default function AiSettings() {
  const boot = useBoot();
  const save = useChangeSettings();
  const { which } = useMailbox();
  const title = t("settings.tab.ai");
  if (!boot) {
    return (
      <>
        <Stack.Screen options={{ title }} />
        <Loading label={title} />
      </>
    );
  }
  const change = (patch: SettingsChange) =>
    void save(patch).then((ok) => {
      if (!ok) snack.error(t("mobile.settings.saveFailed"));
    });
  const switches = aiSwitches(aiOffer(boot));
  const hidden = boot.settings.hideAi;
  const pro = proStanding(boot.plan, !!boot.owner).kind === "pro";
  const hide = (
    <Section note={hidden && pro ? `${t("ai.hide.hint")} ${t("ai.hide.pro")}` : t("ai.hide.hint")}>
      <Row first label={t("ai.hide")} accessory={{ kind: "switch", on: hidden, onChange: (hideAi) => change({ hideAi }) }} />
    </Section>
  );
  if (hidden) {
    return (
      <>
        <Stack.Screen options={{ title }} />
        <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
          {hide}
        </ScrollView>
      </>
    );
  }
  return (
    <>
      <Stack.Screen options={{ title }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
        {hide}
        <Section>
          <Row first icon="ai" label={t("mobile.ai.terno")} lines={[{ text: aiStateLine(boot.settings.ai, which === "demo") }]} />
        </Section>
        {switches.length > 0 && (
          <Section title={t("mobile.ai.features")}>
            {switches.map((s, i) => (
              <Row key={s.id} first={i === 0} label={s.label} accessory={{ kind: "switch", on: s.on, onChange: (on) => change(s.change(on)) }} />
            ))}
          </Section>
        )}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({ page: { paddingBottom: 40 } });
