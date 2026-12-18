import { draftingOffered } from "@terno/client/ai-offer";
import { appleOfferView } from "@terno/client/apple-purchase";
import { canAsk, sourcesOf, type AskLanding, type AskState } from "@terno/client/ask-session";
import { initials, listDate } from "@terno/client/format";
import { resolveSignature } from "@terno/client/signature-choice";
import type { AskChoiceOption, AskSourceRef, AskSourceView, AskTaskReminded } from "@terno/core";
import { ASK_QUESTION_MAX, ASK_TURNS_MAX, isFullEmail } from "@terno/core";
import { formatNumber, t } from "@terno/i18n";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { useHeaderHeight } from "expo-router/react-navigation";
import { Stack, useFocusEffect, useIsFocused, useNavigation, useRouter, type Href } from "expo-router";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AppState, Keyboard, KeyboardAvoidingView, PixelRatio, Platform, Pressable, StyleSheet, Text, TextInput, View, type NativeScrollEvent, type NativeSyntheticEvent, type TextInputInstance } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { appStore } from "../../../../modules/terno-iap";
import { askGate, type AskGate } from "../../../lib/ask-gate";
import { useClient } from "../../../client-context";
import { askedAt, askItems, askSessionLive, followUpKey, footerRoom, lastQuestionAt, leftConversation, openedFromPast, pastOpens, refill, sameItem, tapSource, toEndShown, wroteDay, type AskItem } from "../../../lib/ask";
import { landAsk } from "../../../lib/ask-land";
import { useBoot, useChangeSettings } from "../../../lib/boot";
import { composer } from "../../../lib/composer";
import { draftToOpen } from "../../../lib/draft-open";
import { remindedSaid } from "../../../lib/reminders";
import { noticeQueue } from "../../../lib/scheduled-failures";
import { haptic } from "../../../lib/haptics";
import { useKeyboardShown } from "../../../lib/keyboard";
import { arrivedOnAsk } from "../../../lib/tab-feedback";
import { useMailbox } from "../../../lib/mailbox-context";
import { aiOffer } from "../../../lib/offer";
import { useAsk } from "../../../lib/use-ask";
import { ASK_HISTORY_ROUTE, readerHref } from "../../../routes";
import { markOf, metrics, usePalette } from "../../../theme";
import { Answer, Trail, Working } from "../../../ui/ask-answer";
import { AskBack } from "../../../ui/ask-back";
import { AskIcon } from "../../../ui/ask-icon";
import { Avatar, colorOf } from "../../../ui/avatar";
import { barTitled } from "../../../ui/bar-title";
import { Empty } from "../../../ui/empty";
import { HeaderActions, HeaderClose, type HeaderAction } from "../../../ui/header-actions";
import { presentNotice } from "../../../ui/held-send";
import { Icon } from "../../../ui/icon";
import { Loading, Pill, ripple, showsPressed } from "../../../ui/kit";
import { overlayStack } from "../../../ui/overlay-stack";
import { useReduceMotion } from "../../../ui/reduce-motion";
import { openRemindSheet } from "../../../ui/remind-sheet";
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
  const page = gate?.kind === "open" ? <AskPage /> : <AskClosed gate={gate} title={title} />;
  return (
    <>
      {/* no words in the bar (owner, plan 438): its buttons on the page's own color; the title still names Back */}
      <Stack.Screen options={barTitled(title, p)} />
      {Platform.OS === "ios" ? <AskBack>{page}</AskBack> : page}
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
      {/* no initials in Ask's bar (owner, plan 438): Settings is on the other tabs */}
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

/** a question brought to the top stands this far under the bar (Astra, plan 438) */
const TOP_GAP = 12;
/** over each later question's bubble */
const QUESTION_GAP = 28;
/** what a scroll to a later question skips of its row: the bubble lands TOP_GAP under the bar (Astra's code review, 2) */
const LEAD = QUESTION_GAP - TOP_GAP;
/** how many times one place is asked for before the page is left where FlashList put it */
const PLACE_TRIES = 3;
/** the room under the last turn, a row of the list: FlashList scrolls no further than its rows (Astra's code review, 1) */
const ROOM = { kind: "room", key: "room" } as const;
type ListItem = AskItem | typeof ROOM;

/**
 * Ask's conversation (plan 380 §6, a chat since plan 438): your question as a bubble on the right, the answer on the page
 * under it with its sources as compact mail rows that open in the reader (in Ask's stack), and the composer at the foot,
 * over the tab bar. The conversation is the phone's one (`lib/ask`), so a source read and Back finds it as it was; one
 * deleted meanwhile (here, or elsewhere) leaves the empty page in its place. A question sent goes to the top of the page
 * once, the answer streaming under it without the page following (a drag cancels it), and room under the last turn lets
 * it get there; a conversation opened from the past ones shows its last question at the top. The bar has an X that closes
 * the conversation, at its start, and the past ones at its end.
 */
function AskPage() {
  const p = usePalette();
  const router = useRouter();
  const { session, state } = useAsk();
  const items = useMemo(() => askItems(state), [state]);
  // the past questions, a tap in the bar (never a ⋯ of one: Neon's review)
  const actions = useMemo((): HeaderAction[] => {
    // the keyboard put away first: iOS brings it back on the way back, over the conversation just opened
    const history: HeaderAction = {
      key: "askHistory",
      label: t("palette.askHistory"),
      icon: "history",
      onPress: () => {
        Keyboard.dismiss();
        router.push(ASK_HISTORY_ROUTE as Href);
      },
    };
    return [history];
  }, [router]);
  // the X at the bar's start closes what's on the page, for the empty page (owner, plan 438): where other pages have Back
  // what's typed belongs to what was shown: the X empties the field, a task's choice before anything was saved too
  // (Codex's code review of plan 448, 11)
  const [visit, setVisit] = useState(0);
  const close = useCallback(() => {
    Keyboard.dismiss();
    session.reset();
    setVisit((v) => v + 1);
  }, [session]);
  const { bottom } = useSafeAreaInsets();
  // the page starts under the tab root's opaque bar: the keyboard's overlap is measured from there
  const header = useHeaderHeight();
  // where it is now is asked as it's tapped; one now in Spam or Trash opens on the second tap (Astra's review, 5)
  const navigation = useNavigation();
  // the Ask button tapped again, the chat in front, closes it too (owner): the tab's press comes before any switch, so one
  // from another tab, or over Previous AI questions (which the tab pops on its own), finds the chat not focused
  // arriving by the Ask button, the field takes the keyboard at once (plan 437 §13), tapped again too; never on Back from
  // a source read. Asked for here, done by the field once it can be typed in (a chat at its turn limit, closed, first
  // has to let it: Codex's code review of §13, 3)
  const [focusAsk, setFocusAsk] = useState(0);
  const askFocus = useCallback(() => setFocusAsk((n) => n + 1), []);
  useEffect(
    () =>
      navigation.getParent()?.addListener("tabPress" as never, () => {
        if (!navigation.isFocused()) return;
        close();
        askFocus();
      }),
    [navigation, close, askFocus],
  );
  useFocusEffect(
    useCallback(() => {
      if (arrivedOnAsk()) askFocus();
    }, [askFocus]),
  );
  // the rows' handlers never change (the rows draw only when theirs does): they read the session as they're tapped.
  // A source tapped twice opens once (Neon's council)
  const tapping = useRef(false);
  const openSource = useCallback(
    (source: AskSourceRef, view: AskSourceView | undefined) => {
      if (view?.state === "gone" || tapping.current) return;
      tapping.current = true;
      void tapSource(session, source)
        .then((tap) => {
          if (!navigation.isFocused()) return;
          if (tap.kind === "confirm") snack.show(tap.text);
          else if (tap.kind === "open") {
            Keyboard.dismiss();
            router.push(readerHref("ask", String(tap.threadId), undefined, tap.messageId));
          }
        })
        .finally(() => void (tapping.current = false));
    },
    [session, navigation, router],
  );
  const cite = useCallback(
    (turnId: number) => (n: number) => {
      const now = session.state();
      const turn = now.turns.find((x) => x.id === turnId);
      const source = turn ? sourcesOf(turn)[n - 1] : undefined;
      if (source) openSource(source, now.sources[source.messageId]);
    },
    [session, openSource],
  );
  const retry = useCallback(() => session.retry(), [session]);
  const older = useCallback(() => session.searchOlder(), [session]);
  const stop = useCallback(() => session.stop(), [session]);
  // plan 448: what a task lands on, acted on here: the composer, filled, or the reminder sheet; a reminder set, said
  const client = useClient();
  const boot = useBoot();
  const bootNow = useRef(boot);
  useLayoutEffect(() => {
    bootNow.current = boot;
  });
  const land = useCallback(
    (landing: AskLanding) => {
      Keyboard.dismiss();
      haptic.act();
      if ("remind" in landing) return openRemindSheet(client, landing.remind.threadId, landing.remind.at);
      const b = bootNow.current;
      const accounts = b?.accounts ?? [];
      const offer = { devAi: b?.devAi ?? null, settings: b?.settings ?? null, accounts };
      const scope = landing.handoff.accounts;
      void landAsk(landing.handoff, {
        rpc: client,
        accounts,
        now: (fields) => ({ offered: draftingOffered(offer, fields.accountId), signature: resolveSignature(fields, accounts, b?.signatures ?? null)?.text ?? null }),
        still: () => askSessionLive(session) && session.live(landing),
      }).then((landed) => {
        // it couldn't be done: said under the request, its words back in the field for another go
        if (landed.kind === "said") return session.note(landing.question, landed.text);
        if (landed.kind !== "exists") return;
        // the conversation's own draft is the user's: offered as it's stored now, never written over (Codex 8)
        snack.showWith(t("mobile.ask.draftWaiting"), t("common.open"), async () => {
          const next = draftToOpen(await client.call("drafts.list", {}).catch(() => null), landed.draft.id);
          if (next.kind === "open") await composer.open(client, { kind: "draft", draft: next.draft }, bootNow.current?.accounts ?? [], scope, { idle: true });
        });
      });
    },
    [client, session],
  );
  // its Undo is the only way back: said once it can be seen, the app in front and no composer over it (Codex's code review, 9)
  const sayReminded = useMemo(() => noticeQueue(presentNotice), []);
  const reminded = useCallback(
    (r: AskTaskReminded) => {
      const said = remindedSaid(client, r, (text) => void snack.show(text));
      haptic.act();
      void sayReminded({ text: said.text, error: false, undo: said.undo });
    },
    [client, sayReminded],
  );
  // in front: this page focused, the app active and no composer over it; else a landing waits for a tap (Codex 9)
  useEffect(() => session.host({ showing: () => navigation.isFocused() && AppState.currentState === "active" && !composer.current(), land, reminded }), [session, navigation, land, reminded]);
  const takeLanding = useCallback(() => {
    const landing = session.takeLanding();
    if (landing) land(landing);
  }, [session, land]);
  const choose = useCallback((optionId: string, token: string) => {
    if (!session.choose({ optionId }, token)) return;
    haptic.act();
    Keyboard.dismiss();
    const requestId = session.state().running?.requestId;
    pending.current = requestId ? { kind: "request", id: requestId } : null;
  }, [session]);
  // plan 400 (Astra's review, 22), every question since plan 438: the one just sent, by its request, goes to the top of
  // the page once it's laid out and the room under it lets it; a conversation opened from the past ones, its last
  // question. Read from FlashList's own committed layout, never a row's onLayout, which a recycled row may not send again
  // (Astra's code review, 1, 5 and 6). At once, never animated: a native scroll takes longer than the motion cap (7).
  // A drag, the X or another conversation drops it. FlashList's own `scrollToIndex` makes the scroll: it holds back
  // FlashList's anchoring and draws the rows where it's going first. A bare scroll to an offset, in a long conversation
  // reopened, raced that anchoring as new rows came: the question stayed under the page, or the page scrolled where no
  // rows were drawn yet and showed blank.
  const list = useRef<FlashListRef<ListItem>>(null);
  // `at`: where it last scrolled, `tries` times. A conversation just opened is laid out from estimates, and its rows above
  // are measured only as they come near, so the scroll follows its question until you take the page (a drag, the X, a
  // send, another)
  const pending = useRef<({ kind: "request"; id: string } | { kind: "last" }) & { at?: number; tries?: number } | null>(null);
  const leave = () => void (pending.current = null);
  const [room, setRoom] = useState(0);
  // the way to the answer's end, when it runs on under the composer (both councils): never for the room under it
  const scrolled = useRef(0);
  const [toEnd, setToEnd] = useState(false);
  const measureEnd = () => {
    const l = list.current;
    const end = items.length ? l?.getLayout(items.length - 1) : undefined;
    const below = end && l ? end.y + end.height - (scrolled.current + l.getWindowSize().height) : 0;
    setToEnd((was) => toEndShown(was, below));
  };
  // where the page is, kept as it scrolls (no state: a scroll never draws the page again); the way to the end is asked
  // again once a drag or a fling ends, and as rows are laid out
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => void (scrolled.current = e.nativeEvent.contentOffset.y);
  const scrollEnded = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrolled.current = e.nativeEvent.contentOffset.y;
    measureEnd();
  };
  // FlashList's scroll to a row under way: one at a time. The commits it makes on its way never start another; once it's
  // done, the way to the end tapped meanwhile goes (the latest act wins: the tap dropped the question), or else the page
  // checks its question once more (the latest `place`, with the rows as they are by then). `resized`: the rows grew or
  // shrank under the scroll, which FlashList may have stopped short at their end as it was, while its own offset, written
  // on the way, still reads the place it was sent to (Astra's code review of the fix, 1): the question is sent once more.
  const moving = useRef(false);
  const resized = useRef(false);
  const endNext = useRef(false);
  const placeNow = useRef(() => {});
  const endNow = useRef(() => {});
  const scrollToRow = (l: FlashListRef<ListItem>, index: number, at: { viewOffset?: number; viewPosition?: number }) => {
    moving.current = true;
    resized.current = false;
    const height = l.getChildContainerDimensions().height;
    void l.scrollToIndex({ index, animated: false, ...at }).finally(() => {
      moving.current = false;
      resized.current = Math.abs(l.getChildContainerDimensions().height - height) > 1;
      if (endNext.current) endNow.current();
      else placeNow.current();
    });
  };
  // at once (a native scroll's longer than the motion cap), its last line a little over the composer: the room's row
  // keeps at least that gap, so FlashList, which stops at its rows' end, lets it (Astra's code review of the fix, 3)
  const toTheEnd = () => {
    endNext.current = false;
    const l = list.current;
    if (l && items.length) scrollToRow(l, items.length - 1, { viewPosition: 1, viewOffset: END_GAP });
  };
  const goToEnd = () => {
    pending.current = null;
    setToEnd(false);
    // a scroll under way finishes first, the way to the end after it (Astra's code review of the fix, 2)
    if (moving.current) endNext.current = true;
    else toTheEnd();
  };
  const place = () => {
    const l = list.current;
    if (!l) return;
    measureEnd();
    const page = l.getWindowSize().height;
    const last = lastQuestionAt(items);
    let next = 0;
    // a first question already stands at the top: nothing to make room for (Neon's review)
    if (last) {
      const top = l.getLayout(last);
      const end = l.getLayout(items.length - 1);
      if (!top || !end) return;
      next = footerRoom(page, LEAD, end.y + end.height - top.y);
    }
    // the room first: the scroll waits for its row
    if (Math.abs(next - room) > 1) return setRoom(next);
    const want = pending.current;
    if (!want || page === 0 || moving.current) return;
    const index = want.kind === "request" ? askedAt(items, want.id) : last;
    if (index === null) {
      // the session's own state, not this render's: a commit can come (the keyboard going down as a question's sent)
      // before the page has drawn the question just asked, and that question is still to be brought up
      if (want.kind === "last" || session.state().running?.requestId !== want.id) pending.current = null;
      return;
    }
    const row = l.getLayout(index);
    if (!row) return;
    const offset = row.y + (index === 0 ? 0 : LEAD);
    // the room's row laid out at its new height first: FlashList stops a scroll at its rows' end (Astra's code review, 5)
    if (offset > l.getChildContainerDimensions().height - page + 1) return;
    // where the page stands, not where it was sent: rows measured on the way change the room, and FlashList stops its
    // scroll at the rows' end as they were, short of the question. The same place asked for three times is left be.
    if (!resized.current && Math.abs(l.getAbsoluteLastScrollOffset() - l.getFirstItemOffset() - offset) <= 1) return;
    const tries = want.at !== undefined && Math.abs(want.at - offset) <= 1 ? (want.tries ?? 0) + 1 : 0;
    if (tries >= PLACE_TRIES) return;
    pending.current = { ...want, at: offset, tries };
    scrollToRow(l, index, { viewOffset: index === 0 ? 0 : LEAD });
  };
  useLayoutEffect(() => {
    placeNow.current = place;
    endNow.current = toTheEnd;
  });
  // what the field holds belongs to the conversation shown: the X or another opened starts it empty, a first
  // answer's id doesn't (Astra's code review, 3); one opened from the past ones shows its last question (4)
  const shown = useRef({ conversationId: state.conversationId, opens: pastOpens(session) });
  const shownAt = useRef(pastOpens(session));
  useEffect(() => {
    const now = { conversationId: state.conversationId, opens: pastOpens(session) };
    const was = shown.current;
    shown.current = now;
    if (leftConversation(was, now)) {
      pending.current = null;
      setVisit((v) => v + 1);
    }
    if (openedFromPast(shownAt.current, { ...state, opens: now.opens })) {
      shownAt.current = now.opens;
      pending.current = { kind: "last" };
      // its rows may be committed by now: the next commit may never come
      place();
    }
    // place reads this render's items and room
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, session]);
  // an answer done that runs past the page: the scroll bar shows a moment, so what's below is found
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && !state.running) list.current?.flashScrollIndicators();
    wasRunning.current = !!state.running;
  }, [state.running]);
  const send = useCallback((question: string) => {
    // plan 448: a full address answers a choice that takes one; anything else is a new question, which ends the choice
    const held = session.state().choice;
    const answered = held?.choice.allowEmail && isFullEmail(question.trim()) ? session.choose({ email: question }) : null;
    if (answered === false) return false;
    if (answered === null && (!canAsk(session.state(), question) || !session.ask(question))) return false;
    haptic.act();
    // the answer gets the page (Neon's review)
    Keyboard.dismiss();
    const requestId = session.state().running?.requestId;
    pending.current = requestId ? { kind: "request", id: requestId } : null;
    return true;
  }, [session]);
  const data = useMemo((): ListItem[] => (items.length ? [...items, ROOM] : items), [items]);
  const keyboard = useKeyboardShown();
  const reduced = useReduceMotion();
  const empty = state.turns.length === 0 && !state.running && !state.error && !state.notice && !state.choice && !state.landing;
  // plan 448: the field while a choice is open: an address it takes, or (otherwise) something else to ask
  const choiceField = state.choice ? (state.choice.choice.allowEmail ? (state.choice.choice.options.length ? "orAddress" : "address") : "ask") : null;
  return (
    <>
      {!empty && <HeaderClose onPress={close} />}
      {/* no initials in Ask's bar (owner, plan 438): Settings is on the other tabs */}
      <HeaderActions actions={actions} />
      <KeyboardAvoidingView style={[styles.page, { backgroundColor: p.bg }]} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={header}>
        <FlashList
          ref={list}
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          // dragging the answer puts the keyboard away without leaving Ask
          keyboardDismissMode="interactive"
          onScrollBeginDrag={leave}
          onScroll={onScroll}
          onScrollEndDrag={scrollEnded}
          onMomentumScrollEnd={scrollEnded}
          onCommitLayoutEffect={place}
          style={{ backgroundColor: p.bg }}
          contentContainerStyle={items.length ? styles.turns : styles.content}
          data={data}
          extraData={room}
          keyExtractor={(i) => i.key}
          getItemType={(i) => i.kind}
          ListEmptyComponent={
            empty ? (
              // the empty page, all of it, puts the keyboard away when tapped (nothing on it scrolls to drag it down)
              // a little over the middle, where the eye takes it as centered (less with the keyboard up): Neon's review
              <Pressable accessible={false} onPress={Keyboard.dismiss} style={[styles.emptyPage, { paddingBottom: keyboard ? 16 : 48 }]}>
                <AskIcon size={32} color={p.ink3} />
                <Text style={[type.callout, styles.emptyLine, { color: p.ink2 }]}>{t("mobile.ask.emptyTitle")}</Text>
              </Pressable>
            ) : null
          }
          renderItem={({ item, index }) =>
            item.kind === "room" ? <View style={{ height: room + CONTENT_END }} /> : <Row item={item} top={index === 0} onRetry={retry} onOlder={older} onSource={openSource} onCite={cite} onChoose={choose} onLanding={takeLanding} />
          }
        />
        {/* what's typed belongs to this conversation: the X, another opened, or another Space's Ask starts the field
            empty (Astra's code review, 4). The same field throughout, never a new one, so its focus is never lost */}
        <View>
          {toEnd && !empty && (
            <Animated.View entering={reduced ? undefined : FadeIn.duration(90)} exiting={reduced ? undefined : FadeOut.duration(90)} pointerEvents="box-none" style={styles.toEndOver}>
              <Pressable {...ripple(p, "icon")} accessibilityRole="button" accessibilityLabel={t("mobile.ask.toEnd")} hitSlop={8} onPress={goToEnd} style={({ pressed }) => [styles.toEnd, { backgroundColor: showsPressed(pressed) ? p.fill : p.bg, borderColor: p.hair }]}>
                <Icon name="down" size={16} color={p.ink2} />
              </Pressable>
            </Animated.View>
          )}
          {/* a question sent asks the follow-up next (both councils): its answer's under way */}
          <Composer
            conversation={followUpKey(session, visit)}
            bottom={bottom}
            first={state.turns.length === 0 && !state.running && !state.choice}
            choice={choiceField}
            running={!!state.running}
            busy={state.opening}
            full={state.turns.length >= ASK_TURNS_MAX}
            notice={state.notice}
            focus={focusAsk}
            onSend={send}
            onStop={stop}
          />
        </View>
      </KeyboardAvoidingView>
    </>
  );
}

