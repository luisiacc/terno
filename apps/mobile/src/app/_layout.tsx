import "../i18n";
import { t } from "@terno/i18n";
import { NativeTabs } from "expo-router/native-tabs";
import { StatusBar } from "expo-status-bar";
import { usePalette } from "../theme";

/** The phone's tabs (design 01–08): What matters, Mail, People, and iOS's own Search tab apart. */
export default function RootLayout() {
  const p = usePalette();
  return (
    <>
      <StatusBar style="auto" />
      <NativeTabs tintColor={p.accent}>
        <NativeTabs.Trigger name="(matters)">
          <NativeTabs.Trigger.Icon sf={{ default: "sparkles", selected: "sparkles" }} md="auto_awesome" />
          <NativeTabs.Trigger.Label>{t("today.title")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="mail">
          <NativeTabs.Trigger.Icon sf={{ default: "tray", selected: "tray.fill" }} md="inbox" />
          <NativeTabs.Trigger.Label>{t("mobile.tab.mail")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="people">
          <NativeTabs.Trigger.Icon sf={{ default: "person.2", selected: "person.2.fill" }} md="group" />
          <NativeTabs.Trigger.Label>{t("people.title")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="search" role="search">
          <NativeTabs.Trigger.Label>{t("common.search")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      </NativeTabs>
    </>
  );
}
