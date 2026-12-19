import { linkParts, unlinkedClaims } from "@terno/client/ask-citations";
import { sourcesOf, type AskRunning } from "@terno/client/ask-session";
import { answerWithoutCitations, cleanAnswer, type AskTurn } from "@terno/core";
import { formatNumber, t } from "@terno/i18n";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Linking, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { lookingSaid, runningTrail } from "../lib/ask";
import { useCopied } from "../lib/copy";
import { answerPieces, LIVE_TICK_MS, liveBlocks, liveDone, liveMoving, livePieces, liveStep, liveText, revealsIn, type Live, type Reveal } from "../lib/live-answer";
import { metrics, usePalette } from "../theme";
import { Icon } from "./icon";
import { ripple, showsPressed } from "./kit";
import { useReduceMotion } from "./reduce-motion";
import { type } from "./type";

/**
 * Plan 438: an answer on the page itself, as a chat's (no card: only your question is a bubble), on the gutter. Its
 * paragraphs and lists (the desktop's `answerBlocks`, bold and nothing else of markdown), each citation a small accent
 * "[1]" that opens its source, then one quiet line: "N sources" (and "Stopped" before it, for an answer stopped part-way)
 * with Copy at its end, and under it, when claims aren't all linked, a single note instead of a mark after each (the
 * desktop keeps its marks: a pointer reads their tip).
 */
export function Answer({ turn, onCite }: { turn: AskTurn; onCite: (n: number) => void }) {
  const p = usePalette();
  const count = sourcesOf(turn).length;
  const unlinked = unlinkedClaims(turn);
  const text = cleanAnswer(turn.answer ?? "");
  const stopped = turn.status === "stopped";
  const { said, copy } = useCopied();
  // the copied haptic is the copy's own, once it's done (Astra's code review, 7)
  const copyAnswer = () => copy(answerWithoutCitations(text));
  return (
    <View style={styles.answer}>
      <Blocks text={text} selectable line={(words) => <Runs text={words} onCite={onCite} count={count} links={turn.checks.links} />} />
      <View style={styles.foot}>
        <Text style={[type.footnote, styles.footText, { color: p.snippet }]}>
          {stopped && t("mobile.ask.stoppedLine")}
          {stopped && count ? " · " : null}
          {count ? <Text style={styles.count}>{t("mobile.ask.sources", { count })}</Text> : null}
        </Text>
        {/* the whole answer, without its marks (a paragraph's own words: a long press, as any text): both councils */}
        {/* a word beside the glyph, in the secondary ink: a bare glyph in the count's grey went unseen (owner, 2026-12-14) */}
        {said ? (
          <View style={styles.copy}>
            <Icon name="check" size={14} color={p.ink2} />
            <Text accessibilityLiveRegion="polite" style={[type.footnote, styles.copyWord, { color: p.ink2 }]}>
              {said}
            </Text>
          </View>
        ) : (
          <Pressable {...ripple(p, "icon")} accessibilityRole="button" accessibilityLabel={t("mobile.ask.copyAnswer")} hitSlop={12} onPress={copyAnswer} style={({ pressed }) => [styles.copy, showsPressed(pressed) && styles.pressed]}>
            <Icon name="copy" size={14} color={p.ink2} />
            <Text style={[type.footnote, styles.copyWord, { color: p.ink2 }]}>{t("common.copy")}</Text>
          </Pressable>
        )}
      </View>
      {unlinked && <Text style={[type.footnote, styles.note, { color: p.ink2 }]}>{t(count ? "mobile.ask.unlinkedSome" : "mobile.ask.unlinkedNone")}</Text>}
    </View>
  );
}

/**
 * An answer's paragraphs and lists, finished or still streaming, in one layout: what streams is drawn as it will stand,
 * so nothing moves when it's done (both councils). `line` draws a paragraph's or an item's words, `at` where they start.
 */
function Blocks({ text, selectable, line }: { text: string; selectable?: boolean; line: (words: string, at: number) => ReactNode }) {
  const p = usePalette();
  return liveBlocks(text).map((block, i) =>
    block.kind === "p" ? (
      <Text key={i} selectable={selectable} style={[styles.p, i > 0 && styles.next, { color: p.ink }]}>
        {line(block.text, block.at)}
      </Text>
    ) : (
      <View key={i} style={i > 0 && styles.next}>
        {block.items.map((item, j) => (
          <View key={j} style={[styles.item, j > 0 && styles.nextItem]}>
            <Text style={[styles.p, styles.bullet, { color: p.ink2 }]}>{block.kind === "ol" ? `${formatNumber(j + 1)}.` : "•"}</Text>
            <Text selectable={selectable} style={[styles.p, styles.itemText, { color: p.ink }]}>
              {line(item.text, item.at)}
            </Text>
          </View>
        ))}
      </View>
    ),
  );
}

