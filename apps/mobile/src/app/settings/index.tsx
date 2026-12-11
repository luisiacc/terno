import { initials } from "@terno/client/format";
import { formatNumber, t } from "@terno/i18n";
import { Stack, useRouter, type Href } from "expo-router";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useBoot } from "../../lib/boot";
import { useMailbox, useSwitchMailbox } from "../../lib/mailbox-context";
import { whoAmI } from "../../lib/settings";
import { usePalette } from "../../theme";
import { Avatar, colorOf } from "../../ui/avatar";
import { Row, Section } from "../../ui/grouped";
import { Loading } from "../../ui/kit";
import { type } from "../../ui/type";

/**
 * Settings (plan 377 §6, design 09): who you are (in the sample mail, what it is and the way to your own: plan 379 §3), then Mail (Accounts, General) and App (About Terno). A section comes
 * when what it opens is built (no dead rows): My Account and Pro with Stage 4, Notifications with 5, Signatures, Snippets
 * and Rules with 6.
 */
export default function Settings() {
  const p = usePalette();
  const router = useRouter();
  const boot = useBoot();
  const { which } = useMailbox();
  const switchMailbox = useSwitchMailbox();
  // the sample mail's people aren't you: in their place, what this is and the way to your own (plan 379 §3)
  const me = boot && which === "mail" ? whoAmI(boot) : null;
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
            </Section>
          )}
          {me && (
            <View accessible accessibilityLabel={`${me.name}, ${me.email}`} style={[styles.me, { backgroundColor: p.cell }]}>
              <Avatar initials={initials(me.name)} color={colorOf(me.email)} size={54} />
              <View style={styles.meWords}>
                <Text style={[type.title3, { color: p.ink }]} numberOfLines={1}>
                  {me.name}
                </Text>
                <Text style={[type.subhead, { color: p.ink2 }]} numberOfLines={1}>
                  {me.email}
                </Text>
              </View>
            </View>
          )}
          <Section title={t("mobile.tab.mail")}>
            <Row first icon="accounts" label={t("settings.tab.accounts")} value={formatNumber(boot.accounts.length)} accessory={{ kind: "next" }} onPress={() => router.push("/settings/accounts" as Href)} />
            <Row first={false} icon="general" label={t("settings.tab.general")} accessory={{ kind: "next" }} onPress={() => router.push("/settings/general" as Href)} />
          </Section>
          <Section title={t("mobile.settings.app")}>
            <Row first icon="about" label={t("mobile.settings.about")} accessory={{ kind: "next" }} onPress={() => router.push("/settings/about" as Href)} />
          </Section>
        </ScrollView>
      )}
    </>
  );
}

/** Android's Done, in the bar's end */
function DoneButton({ onPress }: { onPress: () => void }) {
  const p = usePalette();
  return (
    <Pressable accessibilityRole="button" hitSlop={8} onPress={onPress}>
      <Text style={[type.headline, { color: p.accent }]}>{t("reader.find.done")}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: 40 },
  me: { marginHorizontal: 16, marginTop: 8, borderRadius: 26, padding: 16, flexDirection: "row", alignItems: "center", gap: 14 },
  meWords: { flex: 1, gap: 2 },
});
