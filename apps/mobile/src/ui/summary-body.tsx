import { asksOfReader, dueWords, newFirst, summaryLines } from "@terno/client/summary-rows";
import type { AiSummary, AiSummaryItem } from "@terno/core";
import { t } from "@terno/i18n";
import { StyleSheet, Text, View } from "react-native";
import { usePalette } from "../theme";
import { FadeWords } from "./fade-words";

/** where a marker hangs: in the card's padding (12), so the words keep the sentence's edge, as the desktop's do */
const MARK_AT = -11;

/**
 * Plan 478 §10 (Fable: before prompt 12 leaves a day to its row alone): the summary's words and its rows, as the desktop
 * draws them (plan 476). A digest's lines and two or more rows each hang a marker; no kind before a row (said to
 * VoiceOver), the reader's asks in medium, "Waiting on" the one lead-in, the day muted after the words. No Reply and no
 * source: the reader's own bar replies, and the message is below. `messages`: the conversation's order, so with a
 * since its rows come first (plan 279), as on the desktop. `still` (plan 386's preview): words already there, no fade.
 */
export function SummaryBody({ summary, messages = [], still = false }: { summary: AiSummary; messages?: readonly { id: number }[]; still?: boolean }) {
  const p = usePalette();
  const lines = summaryLines(summary.summary);
  const rows = newFirst(summary.items, messages, summary.since?.from ?? null);
  const marked = rows.length >= 2;
  return (
    <View style={styles.body}>
      {lines.length > 1 ? (
        lines.map((line, i) => (
          <View key={i} style={styles.marked} testID="summary-line">
            <Mark color={p.ink3} />
            <Text selectable style={[styles.text, { color: p.ink }]}>
              {line}
            </Text>
          </View>
        ))
      ) : still ? (
        <Text style={[styles.text, { color: p.ink }]}>{summary.summary}</Text>
      ) : (
        <FadeWords selectable text={summary.summary} color={p.ink} style={styles.text} />
      )}
      {rows.length > 0 && (
        <View style={styles.rows}>
          {rows.map((item) => (
            <Row key={`${item.messageId}:${item.kind}:${item.text}:${item.due ?? ""}`} item={item} marked={marked} />
          ))}
        </View>
      )}
    </View>
  );
}

function Row({ item, marked }: { item: AiSummaryItem; marked: boolean }) {
  const p = usePalette();
  const due = dueWords(item);
  const kind = t(`summary.kind.${item.kind}`);
  // read as one: its kind first, which the eye gets from the words (a question ends in "?", a to-do starts with a verb)
  const spoken = `${kind}: ${item.text}${due ? `, ${due}` : ""}`;
  return (
    <View style={styles.marked} testID="summary-row" accessible accessibilityLabel={spoken}>
      {marked && <Mark color={p.ink3} />}
      <Text selectable style={[styles.row, { color: p.ink }]}>
        {item.kind === "waiting" && <Text style={{ color: p.ink2 }}>{`${kind} `}</Text>}
        <Text style={asksOfReader(item.kind) ? styles.asks : undefined}>{item.text}</Text>
        {due && <Text style={{ color: p.ink2 }}>{` · ${due}`}</Text>}
      </Text>
    </View>
  );
}

function Mark({ color }: { color: string }) {
  return (
    <Text aria-hidden importantForAccessibility="no" style={[styles.mark, { color }]}>
      •
    </Text>
  );
}

const styles = StyleSheet.create({
  body: { gap: 8 },
  text: { fontSize: 15.5, lineHeight: 21.5, letterSpacing: -0.28 },
  rows: { gap: 6 },
  marked: { position: "relative" },
  mark: { position: "absolute", left: MARK_AT, fontSize: 15.5, lineHeight: 21.5 },
  row: { fontSize: 15, lineHeight: 20.5, letterSpacing: -0.24 },
  asks: { fontWeight: "500" },
});
