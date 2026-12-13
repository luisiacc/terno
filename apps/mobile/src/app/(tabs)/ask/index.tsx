import { appleOfferView } from "@terno/client/apple-purchase";
import { canAsk, sourcesOf, type AskState } from "@terno/client/ask-session";
import { initials, listDate } from "@terno/client/format";
import type { AskSourceRef, AskSourceView } from "@terno/core";
import { ASK_QUESTION_MAX, ASK_TURNS_MAX } from "@terno/core";
import { formatNumber, t } from "@terno/i18n";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { useHeaderHeight } from "expo-router/react-navigation";
import { Stack, useIsFocused, useNavigation, useRouter, type Href } from "expo-router";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Keyboard, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View, type TextInputInstance } from "react-native";
import { appStore } from "../../../../modules/terno-iap";
import { askGate, type AskGate } from "../../../lib/ask-gate";
import { askItems, followUpAt, followUpKey, refill, tapSource, type AskItem } from "../../../lib/ask";
import { useBoot, useChangeSettings } from "../../../lib/boot";
import { useKeyboardShown } from "../../../lib/keyboard";
import { useMailbox } from "../../../lib/mailbox-context";
import { aiOffer } from "../../../lib/offer";
import { useAsk } from "../../../lib/use-ask";
import { ASK_HISTORY_ROUTE, readerHref } from "../../../routes";
import { metrics, usePalette } from "../../../theme";
import { AnswerCard, RunningCard } from "../../../ui/ask-answer";
import { Avatar, colorOf } from "../../../ui/avatar";
import { barTitled, LargeBarTitle } from "../../../ui/bar-title";
import { Empty } from "../../../ui/empty";
import { HeaderActions } from "../../../ui/header-actions";
import { Loading, Pill, ripple, showsPressed } from "../../../ui/kit";
import { overlayStack } from "../../../ui/overlay-stack";
import { useReduceMotion } from "../../../ui/reduce-motion";
import { snack } from "../../../ui/snack-store";
import { type } from "../../../ui/type";
import { useSafeAreaInsets } from "react-native-safe-area-context";

/**
 * Plan 431: the Ask tab, in the tab bar's round button apart. Its root is Ask's page where Ask is offered; else what Ask
 * does and why it isn't here, with the way on (`askGate`). Nothing of Ask starts until it's offered (AGENTS.md 5): the
 * session is the offered page's.
 */
export default function AskTab() {
  const p = usePalette();
  const boot = useBoot();
  const sample = useMailbox().which === "demo";
  // the offer's view needs no StoreKit price here: only which case it is
  const gate = boot ? askGate(aiOffer(boot), appleOfferView(boot.plan, { demo: sample, storeKit: !!appStore }, null)) : null;
  const title = t("mobile.tab.ask");
  return (
    <>
      {/* the title beside you in the bar, as the other tabs' (owner, 2026-12-12) */}
      <Stack.Screen options={barTitled(title, p)} />
      <LargeBarTitle title={title} />
      {gate?.kind === "open" ? <AskPage /> : <AskClosed gate={gate} title={title} />}
    </>
  );
}

/** Ask not offered: what it does, why not here, and the way on where there is one */
function AskClosed({ gate, title }: { gate: Exclude<AskGate, { kind: "open" }> | null; title: string }) {
  const p = usePalette();
  const router = useRouter();
  const save = useChangeSettings();
  const turnOn = () =>
    void save({ ask: { enabled: true } }).then((ok) => {
      if (!ok) snack.error(t("mobile.settings.saveFailed"));
    });
  const way = gate?.way ?? null;
  const press = way === "pro" ? () => router.push("/settings/pro" as Href) : way === "consent" ? () => router.push("/settings/my-account" as Href) : way === "settings" ? () => router.push("/settings/ai" as Href) : turnOn;
  const label = way === "pro" ? t("mobile.ask.gate.seePro") : way === "consent" ? t("mobile.ask.gate.myAccount") : way === "settings" ? t("mobile.ask.gate.settings") : t("mobile.ask.gate.turnOn");
  return (
    <>
      <HeaderActions settings />
      {!gate ? (
        <Loading label={title} />
      ) : (
        <Empty text={t("mobile.ask.empty")}>
          <Text style={[type.subhead, styles.gateLine, { color: p.ink2 }]}>{gate.line}</Text>
          {way && (
            <View style={styles.gateWay}>
              <Pill filled label={label} onPress={press} />
            </View>
          )}
        </Empty>
      )}
    </>
  );
}

/**
 * Ask's answer (plan 380 §6, design 07): the question as the title, the answer streaming on its Whisper card, then its
 * sources as mail rows that open in the reader (in Ask's stack), and the question field at the foot, over the tab bar.
 * The conversation is the phone's one (`lib/ask`), so a source read and Back finds it as it was; one deleted meanwhile
 * (here, or elsewhere) leaves the empty page in its place. A follow-up sent is brought into view once, its question at
 * the top, never following its words as they stream, nor once you've scrolled. The ⋯ has New Question and the past ones.
 */