/** a paragraph's words, its bold, its web links (plan 499: those found in its mail) and its citation marks, each opening its source (`answerPieces`) */
function Runs({ text, onCite, count, links }: { text: string; onCite: (n: number) => void; count: number; links: readonly string[] | undefined }) {
  const p = usePalette();
  return answerPieces(text, count).map((piece, i) =>
    "cites" in piece ? (
      piece.cites.map((n) => (
        <Text key={`${i}:${n}`} accessibilityRole="link" accessibilityLabel={t("mobile.ask.source", { n })} onPress={() => onCite(n)} style={[styles.cite, { color: p.accent }]}>
          {`[${formatNumber(n)}]`}
        </Text>
      ))
    ) : (
      linkParts(piece.text, links).map((part, j) =>
        part.href ? (
          <Text key={`${i}:${j}`} accessibilityRole="link" onPress={() => void Linking.openURL(part.href!).catch(() => {})} style={[piece.bold && styles.bold, { color: p.accent }]}>
            {part.text}
          </Text>
        ) : piece.bold ? (
          <Text key={`${i}:${j}`} style={styles.bold}>
            {part.text}
          </Text>
        ) : (
          part.text
        ),
      )
    ),
  );
}

/**
 * What streams, where the answer will stand and as it will stand (its paragraphs, lists, bold and citation marks, which
 * open their sources once it's done), the words let out at an even pace and each step's faint at first (`live-answer`),
 * or, while none have come, what it's doing on the answer's first line: a task's step in the user's own words, its steps
 * done and what was chosen ticked above it (plan 448, the desktop's trail). Stop is the composer's.
 */
export function Working({ running }: { running: AskRunning }) {
  const p = usePalette();
  const reduced = useReduceMotion();
  const text = useMemo(() => liveText(running.text), [running.text]);
  const live = useLive(text, reduced);
  const shown = text.slice(0, live.shown);
  return (
    <View style={styles.answer}>
      {shown ? (
        <Blocks text={shown} line={(words, at) => <LiveLine words={words} at={at} reveals={revealsIn(live.reveals, at, words.length)} />} />
      ) : (
        <>
          <Trail lines={runningTrail(running)} />
          {/* the words first, on the gutter where the answer's start; the spinner after them (Astra's council) */}
          <View accessible accessibilityLiveRegion="polite" style={styles.looking}>
            <Text style={[type.subhead, styles.lookingText, { color: p.ink2 }]}>{lookingSaid(running)}</Text>
            {!reduced && <ActivityIndicator size="small" color={p.snippet} />}
          </View>
        </>
      )}
    </View>
  );
}

/** Plan 448: a task's steps done and what was chosen on the way, ticked, so each step reads as building on the last */
export function Trail({ lines }: { lines: readonly string[] }) {
  const p = usePalette();
  return lines.map((line, i) => (
    <View key={i} style={styles.trail}>
      <Icon name="check" size={14} color={p.snippet} />
      <Text numberOfLines={1} style={[type.subhead, styles.lookingText, { color: p.ink2 }]}>
        {line}
      </Text>
    </View>
  ));
}

/** a line of the streaming answer: a line done fading draws once, however long the answer streams under it */
const LiveLine = memo(function LiveLine({ words, at, reveals }: { words: string; at: number; reveals: readonly Reveal[] }) {
  const p = usePalette();
  return livePieces(words, at, reveals).map((piece, i) =>
    "cites" in piece ? (
      piece.cites.map((n) => (
        <Text key={`${i}:${n}`} style={[styles.cite, { color: p.accent }]}>
          {`[${formatNumber(n)}]`}
        </Text>
      ))
    ) : piece.bold || piece.ink ? (
      <Text key={i} style={[piece.bold && styles.bold, piece.ink ? { color: faint(p.ink, piece.ink) } : null]}>
        {piece.text}
      </Text>
    ) : (
      piece.text
    ),
  );
});

/**
 * The streamed text's pace: a step each LIVE_TICK_MS while words wait or fade, and none otherwise (idle means idle).
 * One already under way when it's first drawn shows what's there; Reduce Motion shows it all at once, and turned off
 * part-way, nothing already shown fades again.
 */
function useLive(text: string, reduced: boolean): Live {
  const [live, setLive] = useState(() => liveDone(text));
  const latest = useRef(text);
  useLayoutEffect(() => {
    latest.current = text;
  });
  // kept up with the text while Reduce Motion shows it all, so turning it off never takes back words shown (Astra's code review, 1)
  useEffect(() => {
    if (reduced) setLive(liveDone(text));
  }, [reduced, text]);
  const moving = !reduced && liveMoving(live, text);
  useEffect(() => {
    if (!moving) return;
    // the first step at once: words that come after a pause don't wait a step
    const step = () => setLive((l) => liveStep(l, latest.current));
    step();
    const timer = setInterval(step, LIVE_TICK_MS);
    return () => clearInterval(timer);
  }, [moving]);
  return reduced ? liveDone(text) : live;
}

/** the ink at an alpha (a #rrggbb color; any other is left as it is) */
const faint = (color: string, alpha: string): string => (/^#[0-9a-f]{6}$/i.test(color) ? `${color}${alpha}` : color);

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
  foot: { marginTop: 10, flexDirection: "row", alignItems: "center", gap: 12, minHeight: 20 },
  footText: { flex: 1 },
  count: { fontWeight: "600" },
  pressed: { opacity: 0.6 },
  copy: { flexDirection: "row", alignItems: "center", gap: 5 },
  copyWord: { fontWeight: "600" },
  note: { marginTop: 4 },
  looking: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 25 },
  lookingText: { flexShrink: 1 },
  // the check on the words' line, the line's words where the running line's start (Astra's council: the gutter)
  trail: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 25 },
});
