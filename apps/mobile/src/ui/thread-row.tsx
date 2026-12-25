import { initials } from "@terno/client/format";
import type { PagedThreads } from "@terno/client/paged";
import { iconsAllowedForThread } from "@terno/client/sender-icons";
import { actLeaves, swipeActs, swipeChoice, type ListPlace } from "@terno/client/thread-actions";
import { senderParts, type RowMatch, type ThreadAction, type ThreadSummary } from "@terno/core";
import type { PhoneSenderLine, PreviewLines } from "@terno/core/rpc";
import { formatNumber, t } from "@terno/i18n";
import { useRouter } from "expo-router";
import { memo } from "react";
import { Platform, StyleSheet, Text, useWindowDimensions, View, type AccessibilityActionEvent } from "react-native";
import { useClient } from "../client-context";
import { useBoot } from "../lib/boot";
import { useDay } from "../lib/use-day";
import { newCategoryHref, readerHref, type ListTab } from "../routes";
import { metrics, usePalette, type Palette } from "../theme";
import { Avatar, colorOf } from "./avatar";
import { ContextRow, type MenuEntry } from "./context-row";
import { Icon } from "./icon";
import { marked, markedParts, markStyle } from "./marked";
import { useOwnedMenu } from "./menu-store";
import { RowCard, RowStill } from "./row-surface";
import { threadRowText, type RowSearch, type ThreadRowText } from "./row-text";
import { SwipeRow, type SwipeAct } from "./swipe-row";
import { UnreadDot } from "./unread-dot";
import { ACT, actIcon, actOn, threadMenu } from "./thread-menu";

/** Where a list's rows are and what holds them while an act runs: a row acts through its list (plan 397 §2) */
export interface RowActs {
  place: ListPlace;
  list: PagedThreads | null;
}

/** a swipe's fill by what it does (iOS Mail's hues: theme's \`swipe\`) */
const swipeColor = (action: ThreadAction, p: Palette) => (action === "trash" || action === "spam" ? p.swipe.trash : action === "archive" ? p.swipe.archive : action === "markRead" || action === "markUnread" ? p.swipe.read : action === "star" || action === "unstar" ? p.swipe.star : p.swipe.back);

/** a swipe's button has a word's room: Read, Unread, Restore (iOS Mail's), Star, Unstar (plan 455); the rest are the menu's words */
const SWIPE_WORD = { markRead: "mobile.swipe.read", markUnread: "mobile.swipe.unread", moveToInbox: "mobile.swipe.restore", star: "mobile.swipe.star", unstar: "mobile.swipe.unstar" } as const satisfies Partial<Record<ThreadAction, string>>;
const swipeWord = (action: ThreadAction): string => (action in SWIPE_WORD ? t(SWIPE_WORD[action as keyof typeof SWIPE_WORD]) : t(ACT[action]!.label));

/** a swipe's button for an act on this conversation, as drawn: the live row's and Settings → Swipes' picture (plan 455) */
export const swipeLook = (thread: ThreadSummary, action: ThreadAction, p: Palette): Pick<SwipeAct, "color" | "icon" | "label"> => ({ color: swipeColor(action, p), icon: actIcon(thread, action), label: swipeWord(action) });

/**
 * One conversation in a list (plan 427, the owner's pick of fifteen layouts): its sender line (a small face, the name, the
 * count, a paperclip, the date) over the subject or under the preview by the phone's setting (Settings → General → List),
 * the subject at the sender's size and in its ink (the owner, 2026-12-13: the name never faded), told apart by weight, then the preview's lines the setting asks (plan 423: none,
 * one or two). A faint hairline from the gutter parts it from the row above unless it's `first` (the owner, 2026-12-13,
 * after plan 427 had none), in every list of conversations, or with `card` it's a card of its own (plan 454: the phone's
 * setting, which its list reads). It opens in the stack of the tab it's listed in
 * (`tab`), so Back returns here. One control for VoiceOver, named by `threadLabel` (sender first whatever the order on
 * screen). With `acts` it swipes each way as Settings → Swipes set it (plan 455: by default leading read or unread;
 * trailing More, and Archive, or Delete, Restore, Not spam by where it is: `swipeActs`) and has a menu on a long press, on the swipe's More and as VoiceOver's actions: read, star, then the acts
 * its place offers by the desktop's rules (`placeActionsOf`), Move to (none from Trash or Spam). An `inert` row (the last
 * search's, shown while the new one's are asked) is drawn and nothing more. A search's row (plan 428) has its question's
 * `match`, its words marked, and the `excerpt` it matched in when its own words don't show why it's there. `icons`: the
 * list asks for website icons (plan 445: Mail's lists and Follow-ups; never a person's page, where people stay initials).
 */
