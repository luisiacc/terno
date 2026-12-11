import { askOffered } from "@terno/client/ai-offer";
import { canAsk, sourcesOf, type AskState } from "@terno/client/ask-session";
import { initials, listDate } from "@terno/client/format";
import type { AskSourceRef, AskSourceView } from "@terno/core";
import { ASK_QUESTION_MAX, ASK_TURNS_MAX } from "@terno/core";
import { formatNumber, t } from "@terno/i18n";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { Stack, useNavigation, useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { askItems, followUpAt, refill, tapSource, type AskItem } from "../../../lib/ask";
import { useBoot } from "../../../lib/boot";
import { aiOffer } from "../../../lib/offer";
import { useAsk } from "../../../lib/use-ask";
import { readerHref } from "../../../routes";
import { metrics, usePalette } from "../../../theme";
import { AnswerCard, RunningCard } from "../../../ui/ask-answer";
import { Avatar, colorOf } from "../../../ui/avatar";
import { Pill, ripple, showsPressed } from "../../../ui/kit";
import { useReduceMotion } from "../../../ui/reduce-motion";
import { snack } from "../../../ui/snack-store";
import { useHidesTabBar } from "../../../ui/tab-bar";
import { type } from "../../../ui/type";
import { useSafeAreaInsets } from "react-native-safe-area-context";

/**
 * Ask's answer (plan 380 §6, design 07), in the Search tab's stack: the question as the title, the answer streaming on its
 * Whisper card, then its sources as mail rows that open in the reader, and the follow-up field at the foot. The
 * conversation is the phone's one (`lib/ask`), so a source read and Back finds it as it was. A conversation deleted
 * meanwhile (here, or elsewhere) takes the page back; so does Ask being turned off. A follow-up sent is brought into view
 * once, its question at the top, never following its words as they stream, nor once you've scrolled.
 */
export default function AskPage() {
  const p = usePalette();
  const router = useRouter();
  const boot = useBoot();
  const { session, state } = useAsk();
  const items = useMemo(() => askItems(state), [state]);
  const offered = boot !== null && askOffered(aiOffer(boot));
  // the conversation shown went (deleted, cleared, its account removed: `gone` moved and took it), or Ask was turned
  // off: back to Search. New Question empties the page without leaving it.
  const seen = useRef({ conversationId: state.conversationId, gone: state.gone });
  useEffect(() => {
    const was = seen.current;
    seen.current = { conversationId: state.conversationId, gone: state.gone };
    const went = was.conversationId !== null && state.conversationId === null && state.gone !== was.gone;
    if ((went || (boot && !offered)) && router.canGoBack()) router.back();
  }, [state.conversationId, state.gone, boot, offered, router]);
  // the follow-up field takes the foot, as the reader's toolbar does
  useHidesTabBar(true);
  const { bottom } = useSafeAreaInsets();
  // where it is now is asked as it's tapped; one now in Spam or Trash opens on the second tap (Astra's review, 5)
  const navigation = useNavigation();
  const openSource = (source: AskSourceRef, view: AskSourceView | undefined) => {
    if (view?.state === "gone") return;
    void tapSource(session, source).then((tap) => {
      if (!navigation.isFocused()) return;
      if (tap.kind === "confirm") snack.show(tap.text);
      else if (tap.kind === "open") router.push(readerHref("search", String(tap.threadId), undefined, tap.messageId));
    });
  };
  const cite = (turnId: number) => (n: number) => {
    const turn = state.turns.find((x) => x.id === turnId);
    const source = turn ? sourcesOf(turn)[n - 1] : undefined;
    if (source) openSource(source, state.sources[source.messageId]);
  };
  // plan 400 (Astra's review, 22): the follow-up just sent, by its request, until its question is on the page; then its
  // row scrolls to the top once, on the frame after it's laid out (at once under Reduce Motion). A drag meanwhile wins.
  const list = useRef<FlashListRef<AskItem>>(null);
  const reduced = useReduceMotion();
  const reveal = useRef<string | null>(null);
  const frame = useRef<number | null>(null);
  const leave = () => {
    reveal.current = null;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  };
  useEffect(() => leave, []);
  useEffect(() => {
    const requestId = reveal.current;
    if (requestId === null) return;
    const index = followUpAt(items, requestId);
    if (index === null) {
      if (state.running?.requestId !== requestId) reveal.current = null;
      return;
    }
    reveal.current = null;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      list.current?.scrollToIndex({ index, animated: !reduced, viewPosition: 0 });
    });
  }, [items, state.running, reduced]);
  const send = (question: string) => {
    if (!canAsk(state, question)) return false;
    const followUp = state.turns.length > 0;
    if (!session.ask(question)) return false;
    leave();
    if (followUp) reveal.current = session.state().running?.requestId ?? null;
    return true;
  };
  const empty = state.turns.length === 0 && !state.running && !state.error && !state.notice;
  return (
    <>
      <Stack.Screen options={{ title: "", headerLargeTitleEnabled: false, ...(Platform.OS === "ios" ? {} : { headerRight: state.turns.length ? () => <NewButton onPress={() => session.reset()} /> : undefined }) }} />
      {Platform.OS === "ios" && state.turns.length > 0 && (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button onPress={() => session.reset()}>{t("mobile.ask.new")}</Stack.Toolbar.Button>
        </Stack.Toolbar>
      )}
      <KeyboardAvoidingView style={[styles.page, { backgroundColor: p.bg }]} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <FlashList
          ref={list}
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          onScrollBeginDrag={leave}
          style={{ backgroundColor: p.bg }}
          contentContainerStyle={styles.content}
          data={items}
          keyExtractor={(i) => i.key}
          getItemType={(i) => i.kind}
          ListEmptyComponent={empty ? <Text style={[type.callout, styles.empty, { color: p.ink2 }]}>{t("mobile.ask.empty")}</Text> : null}
          renderItem={({ item }) => <Row item={item} onStop={() => session.stop()} onRetry={() => session.retry()} onOlder={() => session.searchOlder()} onSource={openSource} onCite={cite} />}
        />
        <FollowUp bottom={bottom} first={state.turns.length === 0} disabled={!!state.running || state.opening} full={state.turns.length >= ASK_TURNS_MAX} notice={state.notice} onSend={send} />
      </KeyboardAvoidingView>
    </>
  );
}

