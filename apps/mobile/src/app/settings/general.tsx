import { todayOffered } from "@terno/client/ai-offer";
import type { SettingsChange } from "@terno/client/boot";
import { leadScreen, UNDO_SEND_SECONDS } from "@terno/core";
import { PREVIEW_LINES } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { Stack } from "expo-router";
import { Linking, Platform, ScrollView, StyleSheet } from "react-native";
import { lifecycleNative } from "../../host/lifecycle-native";
import { useBoot, useChangeSettings } from "../../lib/boot";
import { languageName, perAppLanguage } from "../../lib/settings";
import { useMailbox } from "../../lib/mailbox-context";
import { useNotifyPermission } from "../../lib/notify-permission";
import { Row, Section } from "../../ui/grouped";
import { Loading } from "../../ui/kit";
import { snack } from "../../ui/snack-store";

/**
 * Settings → General (plan 397 §6): the settings the phone acts on, with the desktop's words. Language (plan 383 §2): the
 * one Terno shows, the system's for it, changed where the system keeps each app's (iOS, Android 13 and later) (the phone never writes the synced setting,
 * which would leave the system's own controls in another language). Sending: Undo send and how
 * long it waits. Reading: remote pictures, and HTML mail in dark (Match theme or Always paper). Preview: the lines a list's
 * rows show under the subject (plan 423: the phone's own, never the desktop's). Each change shows at
 * once and is put back if it can't be saved (the live bootstrap's `changeSettings`).
 */
export default function General() {
  const boot = useBoot();
  const save = useChangeSettings();
  const { which } = useMailbox();
  const { permission, request } = useNotifyPermission();
  if (!boot) {
    return (
      <>
        <Stack.Screen options={{ title: t("settings.tab.general") }} />
        <Loading label={t("settings.tab.general")} />
      </>
    );
  }
  const s = boot.settings;
  const change = (patch: SettingsChange) =>
    void save(patch).then((ok) => {
      if (!ok) snack.error(t("mobile.settings.saveFailed"));
    });
  return (
    <>
      <Stack.Screen options={{ title: t("settings.tab.general") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
        {perAppLanguage(Platform.OS, Platform.Version) ? (
          <Section note={t(Platform.OS === "ios" ? "mobile.language.noteIos" : "mobile.language.noteAndroid")}>
            <Row first label={t("language.label")} value={languageName()} accessory={{ kind: "open" }} hint={t("mobile.language.open")} onPress={() => void Linking.openSettings().catch(() => snack.error(t("mobile.language.failed")))} />
          </Section>
        ) : (
          // no language for one app here: the row says which, and where it comes from
          <Section note={t("mobile.language.noteSystem")}>
            <Row first label={t("language.label")} value={languageName()} />
          </Section>
        )}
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
        {/* plan 381 §5: yours only (the sample mail notifies nothing), where the phone can notify */}
        {which === "mail" && lifecycleNative() && <Notifications settings={s} lead={leadScreen(s.firstScreen, todayOffered({ devAi: boot.devAi ?? null, settings: s, accounts: boot.accounts }))} permission={permission} request={request} change={change} />}
        <Section title={t("mobile.settings.reading")} note={s.remoteImages === "always" ? t("settings.general.remoteImages.hintOn") : t("settings.general.remoteImages.hint")}>
          <Row first label={t("settings.general.remoteImages")} accessory={{ kind: "switch", on: s.remoteImages === "always", onChange: (on) => change({ remoteImages: on ? "always" : "ask" }) }} />
        </Section>
        <Section title={t("settings.appearance.preview")} note={t("settings.appearance.preview.hint")}>
          {PREVIEW_LINES.map((n, i) => (
            <Row key={n} first={i === 0} label={t(PREVIEW_WORD[n])} accessory={{ kind: "check", on: s.phonePreviewLines === n }} onPress={() => change({ phonePreviewLines: n })} />
          ))}
        </Section>
        <Section title={t("settings.appearance.htmlMail")} note={t("settings.appearance.htmlMail.hint")}>
          <Row first label={t("settings.appearance.htmlMail.auto")} accessory={{ kind: "check", on: s.htmlMailAppearance === "auto" }} onPress={() => change({ htmlMailAppearance: "auto" })} />
          <Row first={false} label={t("settings.appearance.htmlMail.paper")} accessory={{ kind: "check", on: s.htmlMailAppearance === "paper" }} onPress={() => change({ htmlMailAppearance: "paper" })} />
        </Section>
      </ScrollView>
    </>
  );
}

/**
 * Notifications (plan 381 §5): the switch, sender and subject, and the app icon's number, with the phone's words. iOS's
 * permission comes first: not yet asked, turning it on asks; refused, one line says where to allow it, with Open Settings.
 */
function Notifications({ settings: s, lead, permission, request, change }: {
  settings: NonNullable<ReturnType<typeof useBoot>>["settings"];
  lead: ReturnType<typeof leadScreen>;
  permission: ReturnType<typeof useNotifyPermission>["permission"];
  request: ReturnType<typeof useNotifyPermission>["request"];
  change: (patch: SettingsChange) => void;
}) {
  const denied = permission === "denied";
  const allowed = permission === "granted" || permission === "provisional";
  const on = s.notifications && allowed;
  const toggle = async (next: boolean) => {
    if (next && permission === "notDetermined" && (await request()) === "denied") return;
    change({ notifications: next });
  };
  const hint = lead === "whatMatters" ? t("mobile.settings.notify.hintWhatMatters") : t("mobile.settings.notify.hint");
  return (
    <>
      <Section title={t("settings.general.notifications")} note={denied ? t("mobile.settings.notify.denied") : hint}>
        <Row first label={t("mobile.settings.notify")} accessory={{ kind: "switch", on, disabled: denied, onChange: (next) => void toggle(next) }} />
        {denied && <Row first={false} label={t("mobile.settings.notify.openSettings")} accessory={{ kind: "open" }} onPress={() => void Linking.openSettings()} />}
        <Row first={false} label={t("settings.general.notifyPreview")} lines={[{ text: t("settings.general.notifyPreview.hint") }]} accessory={{ kind: "switch", on: s.notificationPreview, disabled: !on, onChange: (notificationPreview) => change({ notificationPreview }) }} />
      </Section>
      <Section note={t(lead === "whatMatters" ? "mobile.settings.badge.hintWhatMatters" : "mobile.settings.badge.hint")}>
        <Row first label={t(lead === "whatMatters" ? "settings.general.badgeWhatMattersWeb" : "settings.general.badgeWeb")} accessory={{ kind: "switch", on: s.dockBadge, onChange: (dockBadge) => change({ dockBadge }) }} />
      </Section>
    </>
  );
}

/** the desktop's words for each choice (plan 187's Select) */
const PREVIEW_WORD = { 0: "settings.appearance.preview.none", 1: "settings.appearance.preview.one", 2: "settings.appearance.preview.two" } as const;

const styles = StyleSheet.create({ page: { paddingBottom: 40 } });
