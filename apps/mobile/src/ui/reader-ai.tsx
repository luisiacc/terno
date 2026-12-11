import { draftingOffered, repliesOffered, summariesOffered } from "@terno/client/ai-offer";
import { summarizable, nextShownUnread, summarySources, type ShownUnread } from "@terno/client/summaries";
import { resolveSignature } from "@terno/client/signature-choice";
import type { ReplyAnswerOffer, ThreadDetail } from "@terno/core";
import type { Draft } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AccessibilityInfo, ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useClient } from "../client-context";
import { ReplyCard, type ReplyShown } from "../lib/ai-replies";
import { SummaryCard, type SummaryShown } from "../lib/ai-summary";
import { useBoot } from "../lib/boot";
import { composer } from "../lib/composer";
import { landReply } from "../lib/reply-land";
import { usePalette } from "../theme";
import { FadeWords } from "./fade-words";
import { AiCard } from "./ai-card";
import { Icon } from "./icon";
import { Pill, ripple, showsPressed } from "./kit";
import { snack } from "./snack-store";
import { type } from "./type";

/** What the reader's toolbar tells the card: Reply opened by hand */
export interface ReaderAiHandle {
  composing: () => void;
}

const NOTHING: SummaryShown = { kind: "nothing" };
const uuid = () => globalThis.crypto.randomUUID();

/**
 * Plan 380 §4 (design 04): the conversation's AI card, under its subject. Asked only while the reader is open and in
 * focus (never a preview): the summary where `summariesOffered` lets it, and the reply answers where `repliesOffered` does,
 * on one Whisper card. `handle` gets what the toolbar needs of it. `drafts`: the conversation's, null until they're read
 * (nothing is prepared before: one may be there).
 */
export function ReaderAi({ detail, drafts, handle }: { detail: ThreadDetail; drafts: readonly Draft[] | null; handle: { current: ReaderAiHandle | null } }) {
  const client = useClient();
  const boot = useBoot();
  const thread = detail.thread;
  const offer = { devAi: boot?.devAi ?? null, settings: boot?.settings ?? null, accounts: boot?.accounts ?? [] };
  const summaries = summariesOffered(offer, thread.accountId) && summarizable(thread);
  const replies = repliesOffered(offer, thread.accountId);
  // plan 279: where the showing's unread mail began, from its first drawing (the reader marks it read as it opens)
  const since = useRef<ShownUnread | undefined>(undefined);
  const drawn = useRef<number | null>(null);
  useEffect(() => {
    since.current = nextShownUnread(since.current, detail.messages, drawn.current !== thread.id);
    drawn.current = thread.id;
  }, [detail.messages, thread.id]);
  const [cards, setCards] = useState<{ summary: SummaryCard | null; reply: ReplyCard | null } | null>(null);
  useFocusEffect(
    useCallback(() => {
      const made = { summary: summaries ? new SummaryCard(client, thread.id, { uuid, since: () => since.current?.id }) : null, reply: replies ? new ReplyCard(client, thread.id) : null };
      setCards(made);
      handle.current = { composing: () => made.reply?.composing() };
      return () => {
        made.summary?.close();
        made.reply?.close();
        handle.current = null;
        setCards(null);
      };
    }, [client, thread.id, summaries, replies, handle]),
  );
  const sources = summarySources(detail.messages);
  useEffect(() => {
    if (!cards?.summary) return;
    cards.summary.open(sources);
    cards.summary.changed(sources);
  }, [cards, sources]);
  const mine = (boot?.accounts ?? []).map((a) => a.email);
  const open = composer.current();
  // the composer's own draft isn't one beside it: a reply taken back to nothing there brings the card back
  const drafted = drafts === null ? null : drafts.some((d) => d.id !== open?.session.stored?.id);
  const composing = open?.session.fields.threadId === thread.id;
  useEffect(() => {
    cards?.reply?.shows(detail, { offered: replies, preview: false, drafted, composing, mine });
  });
  const summary = useCard(cards?.summary ?? null, NOTHING);
  const reply = useCard(cards?.reply ?? null, null);
  // plan 188: a summary that was being written and is ready says so, once (never its words as they come)
  const was = useRef(summary.kind);
  useEffect(() => {
    if (summary.kind === "ready" && was.current === "writing") AccessibilityInfo.announceForAccessibility(t("summary.ready"));
    was.current = summary.kind;
  }, [summary.kind]);
  if (summary.kind === "nothing" && !reply) return null;
  const land = (answer: ReplyAnswerOffer | null) => {
    if (!cards?.reply) return;
    const accounts = boot?.accounts ?? [];
    void landReply({
      rpc: client,
      card: cards.reply,
      detail,
      accounts,
      answer,
      now: (fields) => ({ offered: draftingOffered(offer, fields.accountId), signature: resolveSignature(fields, accounts, boot?.signatures ?? null)?.text ?? null }),
      stale: () => snack.error(t("mobile.replies.stale")),
      changed: () => snack.error(t("mobile.replies.changed")),
    });
  };
  return <AiCardView summary={summary} reply={reply} onRetry={() => cards?.summary?.retry()} onAnswer={land} />;
}