type RowProps = { item: AskItem; top: boolean; onRetry: () => void; onOlder: () => void; onSource: (source: AskSourceRef, view: AskSourceView | undefined) => void; onCite: (turnId: number) => (n: number) => void; onChoose: (optionId: string, token: string) => void; onLanding: () => void };

/** a row draws again only when it changed (`sameItem`), never for a word streamed under it: its handlers never change */
const Row = memo(function Row({ item, top, onRetry, onOlder, onSource, onCite, onChoose, onLanding }: RowProps) {
  const p = usePalette();
  switch (item.kind) {
    case "question":
      // yours, as a message: on the right, fitted to its words (Astra, plan 438)
      return (
        <View style={[styles.question, { paddingTop: top ? TOP_GAP : QUESTION_GAP }]}>
          <View style={[styles.bubble, { backgroundColor: p.fill }]}>
            <Text selectable style={[type.body, { color: p.ink }]}>
              {item.text}
            </Text>
          </View>
        </View>
      );
    case "answer":
      // its own Copied, never a recycled cell's (Astra's code review, 6)
      return <Answer key={item.turn.id} turn={item.turn} onCite={onCite(item.turn.id)} />;
    case "check":
      return (
        <View style={styles.status}>
          <Text style={[type.footnote, { color: p.danger }]}>{item.text}</Text>
        </View>
      );
    case "running":
      return <Working running={item.running} />;
    case "source":
      return <SourceRow source={item.source} n={item.n} view={item.view} first={item.n === 1} onPress={() => onSource(item.source, item.view)} />;
    case "older":
      return (
        // the pill at its own width, never the page's (Neon's review)
        <View style={[styles.status, styles.start]}>
          <Pill label={t("ask.older.servers")} icon="history" onPress={onOlder} />
        </View>
      );
    case "choice":
      // plan 448: the trail so far, then what it asks, where the answer would stand
      return (
        <View style={styles.choice}>
          <Trail lines={item.trail} />
          <Text accessibilityRole="header" style={[type.body, styles.lead, { color: p.ink }]}>
            {item.lead}
          </Text>
        </View>
      );
    case "option":
      return <OptionRow option={item.option} of={item.of} onPress={() => onChoose(item.option.id, item.token)} />;
    case "landing":
      return (
        <View style={styles.status}>
          <Text style={[type.subhead, { color: p.ink2 }]}>{item.text}</Text>
          <View style={styles.retry}>
            <Pill filled label={item.action} onPress={onLanding} />
          </View>
        </View>
      );
    case "status":
      return (
        <View style={styles.status}>
          <Text style={[type.footnote, { color: p.ink2 }]}>{item.text}</Text>
          {item.retry && (
            <View style={styles.retry}>
              <Pill label={t("ask.tryAgain")} onPress={onRetry} />
            </View>
          )}
        </View>
      );
  }
}, (was, now) => was.top === now.top && sameItem(was.item, now.item));

