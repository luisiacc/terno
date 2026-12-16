import { aiHidden } from "@terno/client/ai-offer";
import { initials } from "@terno/client/format";
import { formatNumber, t } from "@terno/i18n";
import { proStanding, type ProStanding } from "@terno/client/pro";
import { Stack, useRouter, type Href } from "expo-router";
import { useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useBoot } from "../../lib/boot";
import { useMailbox, useSwitchMailbox } from "../../lib/mailbox-context";
import { whoAmI } from "../../lib/settings";
import { usePalette } from "../../theme";
import { Avatar, colorOf } from "../../ui/avatar";
import { Icon } from "../../ui/icon";
import { Row, Section } from "../../ui/grouped";
import { Loading, ripple, showsPressed } from "../../ui/kit";
import { type } from "../../ui/type";

/**
 * Settings (plan 397 §6, design 09): who you are (in the sample mail, what it is and the way to your own: plan 379 §3), then
 * Mail (Accounts, Spaces with two accounts or more, General, Appearance: plan 454, Swipes: plan 455, AI: plan 380, Storage: plan 383), Calendar (plan 475), Sorting (Categories, Rules:
 * plan 382), Writing (Signatures, Snippets) and App (About Terno, Show Setup Again: plan 400). A section comes when what it opens is built (no dead
 * rows). The card opens My Account: Terno Pro and the account's devices (plan 380 §3).
 *
 * Plan 385 §3: with your own mail, Add account comes first, above the card; the sample mail's section keeps the way to
 * your own, then Terno Pro, which opens My Account's card (shown there, not sold: plan 347).
 */
export default function Settings() {
  const router = useRouter();
  const boot = useBoot();
  const { which } = useMailbox();
  const switchMailbox = useSwitchMailbox();
  // the sample mail's people aren't you: in their place, what this is and the way to your own (plan 379 §3)
  const me = boot && which === "mail" ? whoAmI(boot) : null;
  // plan 505: nothing here offers Terno Pro or shows AI, but its own section's way back
  const noAi = boot !== null && aiHidden(boot);
  const done = () => router.back();
  return (
    <>
      <Stack.Screen options={{ title: t("common.settings"), ...(Platform.OS === "ios" ? {} : { headerRight: () => <DoneButton onPress={done} /> }) }} />
      {Platform.OS === "ios" && (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button onPress={done}>
            {t("reader.find.done")}
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      )}
      {!boot ? (
        <Loading label={t("common.settings")} />
      ) : (
        <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
          {which === "demo" && (
            <Section title={t("mobile.sample.title")} note={t("mobile.sample.body")}>
              <Row first icon="accounts" label={t("mobile.sample.add")} accessory={{ kind: "next" }} onPress={() => void switchMailbox("mail")} />
              {!noAi && <Row first={false} icon="ai" label={t("mobile.pro.title")} accessory={{ kind: "next" }} onPress={() => router.push("/settings/my-account" as Href)} />}
            </Section>
          )}
          {which === "mail" && (
            <Section>
              <Row first icon="add" label={t("mobile.account.add")} tone="accent" accessory={{ kind: "next" }} onPress={() => router.push("/settings/add-account" as Href)} />
            </Section>
          )}
          {me && <MeCard me={me} plan={proStanding(boot.plan, !!boot.owner)} noAi={noAi} onPress={() => router.push("/settings/my-account" as Href)} />}
          <Section title={t("mobile.tab.mail")}>
            <Row first icon="accounts" label={t("settings.tab.accounts")} value={formatNumber(boot.accounts.length)} accessory={{ kind: "next" }} onPress={() => router.push("/settings/accounts" as Href)} />
            {boot.accounts.length > 1 && <Row first={false} icon="spaces" label={t("settings.spaces.title")} value={boot.settings.useSpaces ? undefined : t("mobile.off")} accessory={{ kind: "next" }} onPress={() => router.push("/settings/spaces" as Href)} />}
            <Row first={false} icon="general" label={t("settings.tab.general")} accessory={{ kind: "next" }} onPress={() => router.push("/settings/general" as Href)} />
            <Row first={false} icon="appearance" label={t("settings.tab.appearance")} accessory={{ kind: "next" }} onPress={() => router.push("/settings/appearance" as Href)} />
            <Row first={false} icon="swipes" label={t("mobile.swipes.title")} accessory={{ kind: "next" }} onPress={() => router.push("/settings/swipes" as Href)} />
            <Row first={false} icon="ai" label={t("settings.tab.ai")} accessory={{ kind: "next" }} onPress={() => router.push("/settings/ai" as Href)} />
            <Row first={false} icon="storage" label={t("settings.tab.storage")} accessory={{ kind: "next" }} onPress={() => router.push("/settings/storage" as Href)} />
          </Section>
          {/* plan 475 stage 5: this device's Calendar, its tab and its calendars */}
          <Section>
            <Row first icon="calendar" label={t("settings.tab.calendar")} value={boot.settings.calendarEnabled ? undefined : t("mobile.off")} accessory={{ kind: "next" }} onPress={() => router.push("/settings/calendar" as Href)} />
          </Section>
          <Section title={t("mobile.settings.sorting")}>
            <Row first icon="categories" label={t("settings.tab.categories")} accessory={{ kind: "next" }} onPress={() => router.push("/settings/categories" as Href)} />
            <Row first={false} icon="rules" label={t("settings.tab.filters")} accessory={{ kind: "next" }} onPress={() => router.push("/settings/rules" as Href)} />
          </Section>
          <Section title={t("mobile.settings.writing")}>
            <Row first icon="signature" label={t("settings.tab.signatures")} accessory={{ kind: "next" }} onPress={() => router.push("/settings/signatures" as Href)} />
            <Row first={false} icon="snippet" label={t("settings.tab.snippets")} accessory={{ kind: "next" }} onPress={() => router.push("/settings/snippets" as Href)} />
          </Section>
          <Section title={t("mobile.settings.app")}>
            <Row first icon="sound" label={t("mobile.sounds.title")} accessory={{ kind: "next" }} onPress={() => router.push("/settings/sounds" as Href)} />
            <Row first={false} icon="about" label={t("mobile.settings.about")} accessory={{ kind: "next" }} onPress={() => router.push("/settings/about" as Href)} />
            {/* plan 400: the onboarding again, as a preview that changes nothing (the desktop's Help → Show Setup Again) */}
            {!noAi && <Row first={false} icon="setup" label={t("menu.showSetup")} accessory={{ kind: "next" }} onPress={() => router.push("/setup" as Href)} />}
          </Section>
        </ScrollView>
      )}
    </>
  );
}

