import { formatBytes, initials, messageDate } from "@terno/client/format";
import { threadsChanged } from "@terno/client/query";
import { splitTextQuote } from "@terno/client/quote";
import { spamConversation } from "@terno/client/remote-consent";
import type { ListPlace } from "@terno/client/thread-actions";
import { messageParts, type AttachmentInfo, type MessageDetail, type ThreadDetail } from "@terno/core";
import type { Draft } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { Stack, useFocusEffect, useIsPreview, useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentRef } from "react";
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View, type AccessibilityActionEvent } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { useHeaderHeight } from "expo-router/react-navigation";
import { actHold, type ActHold } from "../lib/act-hold";
import { openAttachment } from "../lib/attachment-open";
import { offersReplyAll } from "../lib/compose-open";
import { composer } from "../lib/composer";
import { outsideSpace, readOnOpen } from "../lib/read-on-open";
import { readerAnchor } from "../lib/reader-anchor";
import { useSpace } from "../lib/space";
import { messageOfParam, newCategoryHref, placeOfParam, type ListTab } from "../routes";
import { useBoot } from "../lib/boot";
import { useRpc } from "../lib/use-rpc";
import { useClient } from "../client-context";
import { metrics, usePalette } from "../theme";
import { Avatar, colorOf } from "../ui/avatar";
import { Empty } from "../ui/empty";
import { Icon } from "../ui/icon";
import { Pill, ripple, showsPressed } from "../ui/kit";
import { MailFrame, openWebLink } from "../ui/mail-frame";
import { ReaderAi, type ReaderAiHandle } from "../ui/reader-ai";
import { ReaderToolbar } from "../ui/reader-toolbar";
import { useReduceMotion } from "../ui/reduce-motion";
import { snack } from "../ui/snack-store";
import { ThreadFollowups } from "../ui/thread-followups";
import { useHidesTabBar } from "../ui/tab-bar";
import type { MenuEntry } from "../ui/menu-store";
import { usePersonMenu } from "../ui/person-card";
import { moveEntry, readerMore, threadMenu, type ThreadActs } from "../ui/thread-menu";
import type { ReaderLink } from "../lib/reader-protocol";
import { notices } from "../host/phone-notices";
import { type } from "../ui/type";
import { haptic } from "../lib/haptics";

/**
 * The conversation (design 04-reader), pushed with iOS's own transition in whichever tab's stack opened it: its subject,
 * then every message, oldest first. A message opens unread or last, the rest show who and a line (the desktop's
 * `opensAt`), a tap opens or closes one. HTML mail shows in its own closed-down WebView (`MailFrame`), plain text
 * natively, each with its quoted history folded (plan 318) and its files listed to open in place. The toolbar acts on
 * the conversation as its row's menu does, from the list it was opened from (`from`), and goes back once it's left that
 * list (iOS Mail's). Opening it marks it read, once, as the desktop does; the lists under it follow from their answers.
 */
