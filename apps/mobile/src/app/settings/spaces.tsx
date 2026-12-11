import { SPACES_MAX } from "@terno/core";
import { formatList, t } from "@terno/i18n";
import { Stack, useRouter, type Href } from "expo-router";
import { ScrollView, StyleSheet } from "react-native";
import { useBoot, useChangeSettings } from "../../lib/boot";
import { Row, Section } from "../../ui/grouped";
import { Loading } from "../../ui/kit";
import { snack } from "../../ui/snack-store";

/**
 * Settings → Spaces (plan 382 §6), as the desktop's: Use Spaces; then the spaces in their order, each with its accounts
 * and its own page, and New Space. The space this phone is in is chosen on Mailboxes.
 */
export default function Spaces() {
  const router = useRouter();
  const boot = useBoot();
  const save = useChangeSettings();
  if (!boot) return <Loading label={t("settings.spaces.title")} />;
  const s = boot.settings;
  const spaces = s.spaces ?? [];
  const email = (id: number) => boot.accounts.find((a) => a.id === id)?.email;
  return (
    <>
      <Stack.Screen options={{ title: t("settings.spaces.title") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
        <Section note={t("settings.spaces.hint")}>
          <Row first label={t("settings.spaces.use")} accessory={{ kind: "switch", on: s.useSpaces, onChange: (useSpaces) => void save({ useSpaces }).then((ok) => ok || snack.error(t("mobile.settings.saveFailed"))) }} />
        </Section>
        {s.useSpaces && (
          <Section title={t("settings.spaces.title")} note={spaces.length ? t("settings.spaces.max", { max: SPACES_MAX }) : t("settings.spaces.none")}>
            {spaces.map((x, i) => {
              const here = x.accounts.map(email).filter((e): e is string => !!e);
              return <Row key={x.id} first={i === 0} label={x.name} lines={[{ text: here.length ? formatList(here) : t("settings.spaces.empty") }]} accessory={{ kind: "next" }} onPress={() => router.push({ pathname: "/settings/space", params: { id: x.id } } as Href)} />;
            })}
            {spaces.length < SPACES_MAX && <Row first={spaces.length === 0} label={t("settings.spaces.new")} tone="accent" onPress={() => router.push("/settings/new-space" as Href)} />}
          </Section>
        )}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({ page: { paddingBottom: 40 } });
