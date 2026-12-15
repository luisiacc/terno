import type { ReplyAnswerOffer } from "@terno/core";
import { t } from "@terno/i18n";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { ReplyShown } from "../lib/ai-replies";
import { usePalette } from "../theme";
import { Icon } from "./icon";
import { ripple, showsPressed } from "./kit";

/**
 * Plan 462 §5: the reply answers, under the conversation's last message, as quiet chips: a hairline, the pen muted, no
 * card and no lead line (the list is named "Write a reply that says…"). A tap writes that reply in the composer; a reply
 * already written is one chip, Use the reply ready. Nothing while it's being prepared, and nothing while drafting (the
 * reader passes null then).
 */
export function ReaderAnswers({ reply, onAnswer }: { reply: ReplyShown; onAnswer: (answer: ReplyAnswerOffer | null) => void }) {
  if (reply?.phase !== "ready") return null;
  const { row } = reply;
  if (row.body) {
    return (
      <View style={styles.row}>
        <Chip label={t("mobile.replies.useReady")} hint={row.body.trim().slice(0, 160)} onPress={() => onAnswer(null)} />
      </View>
    );
  }
  if (row.answers.length === 0) return null;
  return (
    <View accessibilityRole="list" accessibilityLabel={t("replies.answersLead")} style={styles.row}>
      {row.answers.map((a) => (
        <Chip key={a.kind} label={a.label} onPress={() => onAnswer(a)} />
      ))}
    </View>
  );
}

function Chip({ label, hint, onPress }: { label: string; hint?: string; onPress: () => void }) {
  const p = usePalette();
  return (
    <Pressable
      {...ripple(p)}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => [styles.chip, { borderColor: p.hair, backgroundColor: showsPressed(pressed) ? p.fill : "transparent" }]}
    >
      <Icon name="pen" size={12} color={p.ink3} />
      <Text numberOfLines={1} style={[styles.text, { color: p.ink2 }]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 6, paddingBottom: 6 },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, height: 32, paddingHorizontal: 12, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, maxWidth: "100%" },
  text: { fontSize: 14.5, fontWeight: "500", flexShrink: 1 },
});
