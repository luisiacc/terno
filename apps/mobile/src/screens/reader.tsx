import { formatBytes } from "@terno/client/format";
import { threadsChanged } from "@terno/client/query";
import { splitTextQuote } from "@terno/client/quote";
import { spamConversation } from "@terno/client/remote-consent";
import type { ListPlace } from "@terno/client/thread-actions";
import { messageParts, type AttachmentInfo, type MessageDetail, type ThreadDetail } from "@terno/core";
import type { Draft, ScheduledInfo } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { Stack, useFocusEffect, useIsPreview, useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentRef } from "react";
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { useHeaderHeight } from "expo-router/react-navigation";
import { actHold, type ActHold } from "../lib/act-hold";
import { openAttachment } from "../lib/attachment-open";
import { identitiesIn, ownAddresses } from "@terno/client/compose-fields";
import { offersReplyAll } from "../lib/compose-open";
import { composer } from "../lib/composer";
import { outsideSpace, readOnOpen } from "../lib/read-on-open";
import { readerAnchor } from "../lib/reader-anchor";
import { useInvitationsRead } from "../lib/invitations";
import { conversationInvitationKey } from "@terno/client/invitations";
import { useShown } from "../lib/use-shown";
import { useSpace } from "../lib/space";
import { messageOfParam, newCategoryHref, placeOfParam, type ListTab } from "../routes";
import { useBoot } from "../lib/boot";
import { useRpc } from "../lib/use-rpc";
import { useClient } from "../client-context";
import { metrics, OffField, usePalette } from "../theme";
import { Empty } from "../ui/empty";
import { FailedLine } from "../ui/failed-line";
import { Icon } from "../ui/icon";
import { Pill, ripple, showsPressed } from "../ui/kit";
import { MailFrame, openWebLink } from "../ui/mail-frame";
import { AiCardView, GROW, useReaderAi, type ReaderAiHandle } from "../ui/reader-ai";
import { ReaderAnswers } from "../ui/reader-answers";
import { InvitationLines } from "../ui/invitation-line";
import { backBelow, ReaderToolbar } from "../ui/reader-toolbar";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { articleOf } from "../ui/reader-byline";
import { ReaderTop } from "../ui/reader-top";
import { useReduceMotion } from "../ui/reduce-motion";
import { snack } from "../ui/snack-store";
import { ThreadFollowups } from "../ui/thread-followups";
import { useHeldBackTurn, useScheduledMenu } from "../ui/scheduled-menu";
import { draftOrNew, draftToOpen } from "../lib/draft-open";
import { scheduledLabel } from "../lib/scheduled";
import { reminderShort } from "@terno/client/when";
import { useHidesTabBar } from "../ui/tab-bar";
import { useOwnedMenu, type MenuEntry } from "../ui/menu-store";
import { MessageHeader } from "../ui/message-header";
import { PersonMenuOwner } from "../ui/person-card";
import { moveEntry, readerMore, threadMenu, type ThreadActs } from "../ui/thread-menu";
import type { ReaderLink } from "../lib/reader-protocol";
import { notices } from "../host/phone-notices";
import { type } from "../ui/type";
import { haptic } from "../lib/haptics";
import { useBackByHand, useConversationFeedback } from "../lib/nav-feedback";
import { readerExit } from "../lib/reader-exit";

/**
 * The conversation (design 04-reader), pushed with iOS's own transition in whichever tab's stack opened it: its subject,
 * then every message, oldest first. A message opens unread or last, the rest show who and a line (the desktop's
 * `opensAt`), a tap opens or closes one. HTML mail shows in its own closed-down WebView (`MailFrame`), plain text
 * natively, each with its quoted history folded (plan 318) and its files listed to open in place. The toolbar acts on
 * the conversation as its row's menu does, from the list it was opened from (`from`), and goes back once it's left that
 * list (iOS Mail's). Opening it marks it read, once, as the desktop does; the lists under it follow from their answers.
 * Opening it and leaving it by Back are felt and heard (plan 437). Always on plain paper, its preview over a list in Fun
 * mode too (plan 530).
 */
