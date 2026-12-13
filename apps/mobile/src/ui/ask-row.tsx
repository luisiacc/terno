import { t } from "@terno/i18n";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { usePalette } from "../theme";
import { AskIcon } from "./ask-icon";
import { Icon } from "./icon";
import { type } from "./type";
import { ripple, showsPressed } from "./kit";

/**
 * Plan 380 §6 (design 06): Search's "Ask your mail" row, over the results: the field's words as the question, asked as
 * it's pressed; with nothing typed, the way to Ask's own page. On the tint, as the design's.
 */
export function AskRow({ question, onPress }: { question: string; onPress: () => void }) {
  const p = usePalette();
  const title = t("ai.ask.title");
  return (
    <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={question ? `${title}: ${question}` : title} onPress={onPress} style={({ pressed }) => [styles.row, { backgroundColor: showsPressed(pressed) ? p.hair : p.fill }]}>
      <View style={styles.icon}>
        <AskIcon size={24} color={p.ink2} />
      </View>
      <View style={styles.words}>
        <Text numberOfLines={2} style={[type.body, styles.question, { color: p.ink }]}>
          {question || title}
        </Text>
        {question ? <Text style={[type.footnote, { color: p.ink2 }]}>{title}</Text> : null}
      </View>
      <Icon name="next" size={14} color={p.ink3} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12, marginHorizontal: 16, marginTop: 4, marginBottom: 8, paddingVertical: 14, paddingLeft: 4, paddingRight: 16, borderRadius: 22 },
  icon: { width: 40, alignItems: "center" },
  words: { flex: 1 },
  question: { fontWeight: "500" },
});
