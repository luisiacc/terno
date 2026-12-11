import { factsOf, refusesFolder } from "@terno/client/folder-rules";
import { initials, listDate } from "@terno/client/format";
import type { PagedThreads } from "@terno/client/paged";
import { threadLabel } from "@terno/client/thread-label";
import { actOnThreads, moveToCategory, moveToFolder, swipeActs, type ActSaid, type ListPlace } from "@terno/client/thread-actions";
import type { ThreadAction, ThreadSummary } from "@terno/core";
import { formatNumber, t } from "@terno/i18n";
import { useRouter } from "expo-router";
import { memo } from "react";
import { StyleSheet, Text, View, type AccessibilityActionEvent } from "react-native";
import { useClient } from "../client-context";
import { useBoot } from "../lib/boot";
import { readerHref, type ListTab } from "../routes";
import { markOf, usePalette, type Palette } from "../theme";
import { Avatar, colorOf } from "./avatar";
import { ContextRow, type MenuEntry } from "./context-row";
import type { IconName } from "./icon";
import { menuSheet } from "./menu-store";
import { snack } from "./snack-store";
import { SwipeRow, type SwipeAct } from "./swipe-row";

/** Where a list's rows are and what holds them while an act runs: a row acts through its list (plan 377 §2) */
export interface RowActs {
  place: ListPlace;
  list: PagedThreads | null;
}

const SAY: ActSaid = { done: (text, undo) => snack.show(text, undo), failed: (text) => snack.error(text) };

type ActLabel = "actions.archive" | "actions.trash" | "actions.markSpam" | "actions.notSpam" | "actions.moveToInbox" | "actions.markRead" | "actions.markUnread" | "actions.star" | "actions.unstar";

const ACT: Record<ThreadAction, { label: ActLabel; icon: IconName } | undefined> = {
  archive: { label: "actions.archive", icon: "archive" },
  trash: { label: "actions.trash", icon: "trash" },
  spam: { label: "actions.markSpam", icon: "spam" },
  notSpam: { label: "actions.notSpam", icon: "inbox" },
  moveToInbox: { label: "actions.moveToInbox", icon: "inbox" },
  markRead: { label: "actions.markRead", icon: "read" },
  markUnread: { label: "actions.markUnread", icon: "unread" },
  star: { label: "actions.star", icon: "starred" },
  unstar: { label: "actions.unstar", icon: "unstar" },
  toPrimary: undefined, toPromotions: undefined, toSocial: undefined, toUpdates: undefined, toForums: undefined, toNoCategory: undefined, toOther: undefined,
};

const swipeColor = (action: ThreadAction, p: Palette) => (action === "trash" ? p.danger : action === "archive" ? p.later : action === "markRead" || action === "markUnread" ? p.unread : p.done);

/**
 * One conversation in a list (design 02-inbox): avatar, sender and date, subject, two lines of preview. It opens in the
 * stack of the tab it's listed in (`tab`), so Back returns here. One control for VoiceOver, named by `threadLabel`. With
 * `acts` it swipes (leading: read or unread; trailing: Archive, or Delete, Restore, Not spam by where it is) and has a
 * menu on a long press and as VoiceOver's actions: read, star, archive or back to the Inbox, delete, spam, Move to. An
 * `inert` row (the last search's, shown while the new one's are asked) is drawn and nothing more.
 */
