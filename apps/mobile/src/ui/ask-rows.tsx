import { initials, listDate } from "@terno/client/format";
import type { AskChoiceOption, AskSourceRef, AskSourceView } from "@terno/core";
import { formatNumber, t } from "@terno/i18n";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { wroteDay } from "../lib/ask";
import { useBoot } from "../lib/boot";
import { useDay } from "../lib/use-day";
import { markOf, metrics, usePalette } from "../theme";
import { Avatar, colorOf } from "./avatar";
import { ripple, showsPressed } from "./kit";
import { type } from "./type";

/**
 * Ask's parts beside the answer (ask-answer.tsx): your question's bubble, a source, a choice's option, and the field's
 * shape. The Ask page's, and the onboarding's film of it (plan 497), so the film shows the real ones.
 */

/** your question, as a message: on the right, fitted to its words (Astra, plan 438) */
export function QuestionBubble({ text, selectable = false }: { text: string; selectable?: boolean }) {
  const p = usePalette();
  return (
    <View style={styles.question}>
      <View style={[styles.bubble, { backgroundColor: p.fill }]}>
        <Text selectable={selectable} style={[type.body, { color: p.ink }]}>
          {text}
        </Text>
      </View>
    </View>
  );
}

/**
 * Plan 448: one of a choice's options, in the source rows' shape (no dividers, 48 pt at least): a person with their tinted
 * face and address; an account with its diamond, its address and when it last wrote to them; an email with its subject
 * and day over who wrote it and its opening words. A tap answers the choice.
 */
export function OptionRow({ option: o, of, onPress }: { option: AskChoiceOption; of: "person" | "from" | "source"; onPress: () => void }) {
  const p = usePalette();
  const boot = useBoot();
  const day = useDay();
  const account = o.accountId === undefined ? undefined : boot?.accounts.find((a) => a.id === o.accountId);
  const when = o.at !== undefined ? listDate(o.at, day) : o.wrote !== undefined ? t("ask.task.choice.wrote", { day: wroteDay(o.wrote) }) : null;
  const under = of === "source" ? [o.detail, o.snippet].filter(Boolean).join(" · ") : o.detail !== o.title ? o.detail : "";
  return (
    <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={[o.title, under, when].filter(Boolean).join(", ")} onPress={onPress} style={({ pressed }) => [styles.source, { backgroundColor: showsPressed(pressed) ? p.fill : p.bg }]}>
      {of === "person" ? (
        <Avatar initials={initials(o.title || o.detail)} color={colorOf(o.detail || o.title)} size={32} />
      ) : of === "from" ? (
        <View style={styles.mark}>
          <View style={[styles.diamond, { backgroundColor: markOf(p, account?.color) }]} />
        </View>
      ) : null}
      <View style={styles.sourceMain}>
        <View style={styles.l1}>
          <Text numberOfLines={1} style={[type.subhead, styles.from, { color: p.ink }]}>
            {o.title}
          </Text>
          {o.at !== undefined && when ? <Text style={[type.footnote, { color: p.snippet }]}>{when}</Text> : null}
        </View>
        {under || (o.wrote !== undefined && when) ? (
          <Text numberOfLines={1} style={[type.subhead, { color: p.ink2 }]}>
            {[under, o.at === undefined ? when : null].filter(Boolean).join(" · ")}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

/**
 * A source as a quiet mail row: its number as the answer cites it, in a small round tile, then who and when over the
 * subject (Neon's review: the number, not a face, ties it to its "[1]"; no dividers, as the Inbox since plan 427).
 */
export function SourceRow({ source, n, view, first, onPress }: { source: AskSourceRef; n: number; view: AskSourceView | undefined; first: boolean; onPress: () => void }) {
  const p = usePalette();
  const day = useDay();
  const from = source.fromName || source.fromEmail;
  const gone = view?.state === "gone";
  const where = gone ? t("ask.source.gone") : view?.state === "spam" ? t("ask.source.spam") : view?.state === "trash" ? t("ask.source.trash") : null;
  const subject = source.subject || t("common.noSubject");
  const date = listDate(source.date, day);
  return (
    <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={[t("mobile.ask.source", { n }), from, date, subject, where].filter(Boolean).join(", ")} accessibilityState={{ disabled: gone }} disabled={gone} onPress={onPress} style={({ pressed }) => [styles.source, first && styles.firstSource, { backgroundColor: showsPressed(pressed) ? p.fill : p.bg }]}>
      <View style={[styles.n, { backgroundColor: p.pill }]}>
        <Text style={[styles.nText, { color: gone ? p.ink2 : p.accent }]} allowFontScaling={false}>
          {formatNumber(n)}
        </Text>
      </View>
      <View style={styles.sourceMain}>
        <View style={styles.l1}>
          <Text numberOfLines={1} style={[type.subhead, styles.from, { color: gone ? p.ink2 : p.ink }]}>
            {from}
          </Text>
          <Text style={[type.footnote, { color: p.snippet }]}>{date}</Text>
        </View>
        <Text numberOfLines={1} style={[type.subhead, { color: p.ink2 }]}>
          {where ?? subject}
        </Text>
      </View>
    </Pressable>
  );
}

/** the field's own padding, top and bottom: 44 pt with one line */
export const FIELD_PAD = 11;

/** the field: concentric, a 32 pt button 6 pt inside a 44 pt pill, one hairline rim (Neon's review) */
export const askField = StyleSheet.create({
  box: { flexDirection: "row", alignItems: "flex-end", minHeight: 44, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth },
  field: { flex: 1, paddingLeft: 16, paddingRight: 8, paddingTop: FIELD_PAD, paddingBottom: FIELD_PAD },
  send: { width: 32, height: 32, borderRadius: 16, margin: 6, alignItems: "center", justifyContent: "center" },
});

const styles = StyleSheet.create({
  question: { paddingHorizontal: metrics.gutter, alignItems: "flex-end" },
  bubble: { maxWidth: "80%", borderRadius: 20, paddingHorizontal: 16, paddingVertical: 10 },
  source: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, paddingVertical: 6, paddingHorizontal: metrics.gutter },
  firstSource: { marginTop: 8 },
  // a diamond in a face's box, so the names start where a face's row's do
  mark: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  diamond: { width: 9, height: 9, borderRadius: 1.5, transform: [{ rotate: "45deg" }] },
  n: { width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  nText: { fontSize: 12, fontWeight: "600" },
  sourceMain: { flex: 1, minWidth: 0 },
  l1: { flexDirection: "row", alignItems: "baseline", gap: 6 },
  from: { flex: 1, fontWeight: "600" },
});
