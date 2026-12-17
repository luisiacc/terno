import { draftingOffered, repliesOffered, summariesOffered } from "@terno/client/ai-offer";
import { summarizable, nextShownUnread, summarySources, type ShownUnread } from "@terno/client/summaries";
import { ownAddresses, preparedSender } from "@terno/client/compose-fields";
import { resolveSignature } from "@terno/client/signature-choice";
import type { ReplyAnswerOffer, ThreadDetail } from "@terno/core";
import type { Draft } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AccessibilityInfo, ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { Easing, LinearTransition } from "react-native-reanimated";
import { useClient } from "../client-context";
import { answersShown, replyArrival, ReplyCard, type ReplyArrival, type ReplyShown } from "../lib/ai-replies";
import { SummaryCard, summaryArrives, type SummaryShown } from "../lib/ai-summary";
import { useBoot } from "../lib/boot";
import { composer } from "../lib/composer";
import { landReply } from "../lib/reply-land";
import { usePalette } from "../theme";
import { AiCard } from "./ai-card";
import { Pill } from "./kit";
import { reducedNow } from "./reduce-motion";
import { snack } from "./snack-store";
import { SummaryBody } from "./summary-body";
import { type } from "./type";

/** What the reader's toolbar tells the card: Reply opened by hand */
export interface ReaderAiHandle {
  composing: () => void;
}

const NOTHING: SummaryShown = { kind: "nothing" };
/** how long the card takes to grow into its words, the page under it moving with it (plan 399's in-and-out curve) */
export const GROW_MS = 240;
/** plan 477 §3: the reader's parts move with the summary card as it grows, only while it does (`growing`) */
export const GROW = LinearTransition.duration(GROW_MS).easing(Easing.bezier(0.77, 0, 0.175, 1));
const uuid = () => globalThis.crypto.randomUUID();

/** what the reader draws of its AI: the summary under the subject, the answers at the thread's foot (plan 462 §5) */
export interface ReaderAiShown {
  summary: SummaryShown;
  /** the summary's words just came while it showed: the card and what's under it glide (`GROW`) */
  growing: boolean;
  reply: ReplyShown;
  /** the reply's answers just came in front: they come in one after another (plan 477 §4) */
  answersArrive: boolean;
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
/**
 * `motion` (plan 477 §3, §4): whether the reader is in front (nothing comes in while it isn't: Codex's code review, 7),
 * and whether its anchor still holds a message in place (the page doesn't glide then)
 */
export function useReaderAi(detail: ThreadDetail, drafts: readonly Draft[] | null, handle: { current: ReaderAiHandle | null } | null, draftsFailed = false, motion: ReaderMotion = STILL): ReaderAiShown {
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
  const mine = ownAddresses(boot?.accounts ?? []);
  // a composer opening, closing, or still storing its draft draws this again
  useSyncExternalStore(composer.subscribe, composer.generation);
  const closing = useSyncExternalStore(composer.subscribe, composer.closing);
  const open = composer.current();
  // the composer's own draft isn't one beside it: a reply taken back to nothing there brings the answers back
  const drafted = drafts === null ? null : drafts.some((d) => d.id !== open?.session.stored?.id);
  const composing = open?.session.fields.threadId === thread.id;
  useEffect(() => {
    cards?.reply?.shows(detail, { offered: replies, preview: false, drafted, composing, mine, sendAs: preparedSender(detail, boot?.accounts ?? []) });
  });
  const { summary, growing } = useSummaryShown(cards?.summary ?? null, () => motion.inFront && !motion.holds());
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

  const shown = answersShown(reply, { composing, closing, drafted: draftsFailed ? null : drafted });
  const answersArrive = useReplyArrival(shown, motion.inFront);
  return { summary, growing, reply: shown, answersArrive, retry: () => cards?.summary?.retry(), answer };
}

export interface ReaderMotion {
  inFront: boolean;
  holds: () => boolean;
}
const STILL: ReaderMotion = { inFront: false, holds: () => true };

/** `replyArrival`, kept from render to render (derived from what it was, as `useClearing`) */
function useReplyArrival(shown: ReplyShown, inFront: boolean): boolean {
  const [held, setHeld] = useState<ReplyArrival>(null);
  const next = replyArrival(held, shown, inFront);
  if (next !== held) setHeld(next);
  return !!next?.arrives && next.reply === shown;
}

/**
 * Plan 477 §3: the summary card's state, and whether it's growing. A summary whose words come while it shows (writing,
 * then ready) and may glide (`grows`, no Reduce Motion) turns `growing` on a frame before the words land, so the parts
 * that move with it have their transition before their layout changes, and off once the glide is done.
 */
export function useSummaryShown(card: SummaryCard | null, grows: () => boolean): { summary: SummaryShown; growing: boolean } {
  const [held, setHeld] = useState<{ card: SummaryCard | null; summary: SummaryShown; growing: boolean }>(() => ({ card, summary: card?.state ?? NOTHING, growing: false }));
  const allowed = useRef(grows);
  useEffect(() => {
    allowed.current = grows;
  }, [grows]);
  useEffect(() => {
    if (!card) return;
    let last = card.state;
    let frame: number | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    setHeld({ card, summary: last, growing: false });
    const off = card.subscribe(() => {
      const next = card.state;
      const was = last;
      last = next;
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      // anything else lands as it is, and stops a glide still running (a retry's writing, a failure: Codex's code review, 6)
      if (!summaryArrives(was, next) || reducedNow() || !allowed.current()) {
        if (timer) clearTimeout(timer);
        timer = null;
        return setHeld((h) => ({ ...h, summary: next, growing: false }));
      }
      setHeld((h) => ({ ...h, growing: true }));
      frame = requestAnimationFrame(() => {
        frame = null;
        setHeld((h) => ({ ...h, summary: next }));
      });
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setHeld((h) => ({ ...h, growing: false })), GROW_MS + 160);
    });
    return () => {
      off();
      if (frame !== null) cancelAnimationFrame(frame);
      if (timer) clearTimeout(timer);
    };
  }, [card]);
  // another card (or none) than the one held: what it shows now, nothing growing
  if (held.card !== card) return { summary: card?.state ?? NOTHING, growing: false };
  return { summary: held.summary, growing: held.growing };
}

function useCard<S>(card: { state: S; subscribe: (l: () => void) => () => void } | null, none: S, pick: (s: S) => S = (s) => s): S {
  return useSyncExternalStore(
    useCallback((l: () => void) => card?.subscribe(l) ?? (() => {}), [card]),
    () => (card ? pick(card.state) : none),
  );
}

const readyOnly = (s: ReplyShown): ReplyShown => (s?.phase === "ready" ? s : null);

/**
 * The summary's card, from what it shows alone; `still` (plan 386's preview): words already there; `growing`: it grows
 * into them (plan 477 §3); `messages`: the conversation's, in order, for its rows' (plan 478)
 */
export function AiCardView({ summary, onRetry, still = false, growing = false, messages }: { summary: SummaryShown; onRetry: () => void; still?: boolean; growing?: boolean; messages?: readonly { id: number }[] }) {
  const p = usePalette();
  if (summary.kind === "nothing") return null;
  return (
    <View style={styles.wrap}>
      <AiCard layout={growing ? GROW : undefined}>
        <View style={styles.head}>
          <Text accessibilityRole="header" style={[type.footnote, styles.title, { color: p.ink2 }]}>
            {t("summary.label")}
          </Text>
        </View>
        {summary.kind === "ready" ? (
          <SummaryBody summary={summary.summary} messages={messages} still={still} />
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
  line: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 22 },
  failed: { gap: 10, alignItems: "flex-start" },
});
