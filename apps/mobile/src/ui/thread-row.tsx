import { folderRows } from "@terno/client/folder-tree";
import { initials, listDate } from "@terno/client/format";
import type { PagedThreads } from "@terno/client/paged";
import { threadLabel } from "@terno/client/thread-label";
import { actOnThreads, categoryTargets, folderTargetOk, movable, moveToCategory, moveToFolder, placeActionsOf, swipeActs, type ActSaid, type ListPlace } from "@terno/client/thread-actions";
import type { Category, Folder, ThreadAction, ThreadSummary } from "@terno/core";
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
import { useOwnedMenu } from "./menu-store";
import { snack } from "./snack-store";
import { SwipeRow, type SwipeAct } from "./swipe-row";

/** Where a list's rows are and what holds them while an act runs: a row acts through its list (plan 377 §2) */
export interface RowActs {
  place: ListPlace;
  list: PagedThreads | null;
}

const SAY: ActSaid = { done: (text, undo) => snack.show(text, undo), failed: (text, undo) => (undo ? snack.failedWithUndo(text, undo) : snack.error(text)) };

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
  const date = listDate(thread.lastDate);
  const from = thread.fromName || thread.fromEmail;
  const href = readerHref(tab, String(thread.id));
  const open = () => router.push(href);
  const act = (action: ThreadAction) => acts && void actOnThreads(client, [thread], action, acts.place, acts.list, SAY);
  const named = (action: ThreadAction) => (action === "moveToInbox" && thread.inTrash ? t("actions.restoreToInbox") : t(ACT[action]!.label));
  const openMenu = useOwnedMenu(thread.id);

  let menu: MenuEntry[] | null = null;
  let leading: SwipeAct | null = null;
  let trailing: SwipeAct | null = null;
  if (acts && !inert) {
    const swipe = swipeActs(thread);
    // a swipe's button has a word's room: Read, Unread, Restore (iOS Mail's)
    const short = (action: ThreadAction) => (action === "markRead" ? t("mobile.swipe.read") : action === "markUnread" ? t("mobile.swipe.unread") : action === "moveToInbox" ? t("mobile.swipe.restore") : t(ACT[action]!.label));
    leading = { color: swipeColor(swipe.leading, p), icon: ACT[swipe.leading]!.icon, label: short(swipe.leading), run: () => act(swipe.leading) };
    trailing = { color: swipeColor(swipe.trailing, p), icon: thread.inTrash ? "restore" : ACT[swipe.trailing]!.icon, label: short(swipe.trailing), run: () => act(swipe.trailing) };
    const actions: ThreadAction[] = [thread.unread ? "markRead" : "markUnread", thread.starred ? "unstar" : "star", ...placeActionsOf(thread, boot?.accounts ?? []).map((x) => x.action)];
    menu = actions.map((a) => ({ key: a, label: named(a), icon: a === "moveToInbox" && thread.inTrash ? "restore" : ACT[a]!.icon, ...(a === "trash" || a === "spam" ? { destructive: true } : {}), onPress: () => act(a) }));
    if (boot && movable([thread])) {
      const place = acts.place;
      // built as the submenu opens (Astra's step 2 review, 14)
      const choices = () =>
        moveChoices(thread, place, boot.categories, boot.folders, (choice) => {
          if (choice.kind === "category") void moveToCategory(client, [thread], choice.category, place, acts.list, SAY);
          else void moveToFolder(client, [thread], choice.folder, place, boot.categories, acts.list, SAY);
        });
      menu.push({ key: "move", label: t("actions.moveTo"), icon: "move", choices });
    }
  }
  const voice = menu?.map((m) => ({ name: m.key, label: m.label }));
  const onAction = (e: AccessibilityActionEvent) => {
    const m = menu?.find((x) => x.key === e.nativeEvent.actionName);
    if (m?.choices) openMenu(typeof m.choices === "function" ? m.choices() : m.choices, m.label);
    else m?.onPress?.();
  };
  const more = menu ? () => openMenu(menu) : null;
  return (
    <SwipeRow id={thread.id} leading={leading} trailing={trailing} more={more}>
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

type Choice = { kind: "category"; category: Pick<Category, "id" | "name" | "showInInbox"> } | { kind: "folder"; folder: { accountId: number; key: string; name: string } };

/** an account's folders as Move to lists them, made once per catalog (every row of a list shares it) */
const folderChoices = new WeakMap<readonly Folder[], Map<number, { key: string; name: string; depth: number }[]>>();
function foldersOf(folders: readonly Folder[], accountId: number) {
  let byAccount = folderChoices.get(folders);
  if (!byAccount) folderChoices.set(folders, (byAccount = new Map()));
  let own = byAccount.get(accountId);
  if (!own) {
    // as the desktop's: the tree's places to go, the first 250
    own = folderRows(folders, accountId).flatMap((f) => (f.selectable && f.key !== null ? [{ key: f.key, name: f.name, depth: f.depth }] : [])).slice(0, 250);
    byAccount.set(accountId, own);
  }
  return own;
}

/** Move to's places: the categories (all but the one it's only in), then its account's folders but the one listed */
function moveChoices(thread: ThreadSummary, place: ListPlace, categories: readonly Category[], folders: readonly Folder[], move: (c: Choice) => void): MenuEntry[] {
  const out: MenuEntry[] = categoryTargets(thread, [...categories].sort((a, b) => a.position - b.position)).map((c) => ({ key: `c:${c.id}`, label: c.name, onPress: () => move({ kind: "category", category: c }) }));
  const accountId = thread.accountId;
  if (accountId === undefined) return out;
  for (const f of foldersOf(folders, accountId)) {
    if (!folderTargetOk([thread], place, { accountId, key: f.key })) continue;
    out.push({ key: `f:${f.key}`, label: `${"  ".repeat(f.depth)}${f.name}`, icon: "folder", onPress: () => move({ kind: "folder", folder: { accountId, key: f.key, name: f.name } }) });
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