/**
 * Plan 448: one of a choice's options, in the source rows' shape (no dividers, 48 pt at least): a person with their tinted
 * face and address; an account with its diamond, its address and when it last wrote to them; an email with its subject
 * and day over who wrote it and its opening words. A tap answers the choice.
 */
function OptionRow({ option: o, of, onPress }: { option: AskChoiceOption; of: "person" | "from" | "source"; onPress: () => void }) {
  const p = usePalette();
  const boot = useBoot();
  const account = o.accountId === undefined ? undefined : boot?.accounts.find((a) => a.id === o.accountId);
  const when = o.at !== undefined ? listDate(o.at) : o.wrote !== undefined ? t("ask.task.choice.wrote", { day: wroteDay(o.wrote) }) : null;
  const under = of === "source" ? [o.detail, o.snippet].filter(Boolean).join(" · ") : o.detail !== o.title ? o.detail : "";
  return (
    <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={[o.title, under, when].filter(Boolean).join(", ")} onPress={onPress} style={({ pressed }) => [styles.source, { backgroundColor: showsPressed(pressed) ? p.fill : p.bg }]}>
      {of === "person" ? (
        <Avatar initials={initials(o.title || o.detail)} color={colorOf(o.detail || o.title)} size={32} />
      ) : of === "from" ? (
        <View style={styles.mark}>
          <View style={[styles.diamond, { backgroundColor: markOf(p, account?.color) }]} />
        </View>
      ) : null}
      <View style={styles.sourceMain}>
        <View style={styles.l1}>
          <Text numberOfLines={1} style={[type.subhead, styles.from, { color: p.ink }]}>
            {o.title}
          </Text>
          {o.at !== undefined && when ? <Text style={[type.footnote, { color: p.snippet }]}>{when}</Text> : null}
        </View>
        {under || (o.wrote !== undefined && when) ? (
          <Text numberOfLines={1} style={[type.subhead, { color: p.ink2 }]}>
            {[under, o.at === undefined ? when : null].filter(Boolean).join(" · ")}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

/**
 * A source as a quiet mail row: its number as the answer cites it, in a small round tile, then who and when over the
 * subject (Neon's review: the number, not a face, ties it to its "[1]"; no dividers, as the Inbox since plan 427).
 */
function SourceRow({ source, n, view, first, onPress }: { source: AskSourceRef; n: number; view: AskSourceView | undefined; first: boolean; onPress: () => void }) {
  const p = usePalette();
  const from = source.fromName || source.fromEmail;
  const gone = view?.state === "gone";
  const where = gone ? t("ask.source.gone") : view?.state === "spam" ? t("ask.source.spam") : view?.state === "trash" ? t("ask.source.trash") : null;
  const subject = source.subject || t("common.noSubject");
  return (
    <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={[t("mobile.ask.source", { n }), from, listDate(source.date), subject, where].filter(Boolean).join(", ")} accessibilityState={{ disabled: gone }} disabled={gone} onPress={onPress} style={({ pressed }) => [styles.source, first && styles.firstSource, { backgroundColor: showsPressed(pressed) ? p.fill : p.bg }]}>
      <View style={[styles.n, { backgroundColor: p.pill }]}>
        <Text style={[styles.nText, { color: gone ? p.ink2 : p.accent }]} allowFontScaling={false}>
          {formatNumber(n)}
        </Text>
      </View>
      <View style={styles.sourceMain}>
        <View style={styles.l1}>
          <Text numberOfLines={1} style={[type.subhead, styles.from, { color: gone ? p.ink2 : p.ink }]}>
            {from}
          </Text>
          <Text style={[type.footnote, { color: p.snippet }]}>{listDate(source.date)}</Text>
        </View>
        <Text numberOfLines={1} style={[type.subhead, { color: p.ink2 }]}>
          {where ?? subject}
        </Text>
      </View>
    </Pressable>
  );
}

/**
 * The composer at the foot (plan 438): the first question on an empty page, a follow-up after. It grows to five lines,
 * Return adds a line, and its round button sends (the accent when there's something to send) or, while an answer
 * runs, stops it. A question stopped before its first word comes back in it, unless something else was typed since
 * (Astra's review, 12). On iOS it stands 12 pt over the floating tab bar while the keyboard is down, and 8 pt over the
 * keyboard while it's up (Android's tab screens end above their bar). Its height lifts the snack over it while the page
 * is shown (`overlayStack`'s foot).
 */
const Composer = memo(function Composer({ conversation, bottom, first, running, busy, full, notice, choice, focus, onSend, onStop }: { conversation: string; bottom: number; first: boolean; running: boolean; busy: boolean; full: boolean; notice: AskState["notice"]; choice: "address" | "orAddress" | "ask" | null; focus: number; onSend: (question: string) => boolean; onStop: () => void }) {
  const p = usePalette();
  // Stop tapped: it fades at once, while the answer's end comes back from the Mac or the phone's engine (Neon's council);
  // still a button, so a stop that didn't reach the engine can be tapped again (Astra's code review, 2)
  const [stopping, setStopping] = useState(false);
  useEffect(() => {
    if (!running) setStopping(false);
  }, [running]);
  const [text, setText] = useState("");
  // another conversation empties it; before the refill, so a stopped question's words still come back (Astra's code review, 4)
  useEffect(() => setText(""), [conversation]);
  useEffect(() => setText((was) => refill(was, notice)), [notice]);
  const keyboard = useKeyboardShown();
  const shown = useIsFocused();
  // the page asked for the keyboard (`focus` counts its asks): taken once the field can be typed in
  const field = useRef<TextInputInstance>(null);
  const wanted = useRef(0);
  useEffect(() => {
    if (focus === wanted.current || full || !shown) return;
    wanted.current = focus;
    field.current?.focus();
  }, [focus, full, shown]);
  const [height, setHeight] = useState(0);
  // the tab screen ends a tab bar's height over the screen's bottom; the floating bar's glass rises the safe area more
  const under = Platform.OS === "ios" && !keyboard ? bottom : 0;
  // what stands over the tab bar's room, which the overlays already keep
  const above = Math.max(0, height - under);
  useEffect(() => {
    overlayStack.measure("foot", shown ? above : 0);
    return () => overlayStack.measure("foot", 0);
  }, [shown, above]);
  const can = !running && !busy && !full && text.trim().length > 0;
  const send = () => {
    if (can && onSend(text)) setText("");
  };
  const placeholder = full ? t("mobile.ask.turnLimit") : choice === "address" ? t("mobile.ask.typeAddress") : choice === "orAddress" ? t("mobile.ask.orTypeAddress") : choice === "ask" ? t("ask.task.field") : first ? t("ask.placeholder") : t("ask.followUp");
  // plan 448 (Codex 11): while a choice is open Return does what Send does (an address answers it, anything else asks
  // anew: Codex's code review, 12); otherwise Return adds a line
  const address = choice === "address" || choice === "orAddress";
  return (
    <View onLayout={(e) => setHeight(e.nativeEvent.layout.height)} style={[styles.foot, { paddingBottom: keyboard ? 8 : 12 + under, backgroundColor: p.bg }]}>
      <View style={[styles.box, { backgroundColor: p.fill, borderColor: p.hair }]}>
        <TextInput
          ref={field}
          accessibilityLabel={choice ? placeholder : first ? t("ai.ask.title") : t("ask.followUp")}
          value={text}
          onChangeText={setText}
          placeholder={placeholder}
          placeholderTextColor={p.snippet}
          editable={!full}
          maxLength={ASK_QUESTION_MAX}
          multiline
          submitBehavior={choice ? "submit" : "newline"}
          onSubmitEditing={choice ? send : undefined}
          autoCapitalize={address ? "none" : "sentences"}
          autoCorrect={!address}
          // five lines, then it scrolls: the platform's own line at the system's text size (Astra's code review, 8)
          style={[type.body, styles.field, { color: p.ink, maxHeight: 5 * (type.body.lineHeight ?? 22) * PixelRatio.getFontScale() + 2 * FIELD_PAD }]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={running ? t("mobile.ask.stopAnswer") : t("common.send")}
          accessibilityState={{ disabled: !running && !can }}
          disabled={!running && !can}
          hitSlop={6}
          onPress={
            running
              ? () => {
                  setStopping(true);
                  onStop();
                }
              : send
          }
          style={({ pressed }) => [styles.send, { backgroundColor: running ? p.ink : can ? p.accent : p.hair }, (stopping || showsPressed(pressed)) && styles.sendPressed]}
        >
          {/* Stop in ink, not the accent: it ends something, it sends nothing (Neon's review) */}
          {running ? <View style={[styles.stopMark, { backgroundColor: p.bg }]} /> : <Icon name="send" size={16} color={can ? p.onAccent : p.ink2} />}
        </Pressable>
      </View>
    </View>
  );
});

/** the list's own end, under the last turn's room */
const CONTENT_END = 24;
/** the field's own padding, top and bottom: 44 pt with one line */
const FIELD_PAD = 11;
/** what the way to the end leaves under the answer's last line */
const END_GAP = 16;

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { flexGrow: 1, paddingBottom: CONTENT_END },
  // the turns' end is the room's row, never padding: FlashList scrolls no further than its rows
  turns: { flexGrow: 1 },
  emptyPage: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: metrics.gutter },
  emptyLine: { marginTop: 12, maxWidth: 280, textAlign: "center" },
  question: { paddingHorizontal: metrics.gutter, alignItems: "flex-end" },
  bubble: { maxWidth: "80%", borderRadius: 20, paddingHorizontal: 16, paddingVertical: 10 },
  status: { paddingHorizontal: metrics.gutter, paddingTop: 12 },
  start: { alignItems: "flex-start" },
  retry: { flexDirection: "row", marginTop: 8 },
  source: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, paddingVertical: 6, paddingHorizontal: metrics.gutter },
  firstSource: { marginTop: 8 },
  choice: { paddingHorizontal: metrics.gutter, paddingTop: 16, paddingBottom: 6 },
  lead: { fontWeight: "500" },
  // a diamond in a face's box, so the names start where a face's row's do
  mark: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  diamond: { width: 9, height: 9, borderRadius: 1.5, transform: [{ rotate: "45deg" }] },
  n: { width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  nText: { fontSize: 12, fontWeight: "600" },
  sourceMain: { flex: 1, minWidth: 0 },
  l1: { flexDirection: "row", alignItems: "baseline", gap: 6 },
  from: { flex: 1, fontWeight: "600" },
  foot: { paddingHorizontal: metrics.gutter, paddingTop: 8 },
  // concentric: a 32 pt button 6 pt inside a 44 pt pill, one hairline rim (Neon's review)
  box: { flexDirection: "row", alignItems: "flex-end", minHeight: 44, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth },
  field: { flex: 1, paddingLeft: 16, paddingRight: 8, paddingTop: FIELD_PAD, paddingBottom: FIELD_PAD },
  send: { width: 32, height: 32, borderRadius: 16, margin: 6, alignItems: "center", justifyContent: "center" },
  stopMark: { width: 12, height: 12, borderRadius: 3 },
  sendPressed: { opacity: 0.6 },
  // over the composer, 8 pt above it, in the middle (Astra's council)
  toEndOver: { position: "absolute", left: 0, right: 0, bottom: "100%", alignItems: "center", paddingBottom: 8 },
  // lifted a little off the words it floats over, or it reads as part of them
  toEnd: { width: 32, height: 32, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center", shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  gateLine: { textAlign: "center", marginTop: 8 },
  gateWay: { marginTop: 20 },
});
