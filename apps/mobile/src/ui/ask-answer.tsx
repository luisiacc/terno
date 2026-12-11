import { answerBlocks, boldParts, citationRuns, markedSentences, unlinkedClaims } from "@terno/client/ask-citations";
import { sourcesOf, type AskRunning } from "@terno/client/ask-session";
import { cleanAnswer, type AskTurn } from "@terno/core";
import { formatNumber, t } from "@terno/i18n";
import { Fragment } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { lookingSaid } from "../lib/ask";
import { usePalette } from "../theme";
import { AiCard } from "./ai-card";
import { FadeWords } from "./fade-words";
import { Pill } from "./kit";

/**
 * Plan 380 §6 (design 07): an answer on its Whisper card: its paragraphs and lists (the desktop's `answerBlocks`, bold
 * and nothing else of markdown), each citation a numbered mark that opens its source, a claim no source backs followed
 * by "no source" (the desktop's, Astra's review of steps 5 and 6, 2), and "Written with AI from N emails" under it. While
 * it streams, the words come in by the frame and fade in within the motion cap (`FadeWords`: none with Reduce Motion),
 * with Stop.
 */
export function AnswerCard({ turn, onCite }: { turn: AskTurn; onCite: (n: number) => void }) {
  const p = usePalette();
  const count = sourcesOf(turn).length;
  const marked = unlinkedClaims(turn);
  return (
    <AiCard within="edge">
      {answerBlocks(cleanAnswer(turn.answer ?? "")).map((block, i) =>
        block.kind === "p" ? (
          <Text key={i} style={[styles.p, i > 0 && styles.next, { color: p.ink }]}>
            <Sentences text={block.text} marked={marked} onCite={onCite} count={count} />
          </Text>
        ) : (
          <View key={i} style={i > 0 && styles.next}>
            {block.items.map((item, j) => (
              <View key={j} style={styles.item}>
                <Text style={[styles.p, styles.bullet, { color: p.ink2 }]}>{block.kind === "ol" ? `${formatNumber(j + 1)}.` : "•"}</Text>
                <Text style={[styles.p, styles.itemText, { color: p.ink }]}>
                  <Sentences text={item} marked={marked} onCite={onCite} count={count} />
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

/** a block's sentences, each claim no source backs followed by its "no source" mark (read as part of the text) */
function Sentences({ text, marked, onCite, count }: { text: string; marked: boolean; onCite: (n: number) => void; count: number }) {
  const p = usePalette();
  return (
    <>
      {markedSentences(text, marked).map((sentence, i) => {
        if (!sentence.unlinked) return <Runs key={i} text={sentence.text} onCite={onCite} count={count} />;
        const words = sentence.text.trimEnd();
        return (
          <Fragment key={i}>
            <Runs text={words} onCite={onCite} count={count} />
            {"\u00a0"}
            <Text style={[styles.unlinked, { color: p.ink2, backgroundColor: p.fill }]}>{` ${t("ask.unlinked.mark")} `}</Text>
            {sentence.text.slice(words.length)}
          </Fragment>
        );
      })}
    </>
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
  const text = running.text.replace(/\s*\[\d+\]/g, "");
  return (
    <AiCard within="edge">
      {text ? (
        // the one word fade (its steps keep their pace as words stream in, and Reduce Motion shows them at once): Astra's review, 15
        <FadeWords text={text} color={p.ink} style={styles.p} />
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
  p: { fontSize: 17, lineHeight: 25, letterSpacing: -0.41 },
  next: { marginTop: 10 },
  item: { flexDirection: "row", gap: 8 },
  bullet: { minWidth: 14 },
  itemText: { flex: 1 },
  bold: { fontWeight: "600" },
  cite: { fontSize: 12, fontWeight: "600" },
  unlinked: { fontSize: 13, fontWeight: "500" },
  prov: { marginTop: 12, fontSize: 13, lineHeight: 18 },
  looking: { flexDirection: "row", alignItems: "center", gap: 10 },
  lookingText: { fontSize: 15, lineHeight: 20 },
  stop: { flexDirection: "row", marginTop: 12 },
});