function Row({ item, onStop, onRetry, onOlder, onSource, onCite }: { item: AskItem; onStop: () => void; onRetry: () => void; onOlder: () => void; onSource: (source: AskSourceRef, view: AskSourceView | undefined) => void; onCite: (turnId: number) => (n: number) => void }) {
  const p = usePalette();
  switch (item.kind) {
    case "question":
      return (
        <Text accessibilityRole="header" style={[item.first ? styles.title : styles.followUp, { color: p.ink }]}>
          {item.text}
        </Text>
      );
    case "answer":
      return <AnswerCard turn={item.turn} onCite={onCite(item.turn.id)} />;
    case "check":
      return (
        <View style={styles.status}>
          <Text style={[type.subhead, { color: p.danger }]}>{item.text}</Text>
        </View>
      );
    case "running":
      return <RunningCard running={item.running} onStop={onStop} />;
    case "sources":
      return (
        <Text accessibilityRole="header" style={[type.footnote, styles.section, { color: p.ink2 }]}>
          {t("ask.sources")}
        </Text>
      );
    case "source":
      return <SourceRow source={item.source} n={item.n} view={item.view} onPress={() => onSource(item.source, item.view)} />;
    case "older":
      return (
        <View style={styles.status}>
          <Pill label={t("ask.older.servers")} icon="history" onPress={onOlder} />
        </View>
      );
    case "status":
      return (
        <View style={styles.status}>
          <Text style={[type.subhead, { color: p.ink2 }]}>{item.text}</Text>
          {item.retry && (
            <View style={styles.retry}>
              <Pill label={t("ask.tryAgain")} onPress={onRetry} />
            </View>
          )}
        </View>
      );
  }
}