export const ThreadRow = memo(function ThreadRow({ thread, tab, first, acts, inert = false, match = null, excerpt, icons = false, card = false }: { thread: ThreadSummary; tab: ListTab; first: boolean; acts?: RowActs; inert?: boolean; match?: RowMatch | null; excerpt?: string | undefined; icons?: boolean; card?: boolean }) {
  const p = usePalette();
  const router = useRouter();
  const client = useClient();
  const boot = useBoot();
  const href = readerHref(tab, String(thread.id), acts?.place);
  const open = () => router.push(href);
  const act = (action: ThreadAction) => acts && actOn(thread, action, { client, boot, place: acts.place, list: acts.list });
  const openMenu = useOwnedMenu(thread.id);

  const ways = { right: swipeChoice(boot?.settings.phoneSwipeRight, "right"), left: swipeChoice(boot?.settings.phoneSwipeLeft, "left") };
  let menu: MenuEntry[] | null = null;
  let leading: SwipeAct | null = null;
  let trailing: SwipeAct | null = null;
  if (acts && !inert) {
    // plan 455: each way's act as the phone's Settings → Swipes set it
    const swipe = swipeActs(thread, ways);
    // slides off only where its list takes it out at once (and puts it back if the act fails); a page with no list (a
    // person's conversations) keeps the row, so a failed Delete never leaves it off screen (Astra's code review of plan 399, 2)
    const leaves = (action: ThreadAction) => acts.list !== null && actLeaves(acts.place, action);
    const side = (action: ThreadAction | null): SwipeAct | null =>
      action && { ...swipeLook(thread, action, p), run: () => act(action), leaves: leaves(action), destructive: action === "trash" };
    leading = side(swipe.leading);
    trailing = side(swipe.trailing);
    menu = threadMenu(thread, { client, boot, place: acts.place, list: acts.list, newCategory: (id) => router.push(newCategoryHref(id)) });
  }
  const voice = menu?.map((m) => ({ name: m.key, label: m.label }));
  const onAction = (e: AccessibilityActionEvent) => {
    const m = menu?.find((x) => x.key === e.nativeEvent.actionName);
    if (m?.choices) openMenu(typeof m.choices === "function" ? m.choices() : m.choices, m.label);
    else m?.onPress?.();
  };
  const more = menu ? () => openMenu(menu) : null;
  const preview = boot?.settings.phonePreviewLines ?? 2;
  const sender = boot?.settings.phoneSenderLine ?? "above";
  // plan 549: re-render rows once across midnight or on returning to the front on a new day
  const day = useDay();
  // once a render: the name and the look are the same words (Astra's plan 386 code review, 5)
  const search: RowSearch | null = match ? { match, excerpt } : null;
  const text = threadRowText(thread, preview, search, day);
  const row = (
    // a change of the ways' settings is a new swipe: a row left open never keeps a side that's gone (Codex's critique, 3)
    <SwipeRow id={`${thread.id}:${ways.right}:${ways.left}`} leading={leading} trailing={trailing} more={more} inset={card ? metrics.gutter : 0}>
      <ContextRow href={inert ? null : href} menu={menu} style={card ? styles.card : styles.row} first={first} hair="text" card={card} label={text.label} {...(voice ? { actions: voice, onAction } : {})} onPress={inert ? null : open}>
        <ThreadRowView thread={thread} text={text} sender={sender} match={match} icons={icons} inset={card ? metrics.cardInset : metrics.gutter} live={!inert} />
      </ContextRow>
    </SwipeRow>
  );
  return card ? <RowCard>{row}</RowCard> : row;
});

/**
 * The row's look from its conversation and its words alone (plan 386): the live row draws it inside its swipe and menu, the
 * onboarding's and Settings' previews still. Props only: no router, client or boot. The unread dot sits in the gutter on
 * the first line, whichever that is, so every text edge stays on the margin. `match`: a search's words, marked in the
 * sender's name, the subject and the line under it (plan 428); the line itself is `text`'s. `inset`: the text's margin,
 * the row's gutter or a card's (plan 454), where the dot is centred. `live`: a row that's acted on, whose dot answers a read
 * or unread act (plan 477 §6); a picture's stays still.
 */
