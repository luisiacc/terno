import { t } from "@terno/i18n";
import { NativeTabs } from "expo-router/native-tabs";
import { usePalette } from "../../theme";
import { useTabBarHidden } from "../../ui/tab-bar";

/**
 * The phone's tabs (design 01–08): What matters, Mail, People, and iOS's own Search tab apart. On Android a Material
 * navigation bar in the page's own colors (plan 384 §4): the selected tab's ink on a quiet indicator, not Material's lavender.
 */
export default function Tabs() {
  const p = usePalette();
  const hidden = useTabBarHidden();
  return (
    <NativeTabs
      tintColor={p.tab}
      hidden={hidden}
      backgroundColor={p.bg}
      indicatorColor={p.fill}
      rippleColor={p.hair}
      labelVisibilityMode="labeled"
      iconColor={{ default: p.ink2, selected: p.tab }}
      labelStyle={{ default: { color: p.ink2 }, selected: { color: p.tab } }}
    >
      <NativeTabs.Trigger name="(matters)">
        {/* SF Symbols has no outline sparkles: the selected tab shows by its capsule and tint */}
        <NativeTabs.Trigger.Icon sf="sparkles" md="auto_awesome" />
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
        {/* iOS draws its own Search tab; Android needs the glyph */}
        <NativeTabs.Trigger.Icon md="search" />
        <NativeTabs.Trigger.Label>{t("common.search")}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
