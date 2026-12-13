import { t } from "@terno/i18n";
import { Stack } from "expo-router";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { FONT_NOTICES, noticeBlocks } from "../../lib/font-notices";
import { usePalette } from "../../theme";
import { Section } from "../../ui/grouped";
import { type } from "../../ui/type";

/**
 * Settings → About Terno → Fonts (plan 441): each font built into the app with its licence in full, read offline and
 * selectable, reflowed into paragraphs (`noticeBlocks`); what it's used for under it. The licences stay in English (legal text).
 */
export default function Fonts() {
  const p = usePalette();
  return (
    <>
      <Stack.Screen options={{ title: t("mobile.settings.fonts") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
        {FONT_NOTICES.map((f) => (
          <Section key={f.name} title={f.name} note={t(f.use)}>
            <View style={styles.text}>
              {noticeBlocks(f.license).map((b, i) => (
                <Text key={i} selectable style={[type.footnote, { color: p.ink }]}>
                  {b.heading ? <Text style={styles.heading}>{`${b.heading}\n`}</Text> : null}
                  {b.text}
                </Text>
              ))}
            </View>
          </Section>
        ))}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: 40 },
  text: { padding: 16, gap: 12 },
  heading: { fontWeight: "600" },
});
