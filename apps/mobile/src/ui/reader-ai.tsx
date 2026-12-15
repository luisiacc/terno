import { draftingOffered, repliesOffered, summariesOffered } from "@terno/client/ai-offer";
import { summarizable, nextShownUnread, summarySources, type ShownUnread } from "@terno/client/summaries";
import { resolveSignature } from "@terno/client/signature-choice";
import type { ReplyAnswerOffer, ThreadDetail } from "@terno/core";
import type { Draft } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AccessibilityInfo, ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { useClient } from "../client-context";
import { answersShown, ReplyCard, type ReplyShown } from "../lib/ai-replies";
import { SummaryCard, type SummaryShown } from "../lib/ai-summary";
import { useBoot } from "../lib/boot";
import { composer } from "../lib/composer";
import { landReply } from "../lib/reply-land";
import { usePalette } from "../theme";
import { FadeWords } from "./fade-words";
import { AiCard } from "./ai-card";
import { Pill } from "./kit";
import { snack } from "./snack-store";
import { type } from "./type";

/** What the reader's toolbar tells the card: Reply opened by hand */
export interface ReaderAiHandle {
  composing: () => void;
}

const NOTHING: SummaryShown = { kind: "nothing" };
const uuid = () => globalThis.crypto.randomUUID();

/** what the reader draws of its AI: the summary under the subject, the answers at the thread's foot (plan 462 §5) */
export interface ReaderAiShown {
  summary: SummaryShown;
  reply: ReplyShown;
  retry: () => void;
  answer: (answer: ReplyAnswerOffer | null) => void;
}

/**
 * Plan 380 §4 (design 04): the conversation's AI. Asked only while the reader is open and in focus (never a preview,
 * `handle` null): the summary where `summariesOffered` lets it, and the reply answers where `repliesOffered` does, one
 * focus-owned card each. `handle` gets what the toolbar needs of it. `drafts`: the conversation's, null until they're read
 * (nothing is prepared before: one may be there). The answers hide while the composer is open on it (heard as it opens
 * and closes: plan 462, Codex 11) or a draft of it is there.
 */
/** `draftsFailed`: the drafts couldn't be read: whether one is there isn't known, so the answers wait (Codex's round 2, 6) */
export function useReaderAi(detail: ThreadDetail, drafts: readonly Draft[] | null, handle: { current: ReaderAiHandle | null } | null, draftsFailed = false): ReaderAiShown {
  const client = useClient();
  const boot = useBoot();
  const thread = detail.thread;
  const offer = { devAi: boot?.devAi ?? null, settings: boot?.settings ?? null, accounts: boot?.accounts ?? [] };
  const summaries = handle !== null && summariesOffered(offer, thread.accountId) && summarizable(thread);
  const replies = handle !== null && repliesOffered(offer, thread.accountId);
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
      if (!handle) return;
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
  // a composer opening, closing, or still storing its draft draws this again
  useSyncExternalStore(composer.subscribe, composer.generation);
  const closing = useSyncExternalStore(composer.subscribe, composer.closing);
  const open = composer.current();
  // the composer's own draft isn't one beside it: a reply taken back to nothing there brings the answers back
  const drafted = drafts === null ? null : drafts.some((d) => d.id !== open?.session.stored?.id);
  const composing = open?.session.fields.threadId === thread.id;
  useEffect(() => {
    cards?.reply?.shows(detail, { offered: replies, preview: false, drafted, composing, mine });
  });
  const summary = useCard(cards?.summary ?? null, NOTHING);
  // only a ready reply shows (the chips): one being written, every ~30 ms, draws nothing here (Codex's code review, 12)
  const reply = useCard(cards?.reply ?? null, null, readyOnly);
  // plan 188: a summary that was being written and is ready says so, once (never its words as they come)
  const was = useRef(summary.kind);
  useEffect(() => {
    if (summary.kind === "ready" && was.current === "writing") AccessibilityInfo.announceForAccessibility(t("summary.ready"));
    was.current = summary.kind;
  }, [summary.kind]);
  const answer = (answer: ReplyAnswerOffer | null) => {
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

  return { summary, reply: answersShown(reply, { composing, closing, drafted: draftsFailed ? null : drafted }), retry: () => cards?.summary?.retry(), answer };
}

function useCard<S>(card: { state: S; subscribe: (l: () => void) => () => void } | null, none: S, pick: (s: S) => S = (s) => s): S {
  return useSyncExternalStore(
    useCallback((l: () => void) => card?.subscribe(l) ?? (() => {}), [card]),
    () => (card ? pick(card.state) : none),
  );
}

const readyOnly = (s: ReplyShown): ReplyShown => (s?.phase === "ready" ? s : null);

/** The summary's card, from what it shows alone; `still` (plan 386's preview): words already there */
export function AiCardView({ summary, onRetry, still = false }: { summary: SummaryShown; onRetry: () => void; still?: boolean }) {
  const p = usePalette();
  if (summary.kind === "nothing") return null;
  return (
    <View style={styles.wrap}>
      <AiCard>
        <View style={styles.head}>
          <Text accessibilityRole="header" style={[type.footnote, styles.title, { color: p.ink2 }]}>
            {t("summary.label")}
          </Text>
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
      </AiCard>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingBottom: 8 },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 4 },
  title: { fontWeight: "600" },
  text: { fontSize: 15.5, lineHeight: 21.5, letterSpacing: -0.28 },
  line: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 22 },
  failed: { gap: 10, alignItems: "flex-start" },
});
