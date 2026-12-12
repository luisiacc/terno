import { initials } from "@terno/client/format";
import type { PagedThreads } from "@terno/client/paged";
import { actLeaves, swipeActs, type ListPlace } from "@terno/client/thread-actions";
import type { ThreadAction, ThreadSummary } from "@terno/core";
import type { PreviewLines } from "@terno/core/rpc";
import { formatNumber, t } from "@terno/i18n";
import { useRouter } from "expo-router";
import { memo } from "react";
import { StyleSheet, Text, View, type AccessibilityActionEvent } from "react-native";
import { useClient } from "../client-context";
import { useBoot } from "../lib/boot";
import { newCategoryHref, readerHref, type ListTab } from "../routes";
import { markOf, metrics, usePalette, type Palette } from "../theme";
import { Avatar, colorOf } from "./avatar";
import { ContextRow, type MenuEntry } from "./context-row";
import { useOwnedMenu } from "./menu-store";
import { RowStill } from "./row-surface";
import { threadRowText, type ThreadRowText } from "./row-text";
import { SwipeRow, type SwipeAct } from "./swipe-row";
import { ACT, actOn, threadMenu } from "./thread-menu";

/** Where a list's rows are and what holds them while an act runs: a row acts through its list (plan 397 §2) */
export interface RowActs {
  place: ListPlace;
  list: PagedThreads | null;
}

/** a swipe's fill by what it does (iOS Mail's hues: theme's \`swipe\`) */
const swipeColor = (action: ThreadAction, p: Palette) => (action === "trash" || action === "spam" ? p.swipe.trash : action === "archive" ? p.swipe.archive : action === "markRead" || action === "markUnread" ? p.swipe.read : p.swipe.back);

/**
 * One conversation in a list (design 02-inbox): avatar, sender and date, subject, and the preview's lines the phone's
 * setting asks (Settings → General → Preview, plan 423: none, one or two; every list of conversations alike). It opens in the
 * stack of the tab it's listed in (`tab`), so Back returns here. One control for VoiceOver, named by `threadLabel`. With
 * `acts` it swipes (leading: read or unread; trailing: More, and Archive, or Delete, Restore, Not spam by where it is)
 * and has a menu on a long press, on the swipe's More and as VoiceOver's actions: read, star, then the acts its place
 * offers by the desktop's rules (`placeActionsOf`), Move to (none from Trash or Spam). An `inert` row (the last search's,
 * shown while the new one's are asked) is drawn and nothing more.
 */