export function ThreadRowView({ thread, text, sender = "above", match = null, icons = false, inset = metrics.gutter, live = false }: { thread: ThreadSummary; text: ThreadRowText; sender?: PhoneSenderLine; match?: RowMatch | null; icons?: boolean; inset?: number; live?: boolean }) {
  const p = usePalette();
  const { from, date, subject, preview: line } = text;
  const mark = match ? markStyle(p) : MARKLESS;
  // at the accessibility text sizes the paperclip and date take a line of their own under the name, so a long date never
  // squeezes the name out on a narrow phone (Astra's plan 427 code review, 1); the count stays by the name, whose it is
  // (under it, "6 Dec 10" read as a date)
  const stacked = useWindowDimensions().fontScale >= STACK_SCALE;
  // a live row keeps its dot drawn, read or not, so a read or unread act can animate it (plan 477 §6)
  const dot = live || thread.unread ? <UnreadDot id={thread.id} unread={thread.unread} live={live} style={[styles.dot, { start: -(inset + DOT) / 2, backgroundColor: p.unread }]} /> : null;
  const name = (
    <>
      {sender === "above" && dot}
      {/* plan 445: the live row's sender's website icon (never in spam, never a person's: plan 22, plan 158) */}
      <Avatar initials={initials(from)} color={colorOf(thread.fromEmail || from)} size={FACE} email={thread.fromEmail} icon={icons && iconsAllowedForThread(thread) && thread.person !== true} />
      <Text numberOfLines={1} style={[styles.text, styles.from, { color: thread.unread ? p.ink : p.inkRead }, thread.unread && styles.medium]}>
        {markedParts(from, senderParts(match, from, thread.fromEmail), mark)}
      </Text>
      {thread.messageCount > 1 && (
        <Text numberOfLines={1} style={[styles.small, styles.keep, { color: p.byline }]}>
          {formatNumber(thread.messageCount)}
        </Text>
      )}
    </>
  );
  const meta = (
    <>
      {thread.hasAttachments && <Icon name="attachment" size={12} color={p.byline} />}
      {/* stacked (accessibility sizes) the date may take two lines rather than be cut off, a card's narrower edge most of
          all (Codex's code review of plan 454, 1); beside the name it never gives way */}
      <Text numberOfLines={stacked ? 2 : 1} style={[styles.small, stacked ? styles.dateUnder : [styles.keep, styles.date], { color: p.byline }]}>
        {date}
      </Text>
    </>
  );
  const under = sender === "below" && { marginTop: line ? 7 : 4 };
  const byline = stacked ? (
    <View style={under}>
      <View style={styles.byline}>{name}</View>
      <View style={[styles.byline, styles.metaUnder]}>{meta}</View>
    </View>
  ) : (
    <View style={[styles.byline, under]}>
      {name}
      {meta}
    </View>
  );
  return (
    <View>
      {sender === "above" && byline}
      <View style={sender === "above" && styles.subjectUnder}>
        {sender === "below" && dot}
        <Text numberOfLines={1} style={[styles.text, { color: thread.unread ? p.ink : p.inkRead }, thread.unread && styles.bold]}>
          {thread.starred ? <Text style={{ color: p.star }}>★ </Text> : null}
          {/* "No subject" is the row's words, not the mail's: never marked */}
          {marked(subject, thread.subject.trim() ? match?.subject : undefined, mark)}
        </Text>
      </View>
      {line && (
        <Text numberOfLines={line.lines} style={[styles.snippet, { color: p.snippet }, { marginTop: sender === "above" ? 2 : 3 }]}>
          {marked(line.text, match?.body, mark)}
        </Text>
      )}
      {sender === "below" && byline}
    </View>
  );
}

/** The row as a picture (plan 386's onboarding preview, plan 427's in Settings): the live row's surface and look (a card's, plan 454), nothing to press or say */
export function ThreadRowStill({ thread, first, preview = 2, sender = "above", card = false, cardMargin }: { thread: ThreadSummary; first: boolean; preview?: PreviewLines; sender?: PhoneSenderLine; card?: boolean; cardMargin?: number }) {
  const row = (
    <RowStill style={card ? styles.card : styles.row} first={first} hair="text" card={card}>
      <ThreadRowView thread={thread} text={threadRowText(thread, preview)} sender={sender} inset={card ? metrics.cardInset : metrics.gutter} />
    </RowStill>
  );
  return card ? <RowCard {...(cardMargin === undefined ? {} : { margin: cardMargin })}>{row}</RowCard> : row;
}

const MARKLESS = {};
/** the sender line's face: small enough that the name, not the circle, leads */
const FACE = 20;
const DOT = 7;
/** iOS's first accessibility text size (AX1) is ~1.65×; xxxLarge, the largest ordinary one, 1.35× */
const STACK_SCALE = 1.5;
/** SF's tracking on iOS; Roboto keeps its own (type-scale.ts, plan 384) */
const track = (sf: number) => (Platform.OS === "ios" ? sf : 0);

const styles = StyleSheet.create({
  // a little more room than plan 427's 11 / 12 (the owner, 2026-12-14, plan 454)
  row: { paddingTop: 13, paddingBottom: 14, paddingHorizontal: metrics.gutter },
  // subject and sender at one size and ink (iOS's subhead), a point over the preview: weight tells them apart
  text: { fontSize: 15, lineHeight: 20, letterSpacing: track(-0.24) },
  bold: { fontWeight: "600" },
  medium: { fontWeight: "500" },
  byline: { flexDirection: "row", alignItems: "center", gap: 7 },
  from: { flexShrink: 1 },
  small: { fontSize: 13, lineHeight: 18, fontVariant: ["tabular-nums"] },
  // the count and the date never wrap or give way: the name does (Neon's critique, 11)
  keep: { flexShrink: 0 },
  date: { marginStart: "auto", paddingStart: 5 },
  dateUnder: { flexShrink: 1 },
  subjectUnder: { marginTop: 4 },
  // under the name, on its edge past the face
  metaUnder: { marginStart: FACE + 7, marginTop: 2 },
  snippet: { fontSize: 14, lineHeight: 19, letterSpacing: track(-0.12) },
  card: { paddingTop: 12, paddingBottom: 13, paddingHorizontal: metrics.cardInset },
  // in the margin (`inset` from the text), centred on the first line whatever its height (Dynamic Type)
  dot: { position: "absolute", top: "50%", marginTop: -DOT / 2, width: DOT, height: DOT, borderRadius: DOT / 2 },
});
