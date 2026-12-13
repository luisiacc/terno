import { legalPage, TERNO_LINKS } from "@terno/client/terno-links";
import { getLocale, t } from "@terno/i18n";
import * as Application from "expo-application";
import { type Href, Stack, useRouter } from "expo-router";
import { Linking, ScrollView, StyleSheet, Text, View } from "react-native";
import { usePalette } from "../../theme";
import { Row, Section } from "../../ui/grouped";
import { snack } from "../../ui/snack-store";
import { type } from "../../ui/type";

/** the pages, Terms and Privacy in the user's language where the site has them */
const links = () => [
  { key: "terms", label: t("mobile.settings.terms"), url: legalPage("terms", getLocale()) },
  { key: "privacy", label: t("mobile.settings.privacy"), url: legalPage("privacy", getLocale()) },
  { key: "license", label: t("about.license"), url: TERNO_LINKS.license },
  { key: "source", label: t("about.source"), url: TERNO_LINKS.source },
];

/** a page the system couldn't open says so, with its address (Astra's step 6 review, 8) */
const open = (url: string) => void Linking.openURL(url).catch(() => snack.error(t("mobile.settings.linkFailed", { url })));

/**
 * Settings → About Terno (plan 397 §6): the app's version and build as the system has them (what TestFlight shows), the
 * Terms, Privacy, License and Source pages (each opens in the browser only when tapped), and the line the desktop ends on;
 * then the bundled fonts' licences, read offline (plan 441).
 */
export default function About() {
  const p = usePalette();
  const router = useRouter();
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
          {links().map((l, i) => (
            <Row key={l.key} first={i === 0} label={l.label} accessory={{ kind: "open" }} hint={t("mobile.settings.inBrowser")} onPress={() => open(l.url)} />
          ))}
        </Section>
        <Section>
          <Row first label={t("mobile.settings.fonts")} accessory={{ kind: "next" }} onPress={() => router.push("/settings/fonts" as Href)} />
        </Section>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: 40 },
  head: { alignItems: "center", gap: 4, marginTop: 24 },
});