/**
 * Who you are, and where you stand with Terno Pro (plan 380 §3): Terno Pro when it's on, else the way to sign in; it opens
 * My Account (plan 505: the way to sign in isn't offered while AI is hidden)
 */
function MeCard({ me, plan, noAi, onPress }: { me: { name: string; email: string }; plan: ProStanding; noAi: boolean; onPress: () => void }) {
  const p = usePalette();
  const [pressed, setPressed] = useState(false);
  const line = plan.kind === "pro" ? t("mobile.pro.title") : plan.kind === "signInAgain" ? t("mobile.pro.confirmAgain") : plan.kind === "free" && plan.canSignIn && !noAi ? t("mobile.pro.signIn") : plan.kind === "starting" ? t("pro.starting.title") : null;
  return (
    <Pressable
      {...ripple(p)}
      accessibilityRole="button"
      accessibilityLabel={[me.name, me.email, line].filter(Boolean).join(", ")}
      accessibilityHint={t("settings.tab.account")}
      onPress={onPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={[styles.me, { backgroundColor: showsPressed(pressed) ? p.fill : p.cell }]}
    >
      <Avatar initials={initials(me.name)} color={colorOf(me.email)} size={54} />
      <View style={styles.meWords}>
        <Text style={[type.title3, { color: p.ink }]} numberOfLines={1}>
          {me.name}
        </Text>
        <Text style={[type.subhead, { color: p.ink2 }]} numberOfLines={1}>
          {me.email}
        </Text>
        {line && (
          <Text style={[type.subhead, { color: plan.kind === "pro" ? p.ink2 : p.accent }]} numberOfLines={1}>
            {line}
          </Text>
        )}
      </View>
      <Icon name="next" size={14} color={p.ink3} />
    </Pressable>
  );
}

/** Android's Done, in the bar's end */
function DoneButton({ onPress }: { onPress: () => void }) {
  const p = usePalette();
  return (
    <Pressable {...ripple(p)} accessibilityRole="button" hitSlop={8} onPress={onPress}>
      <Text style={[type.headline, { color: p.accent }]}>{t("reader.find.done")}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: 40 },
  me: { marginHorizontal: 16, marginTop: 8, borderRadius: 26, padding: 16, flexDirection: "row", alignItems: "center", gap: 14 },
  meWords: { flex: 1, gap: 2 },
});
