import { t } from "@terno/i18n";
import { NativeTabs } from "expo-router/native-tabs";
import { Platform } from "react-native";
// drawn from lib/ask-icon.ts by `pnpm --filter @terno/mobile ask-icon`
import askIcon from "../../../assets/icons/ask.png";
import { askSlot } from "../../lib/ask-slot";
import { aiHidden } from "@terno/client/ai-offer";
import { useBoot } from "../../lib/boot";
import { tabPressed } from "../../lib/tab-feedback";
import { usePalette } from "../../theme";
import { useTabBarHidden } from "../../ui/tab-bar";

/** where Ask stands, by the system's version (read once: it doesn't change while the app runs) */
const ASK_SLOT = askSlot(Platform.OS, Platform.Version);

/** a tab chosen is felt, and an arrival on Ask remembered for its field (plan 437 §13) */
const feltTabs = ({ navigation, route }: { navigation: Parameters<typeof tabPressed>[0]; route: { key: string; name: string } }) => ({
  tabPress: (e: { data?: { isPrevented?: boolean } }) => tabPressed(navigation, route, e.data?.isPrevented),
});

/**
 * The phone's tabs (design 01–08, plan 431): What matters and Mail (and Calendar while it's on here: plan 475), and Ask apart, in the round button where iOS's Search
 * was (Search is in the Mail bar, People in the Mail menu). On Android a Material navigation bar in the page's own colors
 * (plan 384 §4): the selected tab's ink on a quiet indicator, not Material's lavender.
 *
 * Plan 505: with AI hidden there's only Mail, so no bar either (unless Calendar is on: Mail and it). Turning it over (in Settings, over the tabs) starts the
 * tabs again, as the system's tab bar needs: Mail at its Inbox.
 */
export default function Tabs() {
  const p = usePalette();
  const covered = useTabBarHidden();
  const boot = useBoot();
  const noAi = boot !== null && aiHidden(boot);
  // plan 475 stage 5: Calendar's tab only while Calendar is on, on this device
  const calendarOn = boot?.settings.calendarEnabled === true;
  return (
    <NativeTabs
      tintColor={p.tab}
      hidden={covered || (noAi && !calendarOn)}
      backgroundColor={p.bg}
      indicatorColor={p.fill}
      rippleColor={p.hair}
      labelVisibilityMode="labeled"
      iconColor={{ default: p.ink2, selected: p.tab }}
      labelStyle={{ default: { color: p.ink2 }, selected: { color: p.tab } }}
      screenListeners={feltTabs}
    >
      <NativeTabs.Trigger name="(matters)" hidden={noAi}>
        {/* SF Symbols has no outline sparkles: the selected tab shows by its capsule and tint */}
        <NativeTabs.Trigger.Icon sf="sparkles" md="auto_awesome" />
        <NativeTabs.Trigger.Label>{t("today.title")}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="mail">
        <NativeTabs.Trigger.Icon sf={{ default: "tray", selected: "tray.fill" }} md="inbox" />
        <NativeTabs.Trigger.Label>{t("mobile.tab.mail")}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="calendar" hidden={!calendarOn}>
        <NativeTabs.Trigger.Icon sf="calendar" md="calendar_today" />
        <NativeTabs.Trigger.Label>{t("mobile.tab.calendar")}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="ask" hidden={noAi} accessibilityLabel={t("ai.ask.title")} {...ASK_SLOT}>
        {/* the owner's own icon (plan 431): a template image, tinted as the others, on Android too (src alone) */}
        <NativeTabs.Trigger.Icon src={askIcon} renderingMode="template" />
        <NativeTabs.Trigger.Label>{t("mobile.tab.ask")}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