export function Reader({ tab }: { tab: ListTab }) {
  return (
    <OffField>
      <Page tab={tab} />
    </OffField>
  );
}

function Page({ tab }: { tab: ListTab }) {
  const p = usePalette();
  const router = useRouter();
  const client = useClient();
  const boot = useBoot();
  const navigation = useNavigation();
  const { id, from, message } = useLocalSearchParams<{ id: string; from?: string; message?: string }>();
  const threadId = Number(id);
  const valid = Number.isInteger(threadId) && threadId > 0;
  const { data, error } = useRpc("threads.get", valid ? { threadId } : null, [threadsChanged([threadId])]);
  // only opening it reads it: never a long press's preview, nor the screen the preview loads under it before it's
  // opened, which isn't focused (Astra's review of plan 397 step 1, 11; seen on the simulator)
  const preview = useIsPreview();
  // the reader's toolbar takes the bottom (never in a preview, which has none)
  useHidesTabBar(!preview);
  const unread = data?.thread.unread === true;
  const loaded = data !== undefined;
  // plan 382 (Astra's review, 9): a conversation outside the space (switched with it open) isn't shown, read or acted on
  const { ids } = useSpace();
  const outside = data !== undefined && outsideSpace(ids, data.thread.accountId);
  // plan 437: opening it, loaded and here for real, is felt and heard (leaving it by Back too: `ScreenFeedback`)
  useConversationFeedback(valid && loaded && !preview && !outside);
  const looked = useRef(false);
  // a new opening (back to it from a pushed screen) reads it again
  useFocusEffect(useCallback(() => () => void (looked.current = false), []));
  useFocusEffect(
    useCallback(() => {
      const at = readOnOpen(looked.current, { loaded, unread, preview, outside });
      const opened = at.looked && !looked.current;
      looked.current = at.looked;
      // a failure leaves it unread, as it was
      if (at.mark) client.call("threads.act", { threadIds: [threadId], action: "markRead" }).catch(() => {});
      // plan 381 §4: opened, its notifications go, as reading it in Apple Mail takes them away
      if (opened) void notices?.sweepThreads([threadId]);
    }, [client, loaded, unread, threadId, preview, outside]),
  );
  // back to the list it came from, now the space's
  useEffect(() => {
    if (!outside || preview || !navigation.isFocused()) return;
    if (router.canGoBack()) router.back();
    else router.replace("/mail");
  }, [outside, preview, navigation, router]);
  const listed = useMemo(() => placeOfParam(from), [from]);
  // its drafts, read again as a composer closes (no event says the phone's own saves: Astra's step 4 review, 5, 15), or a
  // change to this conversation (a send), never to every other one a download brings (plan 425)
  const touched = useSyncExternalStore(composer.subscribe, composer.touched);
  // plan 449 §5: its scheduled replies and forwards, read only while it's open; its drafts read again as one is scheduled
  // or comes back (a cancel says no `drafts`: Codex 7)
  const scheduledRead = useRpc("scheduled.list", valid && !preview ? {} : null, ["scheduled"]);
  const scheduledSnap = scheduledRead.data;
  const scheduledHere = useMemo(() => (scheduledSnap?.items ?? []).filter((s) => s.threadId === threadId).sort((a, b) => a.sendAt - b.sendAt), [scheduledSnap, threadId]);
  const heldBack = useHeldBackTurn(scheduledSnap);
  const { data: allDrafts, error: draftsError } = useRpc("drafts.list", valid && !preview ? {} : null, ["drafts", threadsChanged([threadId])], touched + heldBack);
  const drafts = useMemo(() => (allDrafts ?? []).filter((d) => d.threadId === threadId).sort((a, b) => b.updatedAt - a.updatedAt), [allDrafts, threadId]);
  // the AI card prepares nothing until it knows whether there's a draft here (a list that couldn't be read says none)
  const draftsRead = allDrafts !== undefined || draftsError !== null;
  // the AI card's: what Reply opened by hand tells it (plan 380 §4)
  const ai = useRef<ReaderAiHandle | null>(null);
  // plan 436: Back in the bottom bar where it shows (iOS 18+, Android), never in a preview; it and an act's leaving are one
  // exit, taken once (`readerExit`)
  const below = backBelow();
  const felt = useBackByHand();
  const [exit] = useState(() =>
    readerExit({ focused: () => navigation.isFocused(), canGoBack: () => router.canGoBack(), back: () => router.back(), home: () => router.replace("/mail"), felt }),
  );
  const back = useCallback(() => exit(true), [exit]);
  if (outside) {
    return (
      <>
        <Stack.Screen options={{ title: "", headerLargeTitleEnabled: false, headerShown: true }} />
        <Empty text={t("mobile.reader.otherSpace")}>
          <Pill filled label={t("review.empty.inbox")} onPress={() => router.replace("/mail")} />
        </Empty>
      </>
    );
  }
  if (!valid || (error && !data)) {
    // a link to a conversation that isn't here (gone, or a stale deep link): say so, and the way back
    return (
      <>
        {/* shown again: a load that failed may have started bare (Astra's code review, 2) */}
        <Stack.Screen options={{ title: "", headerLargeTitleEnabled: false, headerShown: true }} />
        <Empty text={t("mobile.reader.missing")}>
          <Pill filled label={t("review.empty.inbox")} onPress={() => router.replace("/mail")} />
        </Empty>
      </>
    );
  }
  // plan 436: where Back is in the bar the page has no header; it starts under the status bar, which fades over it
  const bare = below && !preview;
  return (
    // never flattened away, or VoiceOver's escape goes with it (Astra's code review, 5)
    <View collapsable={false} style={styles.screen} onAccessibilityEscape={bare ? back : undefined}>
      <Stack.Screen options={{ title: "", headerLargeTitleEnabled: false, ...(below ? { headerShown: false } : {}) }} />
      {!data ? (
        <>
          <View style={[styles.wait, { backgroundColor: p.bg }]}>
            <ActivityIndicator accessibilityLabel={t("mobile.loading")} />
          </View>
          {/* a slow load still has its way back (Codex's critique, 2) */}
          {bare && <ReaderToolbar id={threadId} buttons={[]} back={back} />}
        </>
      ) : (
        <>
          <Conversation data={data} at={messageOfParam(message)} personTab={preview ? null : tab} inert={preview} bare={bare} drafts={drafts} draftsRead={draftsRead} draftsFailed={draftsError !== null} scheduled={scheduledHere} scheduledFailed={scheduledRead.error ? { text: scheduledRead.error, retry: () => void scheduledRead.refresh() } : null} ai={preview ? null : ai} remoteImages={boot?.settings.remoteImages ?? "ask"} appearance={boot?.settings.htmlMailAppearance ?? "auto"} />
          {/* back only from this screen while it's shown: a slow act answered after the user left goes nowhere (review, 7) */}
          {!preview && <Toolbar data={data} draft={drafts[0] ?? null} ai={ai} within={ids} back={bare ? back : null} acts={{ client, boot, place: listed ?? placeOf(data.thread), list: null, left: () => exit(false), newCategory: (id) => router.push(newCategoryHref(id)) }} />}
        </>
      )}
      {bare && <TopFade />}
    </View>
  );
}