export const ThreadRow = memo(function ThreadRow({ thread, tab, first, acts, inert = false }: { thread: ThreadSummary; tab: ListTab; first: boolean; acts?: RowActs; inert?: boolean }) {
  const p = usePalette();
  const router = useRouter();
  const client = useClient();
  const boot = useBoot();
  const href = readerHref(tab, String(thread.id), acts?.place);
  const open = () => router.push(href);
  const act = (action: ThreadAction) => acts && actOn(thread, action, { client, boot, place: acts.place, list: acts.list });
  const openMenu = useOwnedMenu(thread.id);

  let menu: MenuEntry[] | null = null;
  let leading: SwipeAct | null = null;
  let trailing: SwipeAct | null = null;
  if (acts && !inert) {
    const swipe = swipeActs(thread);
    // slides off only where its list takes it out at once (and puts it back if the act fails); a page with no list (a
    // person's conversations) keeps the row, so a failed Delete never leaves it off screen (Astra's code review of plan 399, 2)
    const leaves = (action: ThreadAction) => acts.list !== null && actLeaves(acts.place, action);
    // a swipe's button has a word's room: Read, Unread, Restore (iOS Mail's)
    const short = (action: ThreadAction) => (action === "markRead" ? t("mobile.swipe.read") : action === "markUnread" ? t("mobile.swipe.unread") : action === "moveToInbox" ? t("mobile.swipe.restore") : t(ACT[action]!.label));
    leading = { color: swipeColor(swipe.leading, p), icon: ACT[swipe.leading]!.icon, label: short(swipe.leading), run: () => act(swipe.leading), leaves: leaves(swipe.leading), destructive: swipe.leading === "trash" };
    trailing = { color: swipeColor(swipe.trailing, p), icon: thread.inTrash ? "restore" : ACT[swipe.trailing]!.icon, label: short(swipe.trailing), run: () => act(swipe.trailing), leaves: leaves(swipe.trailing), destructive: swipe.trailing === "trash" };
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
  // once a render: the name and the look are the same words (Astra's plan 386 code review, 5)
  const text = threadRowText(thread, preview);
  return (
    <SwipeRow id={thread.id} leading={leading} trailing={trailing} more={more}>
      <ContextRow href={inert ? null : href} menu={menu} style={styles.row} first={first} label={text.label} {...(voice ? { actions: voice, onAction } : {})} onPress={inert ? null : open}>
        <ThreadRowView thread={thread} text={text} preview={preview} />
      </ContextRow>
    </SwipeRow>
  );
});

/**
 * The row's look from its conversation and its words alone (plan 386): the live row draws it inside its swipe and menu, the
 * onboarding's preview still (two preview lines, as before the setting). Props only: no router, client or boot.
 */
export function ThreadRowView({ thread, text, preview = 2 }: { thread: ThreadSummary; text: ThreadRowText; preview?: PreviewLines }) {
  const p = usePalette();
  const { from, date, subject } = text;
  return (
    <View style={styles.line}>
      {thread.unread && <View style={[styles.unread, { backgroundColor: p.unread }]} />}
      <Avatar initials={initials(from)} color={colorOf(thread.fromEmail || from)} />
      <View style={styles.main}>
        <View style={styles.l1}>
          <Text numberOfLines={1} style={[styles.from, { color: thread.unread ? p.ink : p.inkRead }, thread.unread && styles.bold]}>
            {from}
          </Text>
          {thread.messageCount > 1 && (
            <View style={[styles.count, { backgroundColor: p.fill }]}>
              <Text style={[styles.countText, { color: p.ink2 }]}>{formatNumber(thread.messageCount)}</Text>
            </View>
          )}
          <Text style={[styles.date, { color: p.ink2 }]}>{date}</Text>
        </View>
        <Text numberOfLines={1} style={[styles.subject, { color: thread.unread ? p.ink : p.inkRead }, thread.unread && styles.medium]}>
          {thread.starred ? <Text style={{ color: markOf(p, "amber") }}>★ </Text> : null}
          {subject}
        </Text>
        {preview > 0 && (
          <Text numberOfLines={preview} style={[styles.snippet, { color: p.ink2 }]}>
            {thread.snippet}
          </Text>
        )}
      </View>
    </View>
  );
}

/** The row as a picture (plan 386's previews): the live row's surface and look, nothing to press or say */
export function ThreadRowStill({ thread, first }: { thread: ThreadSummary; first: boolean }) {
  return (
    <RowStill style={styles.row} first={first}>
      <ThreadRowView thread={thread} text={threadRowText(thread)} />
    </RowStill>
  );
}

const PAD_TOP = 12;
const DOT = 8;

const styles = StyleSheet.create({
  row: { paddingTop: PAD_TOP, paddingBottom: 13, paddingHorizontal: metrics.gutter },
  line: { flexDirection: "row", gap: 12 },
  // on the avatar's middle, in the gutter
  unread: { position: "absolute", left: -14, top: (metrics.face - DOT) / 2, width: DOT, height: DOT, borderRadius: DOT / 2 },
  main: { flex: 1, minWidth: 0 },
  l1: { flexDirection: "row", alignItems: "baseline", gap: 6 },
  from: { flex: 1, fontSize: 17, lineHeight: 22, letterSpacing: -0.41 },
  bold: { fontWeight: "600" },
  medium: { fontWeight: "500" },
  date: { fontSize: 15, lineHeight: 20 },
  // grows with Dynamic Type: the pill's height follows its text, never clips it
  count: { minWidth: 19, minHeight: 18, paddingHorizontal: 5, paddingVertical: 1, borderRadius: 999, alignSelf: "center", alignItems: "center", justifyContent: "center" },
  countText: { fontSize: 12, fontWeight: "500" },
  subject: { fontSize: 15, lineHeight: 20, letterSpacing: -0.24, marginTop: 1 },
  snippet: { fontSize: 15, lineHeight: 20, letterSpacing: -0.24, marginTop: 1 },
});