export const ThreadRow = memo(function ThreadRow({ thread, tab, first, acts, inert = false }: { thread: ThreadSummary; tab: ListTab; first: boolean; acts?: RowActs; inert?: boolean }) {
  const p = usePalette();
  const router = useRouter();
  const client = useClient();
  const boot = useBoot();
  const date = listDate(thread.lastDate);
  const from = thread.fromName || thread.fromEmail;
  const href = readerHref(tab, String(thread.id));
  const open = () => router.push(href);
  const act = (action: ThreadAction) => acts && void actOnThreads(client, [thread], action, acts.place, acts.list, SAY);
  const named = (action: ThreadAction) => (action === "moveToInbox" && thread.inTrash ? t("actions.restoreToInbox") : t(ACT[action]!.label));

  let menu: MenuEntry[] | null = null;
  let leading: SwipeAct | null = null;
  let trailing: SwipeAct | null = null;
  if (acts && !inert) {
    const swipe = swipeActs(thread);
    leading = { color: swipeColor(swipe.leading, p), icon: ACT[swipe.leading]!.icon, label: named(swipe.leading), run: () => act(swipe.leading) };
    trailing = { color: swipeColor(swipe.trailing, p), icon: thread.inTrash ? "restore" : ACT[swipe.trailing]!.icon, label: named(swipe.trailing), run: () => act(swipe.trailing) };
    const out = thread.inTrash || thread.inSpam;
    const actions: ThreadAction[] = [
      thread.unread ? "markRead" : "markUnread",
      thread.starred ? "unstar" : "star",
      ...(out || thread.inInbox === false ? (["moveToInbox"] as const) : (["archive"] as const)),
      ...(thread.inTrash ? [] : (["trash"] as const)),
      ...(thread.inSpam ? (["notSpam"] as const) : thread.inTrash ? [] : (["spam"] as const)),
    ];
    menu = actions.map((a) => ({ key: a, label: named(a), icon: a === "moveToInbox" && thread.inTrash ? "restore" : ACT[a]!.icon, ...(a === "trash" || a === "spam" ? { destructive: true } : {}), onPress: () => act(a) }));
    const places = moveChoices(thread, boot, (choice) => {
      if (choice.kind === "category") void moveToCategory(client, [thread], choice.category, acts.place, acts.list, SAY);
      else void moveToFolder(client, [thread], choice.folder, acts.place, boot?.categories ?? [], acts.list, SAY);
    });
    if (places.length) menu.push({ key: "move", label: t("actions.moveTo"), icon: "move", choices: places });
  }
  const voice = menu?.map((m) => ({ name: m.key, label: m.label }));
  const onAction = (e: AccessibilityActionEvent) => {
    const m = menu?.find((x) => x.key === e.nativeEvent.actionName);
    if (m?.choices) menuSheet.open(m.choices, m.label);
    else m?.onPress?.();
  };
  return (
    <SwipeRow id={thread.id} leading={leading} trailing={trailing}>
      <ContextRow href={inert ? null : href} menu={menu} style={styles.row} first={first} label={threadLabel({ ...thread, from, date })} {...(voice ? { actions: voice, onAction } : {})} onPress={inert ? null : open}>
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
              {thread.subject || t("common.noSubject")}
            </Text>
            <Text numberOfLines={2} style={[styles.snippet, { color: p.ink2 }]}>
              {thread.snippet}
            </Text>
          </View>
        </View>
      </ContextRow>
    </SwipeRow>
  );
});

type Choice = { kind: "category"; category: { id: number; name: string; showInInbox: boolean } } | { kind: "folder"; folder: { accountId: number; key: string; name: string } };

/** Move to…'s places: the categories, then the account's own folders unless the row can't go to one (Trash, Spam) */
function moveChoices(thread: ThreadSummary, boot: ReturnType<typeof useBoot>, move: (c: Choice) => void): MenuEntry[] {
  if (!boot) return [];
  const out: MenuEntry[] = [...boot.categories]
    .sort((a, b) => a.position - b.position)
    .filter((c) => !thread.categoryIds.includes(c.id))
    .map((c) => ({ key: `c:${c.id}`, label: c.name, onPress: () => move({ kind: "category", category: c }) }));
  if (thread.accountId !== undefined && !refusesFolder(factsOf([thread]), thread.accountId)) {
    for (const f of boot.folders) {
      if (f.accountId !== thread.accountId || !f.selectable) continue;
      const name = f.path.join(" / ");
      out.push({ key: `f:${f.key}`, label: name, icon: "folder", onPress: () => move({ kind: "folder", folder: { accountId: f.accountId, key: f.key, name: f.path.at(-1) ?? f.key } }) });
    }
  }
  return out;
}

const PAD_TOP = 12;
const AVATAR = 40;
const DOT = 8;

const styles = StyleSheet.create({
  row: { paddingTop: PAD_TOP, paddingBottom: 13, paddingHorizontal: 20 },
  line: { flexDirection: "row", gap: 12 },
  // on the avatar's middle, in the gutter
  unread: { position: "absolute", left: -14, top: (AVATAR - DOT) / 2, width: DOT, height: DOT, borderRadius: DOT / 2 },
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

