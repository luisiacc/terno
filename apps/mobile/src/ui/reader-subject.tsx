import { t } from "@terno/i18n";
import { useMemo, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { foldedSubject } from "../lib/subject-fold";
import { titleFont } from "../lib/title-font";
import { usePalette } from "../theme";

/**
 * Plan 436: the subject in the list row's type, its long references folded (`foldedSubject`: "(#PO-211…0331)"). Folded,
 * a tap shows it whole (VoiceOver: an action; it reads it whole either way) and it isn't selectable, since a selection
 * would copy the ellipsis (Codex's critique, 10); whole, a long press selects and copies it. `lead`: under the sender.
 * What VoiceOver and TalkBack meet is one heading around it, read whole, its unfolding an action there; the words inside
 * aren't met again (Astra's code review, 6). `serif`: a newsletter's title, over its byline (plan 440), in Newsreader
 * (plan 441; `titleFont`).
 */
export function Subject({ subject, inert, lead, serif = false }: { subject: string; inert: boolean; lead: boolean; serif?: boolean }) {
  const p = usePalette();
  const blank = subject.trim() === "";
  const text = blank ? t("common.noSubject") : subject;
  const { parts, folds } = useMemo(() => (blank ? { parts: [{ text }], folds: false } : foldedSubject(subject)), [blank, subject, text]);
  const title = useMemo(() => (serif ? titleFont(text) : null), [serif, text]);
  // the subject shown whole: another subject (the conversation's changed) starts folded again (Astra's code review, 10)
  const [whole, setWhole] = useState<string | null>(null);
  const folded = folds && whole !== subject;
  const unfold = folded && !inert ? () => setWhole(subject) : undefined;
  return (
    <View
      accessible
      accessibilityRole="header"
      accessibilityLabel={text}
      {...(unfold ? { accessibilityActions: [{ name: "activate", label: t("mobile.reader.unfoldSubject") }], onAccessibilityAction: unfold } : {})}
      style={serif ? styles.titleBox : [styles.box, lead && styles.under]}
    >
      <Text accessibilityElementsHidden importantForAccessibility="no-hide-descendants" onPress={unfold} selectable={!folded && !inert} style={[title?.style ?? styles.subject, { color: p.ink }]}>
        {parts.map((part, i) =>
          part.folded === undefined ? (
            part.text
          ) : (
            <Text key={i} style={[styles.reference, !title?.bundled && styles.referenceWeight, { color: p.byline }]}>
              {folded ? part.folded : part.text}
            </Text>
          ),
        )}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // the list row's subject (plan 427): the sender's size at the headline's weight
  box: { marginTop: 4, marginBottom: 14 },
  under: { marginTop: 12 },
  subject: { fontSize: 15, lineHeight: 20, letterSpacing: Platform.OS === "ios" ? -0.24 : 0, fontWeight: "600" },
  // plan 440: the title's box; its type is `titleFont`'s (plan 441)
  titleBox: { marginTop: 6, marginBottom: 12 },
  reference: { fontVariant: ["tabular-nums"] },
  // a lighter reference, where the type has weights to choose from (not the bundled one-face Newsreader: plan 441)
  referenceWeight: { fontWeight: "400" },
});