/** a source as an ordinary mail row: who, when and the subject, its number on the face as the answer cites it */
function SourceRow({ source, n, view, onPress }: { source: AskSourceRef; n: number; view: AskSourceView | undefined; onPress: () => void }) {
  const p = usePalette();
  const from = source.fromName || source.fromEmail;
  const gone = view?.state === "gone";
  const where = gone ? t("ask.source.gone") : view?.state === "spam" ? t("ask.source.spam") : view?.state === "trash" ? t("ask.source.trash") : null;
  const subject = source.subject || t("common.noSubject");
  return (
    <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={[t("mobile.ask.source", { n }), from, subject, where].filter(Boolean).join(", ")} accessibilityState={{ disabled: gone }} disabled={gone} onPress={onPress} style={({ pressed }) => [styles.source, { backgroundColor: showsPressed(pressed) ? p.fill : p.bg }]}>
      <View>
        <Avatar initials={initials(from)} color={colorOf(source.fromEmail || from)} />
        <View style={[styles.n, { backgroundColor: p.bg }]}>
          <View style={[styles.nInner, { backgroundColor: `${p.accent}29` }]}>
            <Text style={[styles.nText, { color: p.accent }]} allowFontScaling={false}>
              {formatNumber(n)}
            </Text>
          </View>
        </View>
      </View>
      <View style={styles.sourceMain}>
        <View style={styles.l1}>
          <Text numberOfLines={1} style={[styles.from, { color: gone ? p.ink2 : p.ink }]}>
            {from}
          </Text>
          <Text style={[type.subhead, { color: p.ink2 }]}>{listDate(source.date)}</Text>
        </View>
        <Text numberOfLines={1} style={[type.subhead, { color: p.ink2 }]}>
          {where ?? subject}
        </Text>
      </View>
    </Pressable>
  );
}

/**
 * the field at the foot: the first question on an empty page, a follow-up after. A question stopped before its first
 * word comes back in it, unless something else was typed since (Astra's review, 12).
 */
function FollowUp({ bottom, first, disabled, full, notice, onSend }: { bottom: number; first: boolean; disabled: boolean; full: boolean; notice: AskState["notice"]; onSend: (question: string) => boolean }) {
  const p = usePalette();
  const [text, setText] = useState("");
  useEffect(() => setText((was) => refill(was, notice)), [notice]);
  const send = () => {
    if (onSend(text)) setText("");
  };
  const placeholder = full ? t("mobile.ask.turnLimit") : first ? t("ask.placeholder") : t("ask.followUp");
  return (
    <View style={[styles.foot, { paddingBottom: 12 + bottom, borderTopColor: p.hair, backgroundColor: p.bg }]}>
      <TextInput
        accessibilityLabel={first ? t("ai.ask.title") : t("ask.followUp")}
        value={text}
        onChangeText={setText}
        placeholder={placeholder}
        placeholderTextColor={p.ink3}
        editable={!full}
        autoFocus={first}
        maxLength={ASK_QUESTION_MAX}
        returnKeyType="send"
        enablesReturnKeyAutomatically
        submitBehavior="blurAndSubmit"
        onSubmitEditing={() => !disabled && send()}
        style={[styles.field, { color: p.ink, backgroundColor: p.fill }]}
      />
    </View>
  );
}

function NewButton({ onPress }: { onPress: () => void }) {
  const p = usePalette();
  return (
    <Pressable {...ripple(p)} accessibilityRole="button" hitSlop={8} onPress={onPress}>
      <Text style={[type.headline, { color: p.accent }]}>{t("mobile.ask.new")}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { paddingBottom: 24 },
  empty: { paddingHorizontal: metrics.gutter, paddingTop: 24 },
  title: { paddingHorizontal: metrics.gutter, paddingTop: 6, paddingBottom: 14, fontSize: 26, lineHeight: 31, fontWeight: "700" },
  followUp: { paddingHorizontal: metrics.gutter, paddingTop: 24, paddingBottom: 10, fontSize: 20, lineHeight: 25, fontWeight: "600" },
  section: { paddingHorizontal: metrics.gutter, paddingTop: 20, paddingBottom: 2 },
  status: { paddingHorizontal: metrics.gutter, paddingTop: 12 },
  retry: { flexDirection: "row", marginTop: 8 },
  source: { flexDirection: "row", gap: 12, paddingVertical: 12, paddingHorizontal: metrics.gutter },
  n: { position: "absolute", left: 24, top: 23, width: 21, height: 21, borderRadius: 10.5, alignItems: "center", justifyContent: "center" },
  nInner: { width: 18, height: 18, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  nText: { fontSize: 11, fontWeight: "600" },
  sourceMain: { flex: 1, minWidth: 0, justifyContent: "center" },
  l1: { flexDirection: "row", alignItems: "baseline", gap: 6 },
  from: { flex: 1, fontSize: 17, lineHeight: 22, fontWeight: "600", letterSpacing: -0.41 },
  foot: { paddingHorizontal: 16, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth },
  field: { minHeight: 44, borderRadius: 22, paddingHorizontal: 18, fontSize: 17 },
});
