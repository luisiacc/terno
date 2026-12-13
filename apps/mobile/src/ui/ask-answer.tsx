import { answerBlocks, boldParts, citationRuns, unlinkedClaims } from "@terno/client/ask-citations";
import { sourcesOf, type AskRunning } from "@terno/client/ask-session";
import { cleanAnswer, type AskTurn } from "@terno/core";
import { formatNumber, t } from "@terno/i18n";
import { Fragment } from "react";
import { ActivityIndicator, Platform, StyleSheet, Text, View } from "react-native";
import { lookingSaid } from "../lib/ask";
import { metrics, usePalette } from "../theme";
import { FadeWords } from "./fade-words";
import { useReduceMotion } from "./reduce-motion";
import { type } from "./type";

/**
 * Plan 438: an answer on the page itself, as a chat's (no card: only your question is a bubble), on the gutter. Its
 * paragraphs and lists (the desktop's `answerBlocks`, bold and nothing else of markdown), each citation a small accent
 * "[1]" that opens its source, then one quiet line: "Written with AI · N sources", and under it, when claims aren't all
 * linked, a single note instead of a mark after each (the desktop keeps its marks: a pointer reads their tip).
 */
export function Answer({ turn, onCite }: { turn: AskTurn; onCite: (n: number) => void }) {
  const p = usePalette();
  const count = sourcesOf(turn).length;
  const unlinked = unlinkedClaims(turn);
  return (
    <View style={styles.answer}>
      {answerBlocks(cleanAnswer(turn.answer ?? "")).map((block, i) =>
        block.kind === "p" ? (
          <Text key={i} selectable style={[styles.p, i > 0 && styles.next, { color: p.ink }]}>
            <Runs text={block.text} onCite={onCite} count={count} />
          </Text>
        ) : (
          <View key={i} style={i > 0 && styles.next}>
            {block.items.map((item, j) => (
              <View key={j} style={[styles.item, j > 0 && styles.nextItem]}>
                <Text style={[styles.p, styles.bullet, { color: p.ink2 }]}>{block.kind === "ol" ? `${formatNumber(j + 1)}.` : "•"}</Text>
                <Text selectable style={[styles.p, styles.itemText, { color: p.ink }]}>
                  <Runs text={item} onCite={onCite} count={count} />
                </Text>
              </View>
            ))}
          </View>
        ),
      )}
      <Text style={[type.footnote, styles.prov, { color: p.snippet }]}>
        {t("ai.provenance.label")}
        {count ? (
          <>
            {" · "}
            <Text style={styles.count}>{t("mobile.ask.sources", { count })}</Text>
          </>
        ) : null}
      </Text>
      {unlinked && <Text style={[type.footnote, styles.note, { color: p.ink2 }]}>{t(count ? "mobile.ask.unlinkedSome" : "mobile.ask.unlinkedNone")}</Text>}
    </View>
  );
}

/** a paragraph's words, its bold and its citation marks (a mark with no source, from a model's slip, is left out) */
function Runs({ text, onCite, count }: { text: string; onCite: (n: number) => void; count: number }) {
  const p = usePalette();
  return (
    <>
      {citationRuns(text).map((run, i) => {
        if ("text" in run) return <Bold key={i} text={run.text} />;
        const cites = run.cites.filter((n) => n >= 1 && n <= count);
        return (
          <Fragment key={i}>
            <Bold text={run.lead.trimEnd()} />
            {/* held to the word before it by a narrow no-break space, the marks together: "£26.16 [1][2]." (Neon's review) */}
            {cites.length ? "\u202f" : run.lead.slice(run.lead.trimEnd().length)}
            {cites.map((n) => (
              <Text key={n} accessibilityRole="link" accessibilityLabel={t("mobile.ask.source", { n })} onPress={() => onCite(n)} style={[styles.cite, { color: p.accent }]}>
                {`[${formatNumber(n)}]`}
              </Text>
            ))}
            {run.trail}
          </Fragment>
        );
      })}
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

/**
 * What streams, where the answer will stand: the words so far in the answer's own type (citation marks left out until
 * it's done, so nothing rewraps but them), or, while none have come, what it's doing on the answer's first line. Stop is
 * the composer's.
 */
export function Working({ running }: { running: AskRunning }) {
  const p = usePalette();
  const reduced = useReduceMotion();
  // nor bold's stars, which only the finished answer reads (Neon's review)
  const text = running.text.replace(/\s*\[\d+\]/g, "").replace(/\*\*/g, "");
  return (
    <View style={styles.answer}>
      {text ? (
        // the one word fade (its steps keep their pace as words stream in, and Reduce Motion shows them at once): Astra's review, 15
        <FadeWords text={text} color={p.ink} style={styles.p} />
      ) : (
        <View accessible accessibilityLiveRegion="polite" style={styles.looking}>
          {!reduced && <ActivityIndicator size="small" color={p.snippet} />}
          <Text style={[type.subhead, { color: p.ink2 }]}>{lookingSaid(running)}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  answer: { paddingHorizontal: metrics.gutter, paddingTop: 16 },
  // SF's reading measure; Roboto's own spacing at 24 (Neon's review)
  p: Platform.select({ ios: { fontSize: 17, lineHeight: 25, letterSpacing: -0.43 }, default: { fontSize: 17, lineHeight: 24 } }),
  next: { marginTop: 10 },
  item: { flexDirection: "row" },
  nextItem: { marginTop: 6 },
  bullet: { width: 22 },
  itemText: { flex: 1 },
  bold: { fontWeight: "600" },
  cite: { fontSize: 13, fontWeight: "600" },
  prov: { marginTop: 10 },
  count: { fontWeight: "600" },
  note: { marginTop: 4 },
  looking: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 25 },
});