/** where a reader opened without its list (a deep link) acts from: where the conversation is */
const placeOf = (thread: ThreadDetail["thread"]): ListPlace => ({ view: thread.inTrash ? "trash" : thread.inSpam ? "spam" : thread.inInbox ? "inbox" : "all", categoryId: null, reviewCategoryId: null, folder: null, query: "" });

/**
 * a toolbar button's act, felt as it's tapped: Delete firmer than the rest (plan 399 §5). A tap while another act runs
 * (before the buttons are shown disabled) is refused, unfelt (plan 400, Astra's review, 14)
 */
const felt = (e: MenuEntry, hold: ActHold): MenuEntry => {
  const run = e.onPress;
  if (!run) return e;
  return {
    ...e,
    onPress: () => {
      if (hold.held()) return;
      (e.destructive ? haptic.destructive : haptic.act)();
      run();
    },
  };
};

function Toolbar({ data, draft, ai, within, back, acts: given }: { data: ThreadDetail; draft: Draft | null; ai: { current: ReaderAiHandle | null }; within: readonly number[] | null; back: (() => void) | null; acts: ThreadActs }) {
  const thread = data.thread;
  // plan 400 (Astra's review, 14): while an act runs the toolbar's buttons are disabled, so nothing is done twice; a
  // failure keeps the conversation (its snack says why), one that took it out of the list goes back as it did
  const [busy, setBusy] = useState(false);
  const [hold] = useState(() => actHold(setBusy));
  const acts: ThreadActs = { ...given, running: hold.run };
  const place = threadMenu(thread, acts, "place");
  const move = moveEntry(thread, acts);
  const accounts = acts.boot?.accounts ?? [];
  // a reply already begun here goes on where it was left (review, 15)
  const write = (kind: "reply" | "replyAll" | "forward") => () => {
    // they're writing it themselves: a reply being prepared stops (plan 380 §4)
    ai.current?.composing();
    if (!draft) return void composer.open(acts.client, { kind, detail: data }, accounts, within);
    // the draft as stored now (plan 449, Codex review 10): one scheduled, sent or deleted since isn't reopened; a new one is begun
    void acts.client.call("drafts.list", {}).then(
      (now) => {
        const req = draftOrNew(now, draft.id, { kind, detail: data });
        if (req) void composer.open(acts.client, req, accounts, within);
        else snack.error(t("mobile.drafts.openFailed"));
      },
      () => snack.error(t("mobile.drafts.openFailed")),
    );
  };
  // one Reply button (the owner, 2026-12-12): to everyone on the conversation when there's more than the sender, else to
  // the sender; Move to and Forward lead More, with Reply to the sender alone when the button replies to all
  const all = offersReplyAll(data, accounts);
  const reply: MenuEntry = all
    ? { key: "replyAll", label: t("compose.bar.replyAll"), icon: "replyAll", onPress: write("replyAll") }
    : { key: "reply", label: t("compose.form.replyEmpty"), icon: "reply", onPress: write("reply") };
  const lead: MenuEntry[] = [
    ...(move ? [move] : []),
    { key: "forward", label: t("compose.form.forwardEmpty"), icon: "forward", onPress: write("forward") },
    ...(all ? [{ key: "reply", label: t("compose.form.replyEmpty"), icon: "reply" as const, onPress: write("reply") }] : []),
  ];
  // the place's first two acts as buttons (Archive, Delete; Not spam …), Reply, then More
  const buttons = [...place.slice(0, 2).map((e) => felt(e, hold)), reply, { key: "more", label: t("threadMenu.more"), icon: "more" as const, choices: readerMore(thread, acts, place, lead) }];
  return <ReaderToolbar id={thread.id} buttons={buttons} disabled={busy} back={back} />;
}