function useCard<S>(card: { state: S; subscribe: (l: () => void) => () => void } | null, none: S): S {
  return useSyncExternalStore(
    useCallback((l: () => void) => card?.subscribe(l) ?? (() => {}), [card]),
    () => card?.state ?? none,
  );
}

/** The card from what it shows alone: the summary's part, then the reply's; `still` (plan 386's preview): words already there */
export function AiCardView({ summary, reply, onRetry, onAnswer, still = false }: { summary: SummaryShown; reply: ReplyShown; onRetry: () => void; onAnswer: (answer: ReplyAnswerOffer | null) => void; still?: boolean }) {
  const p = usePalette();
  const answers = reply?.phase === "ready" && !reply.row.body ? reply.row.answers : [];
  const written = reply?.phase === "ready" && reply.row.body ? reply.row.body : null;
  return (
    <View style={styles.wrap}>
      <AiCard>
        {summary.kind !== "nothing" ? (
          <>
            <View style={styles.head}>
              <Text accessibilityRole="header" style={[type.footnote, styles.title, { color: p.ink2 }]}>
                {t("summary.label")}
              </Text>
              {summary.kind === "ready" ? <Text style={[type.caption, { color: p.ink2 }]}>{t("ai.provenance.label")}</Text> : null}
            </View>
            {summary.kind === "ready" ? (
              still ? (
                <Text style={[styles.text, { color: p.ink }]}>{summary.summary.summary}</Text>
              ) : (
                <FadeWords selectable text={summary.summary.summary} color={p.ink} style={styles.text} />
              )
            ) : summary.kind === "writing" ? (
              <View accessibilityLiveRegion="polite" style={styles.line}>
                <Text style={[type.subhead, { color: p.ink2 }]}>{t("summary.running")}</Text>
                <ActivityIndicator size="small" />
              </View>
            ) : (
              <View style={styles.failed}>
                <Text accessibilityRole="alert" style={[type.subhead, { color: p.ink2 }]}>
                  {summary.message}
                </Text>
                <Pill label={t("summary.tryAgain")} onPress={onRetry} />
              </View>
            )}
          </>
        ) : null}
        {reply?.phase === "writing" ? (
          <View accessibilityLiveRegion="polite" style={[styles.line, summary.kind !== "nothing" && styles.after]}>
            <Text style={[type.footnote, { color: p.ink2 }]}>{t("replies.writing")}</Text>
            <ActivityIndicator size="small" />
          </View>
        ) : null}
        {answers.length > 0 ? (
          <>
            <Text nativeID="reply-lead" style={[type.footnote, summary.kind !== "nothing" && styles.after, { color: p.ink2 }]}>
              {t("replies.answersLead")}
            </Text>
            <View accessibilityRole="list" accessibilityLabel={t("replies.answersLead")} style={styles.answers}>
              {answers.map((a) => (
                <Answer key={a.kind} label={a.label} onPress={() => onAnswer(a)} />
              ))}
            </View>
          </>
        ) : null}
        {written !== null ? (
          <View style={[styles.written, summary.kind !== "nothing" && styles.after]}>
            <Text accessibilityRole="header" style={[type.footnote, styles.title, { color: p.ink2 }]}>
              {t("replies.title")}
            </Text>
            <Text numberOfLines={4} style={[type.subhead, { color: p.inkRead }]}>
              {written}
            </Text>
            <View style={styles.answers}>
              <Answer label={t("replies.use")} onPress={() => onAnswer(null)} />
            </View>
          </View>
        ) : null}
      </AiCard>
    </View>
  );
}

/** a pill on the card: it finishes "Write a reply that says…" (or Use) */
function Answer({ label, onPress }: { label: string; onPress: () => void }) {
  const p = usePalette();
  return (
    <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={4} style={({ pressed }) => [styles.answer, { backgroundColor: showsPressed(pressed) ? p.fill : p.aiPill, borderColor: p.hair }]}>
      <Icon name="pen" size={13} color={p.ink2} />
      <Text numberOfLines={1} style={[styles.answerText, { color: p.ink }]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingBottom: 8 },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 4 },
  title: { fontWeight: "600" },
  text: { fontSize: 15.5, lineHeight: 21.5, letterSpacing: -0.28 },
  line: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 22 },
  failed: { gap: 10, alignItems: "flex-start" },
  after: { marginTop: 11 },
  answers: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 },
  answer: { flexDirection: "row", alignItems: "center", gap: 6, height: 34, paddingHorizontal: 12, borderRadius: 17, borderWidth: StyleSheet.hairlineWidth, maxWidth: "100%" },
  answerText: { fontSize: 14.5, fontWeight: "500", flexShrink: 1 },
  written: { gap: 4 },
});
