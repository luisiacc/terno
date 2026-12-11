import { UNDO_SEND_SECONDS } from "@terno/core";
import type { AppSettings } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { Stack } from "expo-router";
import { useRef } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { useClient } from "../../client-context";
import { useBoot, useBootApply } from "../../lib/boot";
import { changeSettings, type SettingsPatch } from "../../lib/settings";
import { Row, Section } from "../../ui/grouped";
import { Loading } from "../../ui/kit";
import { snack } from "../../ui/snack-store";

/**
 * Settings → General (plan 377 §6): the settings the phone acts on, with the desktop's words. Sending: Undo send and how
 * long it waits. Reading: remote pictures, and HTML mail in dark (Match theme or Always paper). Each change shows at
 * once and is put back if it can't be saved (`changeSettings`).
 */
export default function General() {
  const client = useClient();
  const boot = useBoot();
  const apply = useBootApply();
  const latest = useRef<AppSettings | null>(null);
  latest.current = boot?.settings ?? null;
  if (!boot) {
    return (
      <>
        <Stack.Screen options={{ title: t("settings.tab.general") }} />
        <Loading label={t("settings.tab.general")} />
      </>
    );
  }
  const s = boot.settings;
  const change = (patch: SettingsPatch) => {
    const current = latest.current ?? s;
    void changeSettings(client, current, patch, (settings) => apply({ settings }), () => latest.current ?? current).then((ok) => {
      if (!ok) snack.error(t("mobile.settings.saveFailed"));
    });
  };
  return (
    <>
      <Stack.Screen options={{ title: t("settings.tab.general") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
        <Section title={t("mobile.settings.sending")} note={s.undoSend ? t("settings.general.undoSendTime.hint") : undefined}>
          <Row
            first
            label={t("settings.general.undoSend")}
            lines={[{ text: t("settings.general.undoSend.hint", { seconds: s.undoSendSeconds }) }]}
            accessory={{ kind: "switch", on: s.undoSend, onChange: (undoSend) => change({ undoSend }) }}
          />
          {s.undoSend &&
            UNDO_SEND_SECONDS.map((n) => (
              <Row key={n} first={false} label={t("settings.general.undoSendTime.seconds", { count: n })} accessory={{ kind: "check", on: s.undoSendSeconds === n }} onPress={() => change({ undoSendSeconds: n })} />
            ))}
        </Section>
        <Section title={t("mobile.settings.reading")} note={s.remoteImages === "always" ? t("settings.general.remoteImages.hintOn") : t("settings.general.remoteImages.hint")}>
          <Row first label={t("settings.general.remoteImages")} accessory={{ kind: "switch", on: s.remoteImages === "always", onChange: (on) => change({ remoteImages: on ? "always" : "ask" }) }} />
        </Section>
        <Section title={t("settings.appearance.htmlMail")} note={t("settings.appearance.htmlMail.hint")}>
          <Row first label={t("settings.appearance.htmlMail.auto")} accessory={{ kind: "check", on: s.htmlMailAppearance === "auto" }} onPress={() => change({ htmlMailAppearance: "auto" })} />
          <Row first={false} label={t("settings.appearance.htmlMail.paper")} accessory={{ kind: "check", on: s.htmlMailAppearance === "paper" }} onPress={() => change({ htmlMailAppearance: "paper" })} />
        </Section>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({ page: { paddingBottom: 40 } });