/**
 * `ai`: the AI card's handle, null in a preview (which asks no AI: plan 380, nothing starts from a screen that isn't open).
 * `at`: a message asked for (an Ask source's), open and scrolled to once it's laid out, and kept there while what's above
 * it grows, until the user takes the scroll view (plan 400, Astra's review, 13: `readerAnchor`).
 */
function Conversation({ data, at, personTab, inert, bare, drafts, draftsRead, draftsFailed, scheduled, scheduledFailed, ai, remoteImages, appearance }: { data: ThreadDetail; at: number | null; personTab: ListTab | null; inert: boolean; bare: boolean; drafts: readonly Draft[]; draftsRead: boolean; draftsFailed: boolean; scheduled: readonly ScheduledInfo[]; scheduledFailed: { text: string; retry: () => void } | null; ai: { current: ReaderAiHandle | null } | null; remoteImages: "ask" | "always"; appearance: "auto" | "paper" }) {
  const p = usePalette();
  const client = useClient();
  const boot = useBoot();
  const { ids } = useSpace();
  const { thread, messages } = data;
  // yours, however it's spelled, and any alias the conversation shows you sending as (Reply's rule: Astra's review of plan 422, 3)
  const mine = useMemo(() => identitiesIn(data, ownAddresses(boot?.accounts ?? [])), [data, boot]);
  const last = messages[messages.length - 1];
  // plan 467: its invitations read when it's really opened and in front, again as it comes back into view (Codex's critique 3, 4)
  const inFront = useShown();
  useInvitationsRead(client, thread.id, conversationInvitationKey(messages), !inert && inFront);
  const opensAt = (m: MessageDetail) => !m.isRead || m.id === last?.id || m.id === at;
  // each message keeps how it first showed: reading it (which this screen does) never folds it away
  const [shown, setShown] = useState(() => new Map(messages.map((m) => [m.id, opensAt(m)])));
  const [toggled, setToggled] = useState<ReadonlyMap<number, boolean>>(new Map());
  useEffect(() => {
    const unseen = messages.filter((m) => !shown.has(m.id));
    if (unseen.length) setShown(new Map([...shown, ...unseen.map((m) => [m.id, opensAt(m)] as const)]));
  }, [messages]);
  const isOpen = (m: MessageDetail) => toggled.get(m.id) ?? shown.get(m.id) ?? opensAt(m);
  const spam = spamConversation(thread);
  // a body the user opens fades in (plan 400, Astra's review, 14); none as the conversation first shows
  const reduced = useReduceMotion();
  // the message asked for, under the bar (iOS lays the content under it, inset by its height), held there
  const scroll = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const [anchor] = useState(readerAnchor);
  // plan 380 §4 and 462 §5: the summary under the subject, the reply answers under the last message (null `ai`: a preview);
  // plan 477 §3, §4: the page glides as the summary's words come and the answers come in, only in front, and the page
  // not while the anchor still holds a message in place
  const readerAi = useReaderAi(data, draftsRead ? drafts : null, ai, draftsFailed, { inFront, holds: anchor.holds });
  const moves = readerAi.growing ? GROW : undefined;
  const header = useHeaderHeight();
  const insets = useSafeAreaInsets();
  // the page runs under what covers its top: the header, or with none the status bar (plan 436, Codex's critique, 4); on
  // Android the content is padded below the status bar, on iOS the automatic inset does it
  const inset = bare ? insets.top : Platform.OS === "ios" ? header : 0;
  // plan 436: a conversation of one message opens like its row, its sender over the subject; of several, each keeps its own
  const lead = messages.length === 1 ? messages[0]! : null;
  // plan 440: one message of a newsletter reads as an article (Byline); a reply to one makes it a conversation
  const news = articleOf(data);
  // a sender's card is the conversation's: a reply arriving (the lead header gone) never closes it (Astra's code review, 7)
  const cards = useOwnedMenu(thread.id);
  const to = (y: number | null) => {
    if (y !== null) scroll.current?.scrollTo({ y, animated: false });
  };
  const reached = (y: number) => to(anchor.placed(y, inset));
  // plan 445: a message's sender icon, as the desktop's reader: never in spam, never for someone writing as a person (your
  // own, or a person conversation's mail that isn't from a list: plan 158)
  // as stored now (Codex 7): one since scheduled, sent or deleted opens nothing, and says so
  const openDraft = async (id: number) => {
    const next = draftToOpen(await client.call("drafts.list", {}).catch(() => null), id);
    if (next.kind === "open") void composer.open(client, { kind: "draft", draft: next.draft }, boot?.accounts ?? [], ids);
    else snack.error(t(next.kind === "gone" ? "mobile.drafts.gone" : "mobile.drafts.openFailed"));
  };
  const icon = (m: MessageDetail) => !spam && m.isSpam !== true && !m.isSent && !(thread.person === true && m.listId === null);
  return (
    <PersonMenuOwner.Provider value={cards}>
      <ScrollView
        ref={scroll}
        contentInsetAdjustmentBehavior="automatic"
        style={{ backgroundColor: p.bg }}
        contentContainerStyle={[styles.page, bare && { paddingTop: (Platform.OS === "android" ? insets.top : 0) + TOP }]}
        onContentSizeChange={at === null ? undefined : () => to(anchor.resized(inset))}
        onTouchStart={anchor.release}
        onScrollBeginDrag={anchor.release}
        onMomentumScrollBegin={anchor.release}
        // a tap on the status bar takes the reader to the top: the user's own move too (Astra's code review of plan 400, 7)
        onScrollToTop={anchor.release}
      >
        <ReaderTop subject={thread.subject} lead={lead} article={news} placed={lead?.id === at ? reached : undefined} personTab={personTab} mine={mine} inert={inert} icon={lead !== null && icon(lead)} />
        <AiCardView summary={readerAi.summary} onRetry={readerAi.retry} growing={readerAi.growing} messages={messages} />
        {/* plan 380 §7: the conversation's follow-ups, under where its summary card sits */}
        <Animated.View layout={moves}>
          <ThreadFollowups thread={thread} messages={messages} />
        </Animated.View>
        {messages.map((m, i) => (
          <Message key={m.id} message={m} first={i === 0} lead={lead !== null} inert={inert} onPlaced={m.id === at && !lead ? reached : undefined} open={lead !== null || isOpen(m)} fades={!reduced && toggled.get(m.id) === true} toggle={() => setToggled(new Map(toggled).set(m.id, !isOpen(m)))} spam={spam || m.isSpam === true} icon={icon(m)} remoteImages={remoteImages} appearance={appearance} personTab={personTab} mine={mine} moves={moves} />
        ))}
        {/* plan 462 §5: what a reply could say, under the last message; never while drafting. Plan 477 §4: answers
            prepared while it was open come in one after another */}
        <Animated.View layout={moves}>
          <ReaderAnswers reply={readerAi.reply} onAnswer={readerAi.answer} arrives={!reduced && readerAi.answersArrive} />
        {drafts.map((d) => (
          <Pressable
            {...ripple(p)}
            key={d.id}
            accessibilityRole="button"
            accessibilityLabel={`${t("compose.draft")}, ${d.bodyText.trim()}`}
            onPress={() => void openDraft(d.id)}
            style={({ pressed }) => [styles.message, styles.draft, { borderTopColor: p.hair, backgroundColor: showsPressed(pressed) ? p.fill : p.bg }]}
          >
            <Text style={[styles.draftLabel, { color: p.danger }]}>{t("compose.draft")}</Text>
            <Text numberOfLines={2} style={[styles.snippet, { color: p.ink2 }]}>
              {d.bodyText.trim() || t("compose.bodyPlaceholder.reply")}
            </Text>
          </Pressable>
        ))}
        {scheduled.map((s) => (
          <ScheduledLine key={s.draftId} send={s} />
        ))}
        {/* what's scheduled here couldn't be read: a reply scheduled would show in neither place (Codex review 10) */}
        {scheduledFailed ? <FailedLine text={scheduledFailed.text} onRetry={scheduledFailed.retry} /> : null}
        </Animated.View>
      </ScrollView>
    </PersonMenuOwner.Provider>
  );
}

