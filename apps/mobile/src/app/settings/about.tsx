import { TERNO_LINKS } from "@terno/client/terno-links";
import { t } from "@terno/i18n";
import * as Application from "expo-application";
import { Stack } from "expo-router";
import { Linking, ScrollView, StyleSheet, Text, View } from "react-native";
import { usePalette } from "../../theme";
import { Row, Section } from "../../ui/grouped";
import { type } from "../../ui/type";

const LINKS = [
  { key: "terms", label: () => t("mobile.settings.terms"), url: TERNO_LINKS.terms },
  { key: "privacy", label: () => t("mobile.settings.privacy"), url: TERNO_LINKS.privacy },
  { key: "license", label: () => t("about.license"), url: TERNO_LINKS.license },
  { key: "source", label: () => t("about.source"), url: TERNO_LINKS.source },
] as const;

/**
 * Settings → About Terno (plan 377 §6): the app's version and build as the system has them (what TestFlight shows), the
 * Terms, Privacy, License and Source pages (each opens in the browser only when tapped), and the line the desktop ends on.
 */
export default function About() {
  const p = usePalette();
  const version = Application.nativeApplicationVersion ?? "0.0.0";
  const build = Application.nativeBuildVersion ?? "0";
  return (
    <>
      <Stack.Screen options={{ title: t("mobile.settings.about") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
        <View style={styles.head} accessible>
          <Text style={[type.title, { color: p.ink }]}>Terno</Text>
          <Text selectable style={[type.subhead, { color: p.ink2 }]}>
            {t("mobile.settings.version", { version, build })}
          </Text>
        </View>
        <Section note={t("about.legal", { year: String(new Date().getFullYear()) })}>
          {LINKS.map((l, i) => (
            <Row key={l.key} first={i === 0} label={l.label()} accessory={{ kind: "open" }} hint={t("mobile.settings.inBrowser")} onPress={() => void Linking.openURL(l.url).catch(() => {})} />
          ))}
        </Section>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: 40 },
  head: { alignItems: "center", gap: 4, marginTop: 24 },
});