function AskPage() {
  const p = usePalette();
  const router = useRouter();
  const { session, state } = useAsk();
  const items = useMemo(() => askItems(state), [state]);
  const field = useRef<TextInputInstance>(null);
  const asked = state.turns.length > 0;
  // New Question empties the page and takes the keyboard (never on arrival: the tab opens on what's there)
  const more = useMemo(() => {
    const fresh = () => {
      session.reset();
      field.current?.focus();
    };
    const history = { key: "askHistory", label: t("palette.askHistory"), icon: "history" as const, onPress: () => router.push(ASK_HISTORY_ROUTE as Href) };
    return asked ? [{ key: "new", label: t("mobile.ask.new"), icon: "compose" as const, onPress: fresh }, history] : [history];
  }, [asked, session, router]);
  const { bottom } = useSafeAreaInsets();
  // the page starts under the tab root's opaque bar: the keyboard's overlap is measured from there
  const header = useHeaderHeight();
  // where it is now is asked as it's tapped; one now in Spam or Trash opens on the second tap (Astra's review, 5)
  const navigation = useNavigation();
  const openSource = (source: AskSourceRef, view: AskSourceView | undefined) => {
    if (view?.state === "gone") return;
    void tapSource(session, source).then((tap) => {
      if (!navigation.isFocused()) return;
      if (tap.kind === "confirm") snack.show(tap.text);
      else if (tap.kind === "open") router.push(readerHref("ask", String(tap.threadId), undefined, tap.messageId));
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
      <HeaderActions settings more={more} />
      <KeyboardAvoidingView style={[styles.page, { backgroundColor: p.bg }]} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={header}>
        <FlashList
          ref={list}
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          // a tab root has no Back to put the keyboard away: a drag on the answer does
          keyboardDismissMode="interactive"
          onScrollBeginDrag={leave}
          style={{ backgroundColor: p.bg }}
          contentContainerStyle={styles.content}
          data={items}
          keyExtractor={(i) => i.key}
          getItemType={(i) => i.kind}
          ListEmptyComponent={
            empty ? (
              // the empty page, all of it, puts the keyboard away when tapped (nothing on it scrolls to drag it down)
              <Pressable accessible={false} onPress={Keyboard.dismiss} style={styles.emptyPage}>
                <Text style={[type.callout, styles.empty, { color: p.ink2 }]}>{t("mobile.ask.empty")}</Text>
              </Pressable>
            ) : null
          }
          renderItem={({ item }) => <Row item={item} onStop={() => session.stop()} onRetry={() => session.retry()} onOlder={() => session.searchOlder()} onSource={openSource} onCite={cite} />}
        />
        {/* what's typed belongs to this conversation: New Question, another opened, or another Space's Ask starts the
            field empty (Astra's code review, 4). The same field throughout, never a new one, so New Question's focus
            lands on the field that stays */}
        <FollowUp conversation={followUpKey(session, state.conversationId)} field={field} bottom={bottom} first={state.turns.length === 0} disabled={!!state.running || state.opening} full={state.turns.length >= ASK_TURNS_MAX} notice={state.notice} onSend={send} />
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
 * word comes back in it, unless something else was typed since (Astra's review, 12). On iOS it stands over the floating
 * tab bar while the keyboard is down, and on the keyboard while it's up (Android's tab screens end above their bar). Its
 * height lifts the snack over it while the page is shown (`overlayStack`'s foot).
 */
function FollowUp({ conversation, field, bottom, first, disabled, full, notice, onSend }: { conversation: string; field: RefObject<TextInputInstance | null>; bottom: number; first: boolean; disabled: boolean; full: boolean; notice: AskState["notice"]; onSend: (question: string) => boolean }) {
  const p = usePalette();
  const [text, setText] = useState("");
  // another conversation empties it; before the refill, so a stopped question's words still come back (Astra's code review, 4)
  useEffect(() => setText(""), [conversation]);
  useEffect(() => setText((was) => refill(was, notice)), [notice]);
  const keyboard = useKeyboardShown();
  const shown = useIsFocused();
  const [height, setHeight] = useState(0);
  const under = Platform.OS === "ios" && !keyboard ? bottom + metrics.tabBar : 0;
  // what stands over the tab bar's room, which the overlays already keep
  const above = Math.max(0, height - under);
  useEffect(() => {
    overlayStack.measure("foot", shown ? above : 0);
    return () => overlayStack.measure("foot", 0);
  }, [shown, above]);
  const send = () => {
    if (onSend(text)) setText("");
  };
  const placeholder = full ? t("mobile.ask.turnLimit") : first ? t("ask.placeholder") : t("ask.followUp");
  return (
    <View onLayout={(e) => setHeight(e.nativeEvent.layout.height)} style={[styles.foot, { paddingBottom: 12 + under, borderTopColor: p.hair, backgroundColor: p.bg }]}>
      <TextInput
        ref={field}
        accessibilityLabel={first ? t("ai.ask.title") : t("ask.followUp")}
        value={text}
        onChangeText={setText}
        placeholder={placeholder}
        placeholderTextColor={p.ink3}
        editable={!full}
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

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { flexGrow: 1, paddingBottom: 24 },
  emptyPage: { flex: 1 },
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
  gateLine: { textAlign: "center", marginTop: 8 },
  gateWay: { marginTop: 20 },
  field: { minHeight: 44, borderRadius: 22, paddingHorizontal: 18, fontSize: 17 },
});