/** Plan 449 §5: a reply or forward of this conversation scheduled here: one quiet line, its menu on a tap */
function ScheduledLine({ send }: { send: ScheduledInfo }) {
  const p = usePalette();
  const { ids } = useSpace();
  const menu = useScheduledMenu(send.draftId, ids);
  return (
    <Pressable
      {...ripple(p)}
      accessibilityRole="button"
      accessibilityLabel={scheduledLabel(send)}
      onPress={() => menu.open(send)}
      style={({ pressed }) => [styles.message, styles.draft, styles.scheduled, { borderTopColor: p.hair, backgroundColor: showsPressed(pressed) ? p.fill : p.bg }]}
    >
      <Icon name="later" size={15} color={send.error || send.unsure ? p.danger : p.accent} />
      <Text numberOfLines={1} style={[type.subhead, { color: p.ink2 }]}>
        <Text style={[styles.draftLabel, { color: send.error || send.unsure ? p.danger : p.accent }]}>{t("sendLater.reader")}</Text>
        {` · ${reminderShort(send.sendAt)}${send.unlessReply ? ` · ${t("sendLater.unlessReplyStrip")}` : ""}`}
      </Text>
    </Pressable>
  );
}

/** `fades`: its body was opened by a tap, and fades in as it shows (never under Reduce Motion); `moves`: it glides as the summary above it grows (plan 477 §3) */
/**
 * One message: who and when, the sender's address under their name while it's open (the owner, 2026-12-12), its body.
 * A long press on who sent it opens their page (what's open between you, your conversations), as the desktop's card does;
 * never for one of your own addresses (there's no page of you).
 */
