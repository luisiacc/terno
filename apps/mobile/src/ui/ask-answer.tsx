import { answerBlocks, boldParts, citationRuns } from "@terno/client/ask-citations";
import { sourcesOf, type AskRunning } from "@terno/client/ask-session";
import type { AskTurn } from "@terno/core";
import { formatNumber, t } from "@terno/i18n";
import { Fragment } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { lookingSaid } from "../lib/ask";
import { useFadeTail } from "../lib/use-ask";
import { usePalette } from "../theme";
import { AiCard } from "./ai-card";
import { Pill } from "./kit";

/**
 * Plan 380 §6 (design 07): an answer on its Whisper card: its paragraphs and lists (the desktop's `answerBlocks`, bold
 * and nothing else of markdown), each citation a numbered mark that opens its source, and "Written with AI from N
 * emails" under it. While it streams, the words come in by the frame and fade in within the motion cap (none with Reduce
 * Motion), with Stop.
 */
export function AnswerCard({ turn, onCite }: { turn: AskTurn; onCite: (n: number) => void }) {
  const p = usePalette();
  const count = sourcesOf(turn).length;
  return (
    <AiCard style={styles.card}>
      {answerBlocks(turn.answer ?? "").map((block, i) =>
        block.kind === "p" ? (
          <Text key={i} style={[styles.p, i > 0 && styles.next, { color: p.ink }]}>
            <Runs text={block.text} onCite={onCite} count={count} />
          </Text>
        ) : (
          <View key={i} style={i > 0 && styles.next}>
            {block.items.map((item, j) => (
              <View key={j} style={styles.item}>
                <Text style={[styles.p, styles.bullet, { color: p.ink2 }]}>{block.kind === "ol" ? `${formatNumber(j + 1)}.` : "•"}</Text>
                <Text style={[styles.p, styles.itemText, { color: p.ink }]}>
                  <Runs text={item} onCite={onCite} count={count} />
                </Text>
              </View>
            ))}
          </View>
        ),
      )}
      <Text style={[styles.prov, { color: p.ink2 }]}>{count ? t("mobile.ask.writtenFrom", { count }) : t("ai.provenance.label")}</Text>
    </AiCard>
  );
}

/** a paragraph's words, its bold and its citation marks (a mark with no source, from a model's slip, is left out) */
function Runs({ text, onCite, count }: { text: string; onCite: (n: number) => void; count: number }) {
  const p = usePalette();
  return (
    <>
      {citationRuns(text).map((run, i) =>
        "text" in run ? (
          <Bold key={i} text={run.text} />
        ) : (
          <Fragment key={i}>
            <Bold text={run.lead} />
            {run.cites
              .filter((n) => n >= 1 && n <= count)
              .map((n) => (
                <Text key={n} accessibilityRole="link" accessibilityLabel={t("mobile.ask.source", { n })} onPress={() => onCite(n)} style={[styles.cite, { color: p.accent, backgroundColor: `${p.accent}24` }]}>
                  {` ${formatNumber(n)} `}
                </Text>
              ))}
            {run.trail}
          </Fragment>
        ),
      )}
    </>
  );
}

function Bold({ text }: { text: string }) {
  return (
    <>
      {boldParts(text).map((part, i) =>
        part.bold ? (
          <Text key={i} style={styles.bold}>
            {part.text}
          </Text>
        ) : (
          part.text
        ),
      )}
    </>
  );
}

/** what streams: the words so far (citation marks left out until it's done), or what it's doing while none have come */
export function RunningCard({ running, onStop }: { running: AskRunning; onStop: () => void }) {
  const p = usePalette();
  const reduced = useReducedMotion();
  const text = running.text.replace(/\s*\[\d+\]/g, "");
  const { settled, fresh, alpha } = useFadeTail(text, reduced);
  const fade = Math.round(alpha * 255)
    .toString(16)
    .padStart(2, "0");
  return (
    <AiCard style={styles.card}>
      {text ? (
        <Text style={[styles.p, { color: p.ink }]}>
          {settled}
          {fresh ? <Text style={{ color: `${p.ink}${fade}` }}>{fresh}</Text> : null}
        </Text>
      ) : (
        <View accessible accessibilityLiveRegion="polite" style={styles.looking}>
          <ActivityIndicator size="small" />
          <Text style={[styles.lookingText, { color: p.ink2 }]}>{lookingSaid(running)}</Text>
        </View>
      )}
      <View style={styles.stop}>
        <Pill label={t("ask.stop")} onPress={onStop} />
      </View>
    </AiCard>
  );
}

const styles = StyleSheet.create({
  card: { marginHorizontal: 16 },
  p: { fontSize: 17, lineHeight: 25, letterSpacing: -0.41 },
  next: { marginTop: 10 },
  item: { flexDirection: "row", gap: 8 },
  bullet: { minWidth: 14 },
  itemText: { flex: 1 },
  bold: { fontWeight: "600" },
  cite: { fontSize: 12, fontWeight: "600" },
  prov: { marginTop: 12, fontSize: 13, lineHeight: 18 },
  looking: { flexDirection: "row", alignItems: "center", gap: 10 },
  lookingText: { fontSize: 15, lineHeight: 20 },
  stop: { flexDirection: "row", marginTop: 12 },
});