export function Reader({ tab }: { tab: ListTab }) {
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
  // its drafts, read again as a composer closes (no event says the phone's own saves: Astra's step 4 review, 5, 15)
  const touched = useSyncExternalStore(composer.subscribe, composer.touched);
  const { data: allDrafts, error: draftsError } = useRpc("drafts.list", valid && !preview ? {} : null, ["drafts", "changed"], touched);
  const drafts = useMemo(() => (allDrafts ?? []).filter((d) => d.threadId === threadId).sort((a, b) => b.updatedAt - a.updatedAt), [allDrafts, threadId]);
  // the AI card prepares nothing until it knows whether there's a draft here (a list that couldn't be read says none)
  const draftsRead = allDrafts !== undefined || draftsError !== null;
  // the AI card's: what Reply opened by hand tells it (plan 380 §4)
  const ai = useRef<ReaderAiHandle | null>(null);
  if (outside) {
    return (
      <>
        <Stack.Screen options={{ title: "", headerLargeTitleEnabled: false }} />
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
        <Stack.Screen options={{ title: "", headerLargeTitleEnabled: false }} />
        <Empty text={t("mobile.reader.missing")}>
          <Pill filled label={t("review.empty.inbox")} onPress={() => router.replace("/mail")} />
        </Empty>
      </>
    );
  }
  return (
    <>
      <Stack.Screen options={{ title: "", headerLargeTitleEnabled: false }} />
      {!data ? (
        <View style={[styles.wait, { backgroundColor: p.bg }]}>
          <ActivityIndicator accessibilityLabel={t("mobile.loading")} />
        </View>
      ) : (
        <>
          <Conversation data={data} at={messageOfParam(message)} personTab={preview ? null : tab} drafts={drafts} draftsRead={draftsRead} ai={preview ? null : ai} remoteImages={boot?.settings.remoteImages ?? "ask"} appearance={boot?.settings.htmlMailAppearance ?? "auto"} />
          {/* back only from this screen while it's shown: a slow act answered after the user left goes nowhere (review, 7) */}
          {!preview && <Toolbar data={data} draft={drafts[0] ?? null} ai={ai} within={ids} acts={{ client, boot, place: listed ?? placeOf(data.thread), list: null, left: () => navigation.isFocused() && router.canGoBack() && router.back(), newCategory: (id) => router.push(newCategoryHref(id)) }} />}
        </>
      )}
    </>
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

function Toolbar({ data, draft, ai, within, acts: given }: { data: ThreadDetail; draft: Draft | null; ai: { current: ReaderAiHandle | null }; within: readonly number[] | null; acts: ThreadActs }) {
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
    void composer.open(acts.client, draft ? { kind: "draft", draft } : { kind, detail: data }, accounts, within);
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
  return <ReaderToolbar id={thread.id} buttons={buttons} disabled={busy} />;
}

/**
 * `ai`: the AI card's handle, null in a preview (which asks no AI: plan 380, nothing starts from a screen that isn't open).
 * `at`: a message asked for (an Ask source's), open and scrolled to once it's laid out, and kept there while what's above
 * it grows, until the user takes the scroll view (plan 400, Astra's review, 13: `readerAnchor`).
 */
function Conversation({ data, at, personTab, drafts, draftsRead, ai, remoteImages, appearance }: { data: ThreadDetail; at: number | null; personTab: ListTab | null; drafts: readonly Draft[]; draftsRead: boolean; ai: { current: ReaderAiHandle | null } | null; remoteImages: "ask" | "always"; appearance: "auto" | "paper" }) {
  const p = usePalette();
  const client = useClient();
  const boot = useBoot();
  const { ids } = useSpace();
  const { thread, messages } = data;
  const last = messages[messages.length - 1];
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
  const header = useHeaderHeight();
  const inset = Platform.OS === "ios" ? header : 0;
  const to = (y: number | null) => {
    if (y !== null) scroll.current?.scrollTo({ y, animated: false });
  };
  const reached = (y: number) => to(anchor.placed(y, inset));
  return (
    <ScrollView
      ref={scroll}
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: p.bg }}
      contentContainerStyle={styles.page}
      onContentSizeChange={at === null ? undefined : () => to(anchor.resized(inset))}
      onTouchStart={anchor.release}
      onScrollBeginDrag={anchor.release}
      onMomentumScrollBegin={anchor.release}
      // a tap on the status bar takes the reader to the top: the user's own move too (Astra's code review of plan 400, 7)
      onScrollToTop={anchor.release}
    >
      <Text accessibilityRole="header" style={[styles.subject, { color: p.ink }]}>
        {thread.subject || t("common.noSubject")}
      </Text>
      {ai && <ReaderAi detail={data} drafts={draftsRead ? drafts : null} handle={ai} />}
      {/* plan 380 §7: the conversation's follow-ups, under where its summary card sits */}
      <ThreadFollowups thread={thread} messages={messages} />
      {messages.map((m, i) => (
        <Message key={m.id} message={m} first={i === 0} onPlaced={m.id === at ? reached : undefined} open={isOpen(m)} fades={!reduced && toggled.get(m.id) === true} toggle={() => setToggled(new Map(toggled).set(m.id, !isOpen(m)))} spam={spam || m.isSpam === true} remoteImages={remoteImages} appearance={appearance} personTab={personTab} />
      ))}
      {drafts.map((d) => (
        <Pressable
          {...ripple(p)}
          key={d.id}
          accessibilityRole="button"
          accessibilityLabel={`${t("compose.draft")}, ${d.bodyText.trim()}`}
          onPress={() => void composer.open(client, { kind: "draft", draft: d }, boot?.accounts ?? [], ids)}
          style={({ pressed }) => [styles.message, styles.draft, { borderTopColor: p.hair, backgroundColor: showsPressed(pressed) ? p.fill : p.bg }]}
        >
          <Text style={[styles.draftLabel, { color: p.danger }]}>{t("compose.draft")}</Text>
          <Text numberOfLines={2} style={[styles.snippet, { color: p.ink2 }]}>
            {d.bodyText.trim() || t("compose.bodyPlaceholder.reply")}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

/** `fades`: its body was opened by a tap, and fades in as it shows (never under Reduce Motion) */
/**
 * One message: who and when, the sender's address under their name while it's open (the owner, 2026-12-12), its body.
 * A long press on who sent it opens their page (what's open between you, your conversations), as the desktop's card does;
 * never for one of your own addresses (there's no page of you).
 */
function Message({ message, first, onPlaced, open, fades, toggle, spam, remoteImages, appearance, personTab }: { message: MessageDetail; first: boolean; onPlaced: ((y: number) => void) | undefined; open: boolean; fades: boolean; toggle: () => void; spam: boolean; remoteImages: "ask" | "always"; appearance: "auto" | "paper"; personTab: ListTab | null }) {
  const p = usePalette();
  const name = message.from.name || message.from.email;
  // the address under the name, unless the name is the address
  const address = message.from.email && message.from.email !== name ? message.from.email : null;
  const files = useMemo(() => messageParts(message.bodyHtml, message.attachments).files, [message.bodyHtml, message.attachments]);
  const client = useClient();
  const boot = useBoot();
  const { ids } = useSpace();
  const person = usePersonMenu(message, personTab);
  const onLink = useCallback(
    (link: ReaderLink) => {
      // an address starts a message to it, from the account it came to (plan 284); a page opens in the browser
      if (link.kind === "web") openWebLink(link.href);
      else void composer.open(client, { kind: "new", accountId: message.accountId, to: link.to, subject: link.subject }, boot?.accounts ?? [], ids);
    },
    [client, boot, message.accountId, ids],
  );
  return (
    <View onLayout={onPlaced && ((e) => onPlaced(e.nativeEvent.layout.y))} style={[styles.message, !first && { borderTopColor: p.hair, borderTopWidth: StyleSheet.hairlineWidth }]}>
      <Pressable
        {...ripple(p)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${name}, ${messageDate(message.date)}`}
        {...(person ? { accessibilityActions: [{ name: "person", label: t("mobile.reader.person", { name }) }], onAccessibilityAction: (e: AccessibilityActionEvent) => e.nativeEvent.actionName === "person" && person() } : {})}
        onPress={toggle}
        onLongPress={person}
        style={styles.from}
      >
        {/* plan 417: their face, pressed, opens their card too (the row folds the message) */}
        {person ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t("mobile.reader.person", { name })} hitSlop={4} onPress={person}>
            <Avatar initials={initials(name)} color={colorOf(message.from.email || name)} />
          </Pressable>
        ) : (
          <Avatar initials={initials(name)} color={colorOf(message.from.email || name)} />
        )}
        <View style={styles.who}>
          <View style={styles.l1}>
            <Text numberOfLines={1} style={[styles.name, { color: p.ink }]}>
              {name}
            </Text>
            <Text style={[styles.date, { color: p.ink2 }]}>{messageDate(message.date)}</Text>
          </View>
          {open ? (
            address && (
              <Text numberOfLines={1} style={[styles.snippet, { color: p.ink2 }]}>
                {address}
              </Text>
            )
          ) : (
            <Text numberOfLines={1} style={[styles.snippet, { color: p.ink2 }]}>
              {message.snippet}
            </Text>
          )}
        </View>
      </Pressable>
      {open && (
        <Animated.View entering={fades ? OPENS : undefined} style={styles.body}>
          {message.bodyHtml ? <MailFrame message={message} spam={spam} remoteImages={remoteImages} appearance={appearance} onLink={onLink} /> : <PlainBody text={message.bodyText ?? message.snippet} />}
          {files.length > 0 && <Files message={message} files={files} />}
        </Animated.View>
      )}
    </View>
  );
}

/** a body the user opens: its opacity alone, within the motion cap; its header stays still (plan 400, Astra's review, 14) */
const OPENS = FadeIn.duration(80);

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
  page: { paddingHorizontal: metrics.gutter, paddingBottom: 40 },
  wait: { flex: 1, alignItems: "center", justifyContent: "center" },
  subject: { ...type.title, marginTop: 8, marginBottom: 8 },
  message: { paddingVertical: 14 },
  draft: { borderTopWidth: StyleSheet.hairlineWidth, gap: 2 },
  draftLabel: { ...type.subhead, fontWeight: type.headline.fontWeight },
  // top-aligned: the sender's line stays where it is as the snippet under it goes and comes (plan 400, Astra's review, 14)
  from: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  who: { flex: 1, minWidth: 0 },
  l1: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  name: { ...type.headline, flex: 1 },
  date: type.subhead,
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