function Message({ message, first, lead, inert, onPlaced, open, fades, toggle, spam, icon, remoteImages, appearance, personTab, mine, moves }: { message: MessageDetail; first: boolean; lead: boolean; inert: boolean; onPlaced: ((y: number) => void) | undefined; open: boolean; fades: boolean; toggle: () => void; spam: boolean; icon: boolean; remoteImages: "ask" | "always"; appearance: "auto" | "paper"; personTab: ListTab | null; mine: (email: string) => boolean; moves: typeof GROW | undefined }) {
  const p = usePalette();
  const files = useMemo(() => messageParts(message.bodyHtml, message.attachments).files, [message.bodyHtml, message.attachments]);
  const client = useClient();
  const boot = useBoot();
  const { ids } = useSpace();
  const onLink = useCallback(
    (link: ReaderLink) => {
      // an address starts a message to it, from the account it came to (plan 284); a page opens in the browser
      if (link.kind === "web") openWebLink(link.href);
      else void composer.open(client, { kind: "new", accountId: message.accountId, to: link.to, subject: link.subject }, boot?.accounts ?? [], ids);
    },
    [client, boot, message.accountId, ids],
  );
  return (
    <Animated.View layout={moves} onLayout={onPlaced && ((e) => onPlaced(e.nativeEvent.layout.y))} style={[styles.message, lead && styles.leadMessage, !first && { borderTopColor: p.hair, borderTopWidth: StyleSheet.hairlineWidth }]}>
      {/* the one message's header leads the page, over the subject (plan 436) */}
      {!lead && <MessageHeader message={message} open={open} toggle={toggle} personTab={personTab} mine={mine} inert={inert} icon={icon} />}
      {open && (
        <Animated.View entering={fades ? OPENS : undefined} style={!lead && styles.body}>
          {/* plan 467: an invitation's line, never in a preview */}
          {!inert && <InvitationLines message={message} />}
          {message.bodyHtml ? <MailFrame message={message} spam={spam} remoteImages={remoteImages} appearance={appearance} onLink={onLink} /> : <PlainBody text={message.bodyText ?? message.snippet} />}
          {files.length > 0 && <Files message={message} files={files} />}
        </Animated.View>
      )}
    </Animated.View>
  );
}

/** a body the user opens: its opacity alone, within the motion cap; its header stays still (plan 400, Astra's review, 14) */
const OPENS = FadeIn.duration(80);

/** plan 436: the page's own space above its first line, under the status bar */
const TOP = 10;
/** how far under the status bar the page fades out of sight */
const FADE = 16;

/** plan 436 (Neon's critique, 5): the status bar over a page with no header, the page's colour fading into the page */
function TopFade() {
  const p = usePalette();
  const top = useSafeAreaInsets().top;
  return (
    <View pointerEvents="none" style={[styles.fade, { height: top + FADE }]}>
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
            <Stop offset={top / (top + FADE)} stopColor={p.bg} stopOpacity={1} />
            <Stop offset={1} stopColor={p.bg} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill="url(#fade)" />
      </Svg>
    </View>
  );
}

/** a plain-text message, its quoted history folded until asked (plan 318) */
function PlainBody({ text }: { text: string }) {
  const p = usePalette();
  const [shown, setShown] = useState(false);
  const { main, quoted } = useMemo(() => splitTextQuote(text.trim()), [text]);
  return (
    <>
      <Text selectable style={[styles.text, { color: p.inkRead }]}>
        {(main || quoted).trim()}
      </Text>
      {main && quoted ? (
        <>
          <View style={styles.pills}>
            <Pill label={shown ? t("reader.quote.hide") : t("reader.quote.show")} expanded={shown} onPress={() => setShown((s) => !s)} />
          </View>
          {shown && (
            <Text selectable style={[styles.text, styles.quoted, { color: p.ink2, borderLeftColor: p.hair }]}>
              {quoted.trim()}
            </Text>
          )}
        </>
      ) : null}
    </>
  );
}

/** a message's files: each opens in place (Quick Look on iOS), read from the engine as it's tapped */
function Files({ message, files }: { message: MessageDetail; files: readonly AttachmentInfo[] }) {
  const p = usePalette();
  const client = useClient();
  const [opening, setOpening] = useState<number | null>(null);
  const open = (a: AttachmentInfo) => {
    if (!a.assetId || opening !== null) return;
    setOpening(a.id);
    openAttachment(client, message.accountId, { assetId: a.assetId, filename: a.filename, mime: a.mime, size: a.size })
      .catch(() => snack.error(t("attachments.openFailed", { name: a.filename })))
      .finally(() => setOpening(null));
  };
  return (
    <View accessibilityRole="list" accessibilityLabel={t("reader.attachments")} style={[styles.files, { borderColor: p.hair }]}>
      {files.map((a, i) => (
        <Pressable {...ripple(p)} key={a.id} accessibilityRole="button" accessibilityLabel={t("attachments.open", { name: a.filename })} accessibilityState={{ disabled: !a.assetId, busy: opening === a.id }} disabled={!a.assetId} onPress={() => open(a)} style={({ pressed }) => [styles.file, i > 0 && { borderTopColor: p.hair, borderTopWidth: StyleSheet.hairlineWidth }, showsPressed(pressed) && { backgroundColor: p.fill }]}>
          <Icon name="attachment" size={18} color={p.ink2} />
          <Text numberOfLines={1} style={[styles.fileName, { color: a.assetId ? p.ink : p.ink2 }]}>
            {a.filename}
          </Text>
          {opening === a.id ? <ActivityIndicator /> : <Text style={[styles.fileSize, { color: p.ink2 }]}>{formatBytes(a.size)}</Text>}
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  page: { paddingHorizontal: metrics.gutter, paddingBottom: 40 },
  wait: { flex: 1, alignItems: "center", justifyContent: "center" },
  message: { paddingVertical: 14 },
  leadMessage: { paddingTop: 4 },
  fade: { position: "absolute", top: 0, left: 0, right: 0 },
  draft: { borderTopWidth: StyleSheet.hairlineWidth, gap: 2 },
  draftLabel: { ...type.subhead, fontWeight: type.headline.fontWeight },
  scheduled: { flexDirection: "row", alignItems: "center", gap: 8 },
  // top-aligned: the sender's line stays where it is as the snippet under it goes and comes (plan 400, Astra's review, 14)
  snippet: { ...type.subhead, marginTop: 2 },
  body: { marginTop: 14 },
  text: { ...type.body, lineHeight: 24 },
  quoted: { marginTop: 10, paddingLeft: 12, borderLeftWidth: 2 },
  pills: { flexDirection: "row", marginTop: 12 },
  files: { marginTop: 16, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, overflow: "hidden" },
  file: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, paddingHorizontal: 14 },
  fileName: { ...type.callout, flex: 1 },
  fileSize: type.footnote,
});
