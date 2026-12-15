import { initials } from "@terno/client/format";
import { said } from "@terno/client/thread-actions";
import type { RpcLike } from "@terno/client/rpc";
import { archiveNewsletter, archiveNewsletters, newsletterShown, notNewsletter } from "@terno/client/today-actions";
import type { DigestItem } from "@terno/core";
import { t } from "@terno/i18n";
import { Stack, useRouter, type Href } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View, type AccessibilityActionEvent } from "react-native";
import { newslettersArchived, useNewslettersArchived } from "../../../lib/newsletters-archived";
import { useSpace } from "../../../lib/space";
import { useRpc } from "../../../lib/use-rpc";
import { readerHref } from "../../../routes";
import { useClient } from "../../../client-context";
import { metrics, usePalette } from "../../../theme";
import { ContextRow } from "../../../ui/context-row";
import { Avatar, colorOf } from "../../../ui/avatar";
import { Empty } from "../../../ui/empty";
import { FailedLine } from "../../../ui/failed-line";
import { snack } from "../../../ui/snack-store";
import { Loading, ripple } from "../../../ui/kit";
import { useLeaving, ROW_MOVE, ROW_OUT } from "../../../ui/leaving";
import { useOwnedMenu, type MenuEntry } from "../../../ui/menu-store";
import { useReduceMotion } from "../../../ui/reduce-motion";
import { swipeOpen } from "../../../ui/swipe-open";
import { SwipeRow } from "../../../ui/swipe-row";
import Animated from "react-native-reanimated";

const TODAY = {};

/**
 * The newsletters page (plan 375 §4; the desktop's digest page, plans 145, 161 and 235), pushed from What matters' row: a
 * row per newsletter, its line under its subject, those still unread in the Inbox in full ink and the rest quieter. Archive
 * all takes the unread ones out of the Inbox (plan 145: read mail stays), with Undo; a long press (iOS's menu, Android's
 * sheet) opens it or says its sender isn't a newsletter, with Undo. Opening one reads it in this stack. Until the digest
 * comes, a spinner; a failure says so with Retry; Archive all is held while it runs (plan 400, Astra's review 21). One
 * in the Inbox, read or not, swipes either way to Archive (plan 466; right too, the owner), also in its menu: it leaves at once, the rows below glide
 * up, and it stays off while it's out of the Inbox (plan 312), so an Undo brings it back.
 */
export default function Newsletters() {
  const p = usePalette();
  const client = useClient();
  const { reads } = useSpace();
  const { data: digest, error, refresh } = useRpc("today.digest", { ...TODAY, ...reads }, ["todayChanged", "todayDigest", "changed"]);
  const [archiving, setArchiving] = useState(false);
  const live = new Set(digest?.liveIds ?? []);
  // plan 445: the backend's word on which may show a website icon (in the Inbox, nothing in Spam); without it, initials
  const iconed = new Set(digest?.iconIds ?? []);
  const inbox = useMemo(() => new Set([...(digest?.liveIds ?? []), ...(digest?.readIds ?? [])]), [digest]);
  const reduced = useReduceMotion();
  const { gone, leave, release } = useLeaving(digest);
  const archivedHere = useNewslettersArchived();
  const items = useMemo(() => (digest?.items ?? []).filter((i) => !gone.has(String(i.threadId)) && newsletterShown(i.threadId, inbox, archivedHere)), [digest, inbox, gone, archivedHere]);
  const archivable = items.filter((i) => live.has(i.threadId));
  const archiveOne = (threadId: number): Promise<boolean> => {
    newslettersArchived.add(threadId);
    const work = archiveSaid(client, threadId, () => {
      newslettersArchived.forget(threadId);
      release(String(threadId));
    });
    leave(String(threadId), work);
    return work;
  };
  const archive = async () => {
    if (archiving) return;
    setArchiving(true);
    try {
      const { archived, undo } = await archiveNewsletters(client, archivable);
      snack.show(t("today.digest.archived", { count: archived }), undo);
    } catch (error) {
      snack.error(error instanceof Error ? error.message : String(error));
    } finally {
      setArchiving(false);
    }
  };
  const retry = () => void refresh();
  return (
    <>
      <Stack.Screen
        options={{
          title: t("today.newsletters"),
          headerLargeTitleEnabled: false,
          headerRight: archivable.length
            ? () => (
                <Pressable {...ripple(p)} accessibilityRole="button" accessibilityState={{ disabled: archiving, busy: archiving }} disabled={archiving} onPress={() => void archive()} hitSlop={8}>
                  <Text style={[styles.action, { color: p.accent }, archiving && styles.held]}>{t("today.digest.archiveAll", { count: archivable.length })}</Text>
                </Pressable>
              )
            : undefined,
        }}
      />
      {/* mounted from the start, its spinner inside it, so the header's insets never change under it */}
      <Animated.FlatList
        contentInsetAdjustmentBehavior="automatic"
        style={{ backgroundColor: p.bg }}
        contentContainerStyle={{ flexGrow: 1 }}
        data={items}
        keyExtractor={(i) => String(i.threadId)}
        // a row archived: the rows below glide into its place
        itemLayoutAnimation={reduced ? undefined : ROW_MOVE}
        onScrollBeginDrag={swipeOpen.closeAny}
        ListEmptyComponent={
          error ? <FailedLine where="list" text={error} onRetry={retry} /> : digest === undefined ? <Loading label={t("today.newsletters")} /> : <Empty inList text={t("today.digest.allDone")} />
        }
        // a later ask that failed: the digest shown stays, the failure under it
        ListFooterComponent={error && items.length ? <FailedLine text={error} onRetry={retry} /> : undefined}
        renderItem={({ item, index }) => (
          // from its menu (no swipe to carry it off) it fades
          <Animated.View exiting={reduced ? undefined : ROW_OUT}>
            <Newsletter item={item} unread={live.has(item.threadId)} icon={iconed.has(item.threadId)} first={index === 0} onArchive={inbox.has(item.threadId) ? () => archiveOne(item.threadId) : null} />
          </Animated.View>
        )}
      />
    </>
  );
}

/**
 * The conversation's Archive (plan 466): "Archived" with its Undo, which lets the row back at once (`back`), or what went
 * wrong, the row back too; true when it was done (`Leave`). Nothing archived (Archive all took it meanwhile) says nothing,
 * so its snack and Undo stay (Codex's code review, 3).
 */
function archiveSaid(client: RpcLike, threadId: number, back: () => void): Promise<boolean> {
  return archiveNewsletter(client, threadId).then(
    (undo) => {
      if (undo) snack.show(said("archive", 1), () => (back(), undo()));
      return true;
    },
    (error: unknown) => {
      back();
      snack.error(t("actions.failed", { error: error instanceof Error ? error.message : String(error) }));
      return false;
    },
  );
}

function Newsletter({ item, unread, icon, first, onArchive }: { item: DigestItem; unread: boolean; icon: boolean; first: boolean; onArchive: (() => Promise<boolean>) | null }) {
  const p = usePalette();
  const router = useRouter();
  const client = useClient();
  const href = readerHref("matters", String(item.threadId)) as Href;
  const sender = item.from || item.fromEmail || "";
  const notOne = async () => {
    try {
      snack.show(t("today.digest.notNewsletterDone", { sender }), await notNewsletter(client, [{ email: item.fromEmail ?? "", name: item.from }]));
    } catch {
      snack.error(t("today.digest.notNewsletterFailed", { sender }));
    }
  };
  // a failed Archive is a new swipe: one that failed as it went (before the row was drawn without it) never stays off screen (Codex's code review, 2)
  const [attempt, setAttempt] = useState(0);
  const archive = onArchive && (() => void onArchive().then((ok) => ok || setAttempt((n) => n + 1)));
  const label = [item.from, item.subject, item.line].filter(Boolean).join(", ");
  const content = (
    <>
      <Avatar initials={initials(item.from || item.fromEmail || "?")} color={colorOf(item.fromEmail || item.from)} email={item.fromEmail} icon={icon} />
      <View style={styles.main}>
        <Text numberOfLines={1} style={[styles.from, { color: unread ? p.ink : p.ink2 }, unread && styles.bold]}>
          {item.from}
        </Text>
        <Text numberOfLines={1} style={[styles.subject, { color: unread ? p.inkRead : p.ink2 }]}>
          {item.subject || t("common.noSubject")}
        </Text>
        {item.line && (
          <Text numberOfLines={3} style={[styles.line, { color: p.ink2 }]}>
            {item.line}
          </Text>
        )}
      </View>
    </>
  );
  // the row's acts, in its menu and as VoiceOver's (the swipe is their shortcut: plan 397): Archive while it's in the Inbox
  const acts: MenuEntry[] = [
    ...(archive ? [{ key: "archive", label: t("actions.archive"), icon: "archive" as const, onPress: archive }] : []),
    ...(item.fromEmail ? [{ key: "notNewsletter", label: t("today.digest.notNewsletter"), icon: "remove" as const, onPress: () => void notOne() }] : []),
  ];
  const actions = acts.length ? acts.map((a) => ({ name: a.key, label: a.label })) : undefined;
  const onAction = (e: AccessibilityActionEvent) => acts.find((a) => a.key === e.nativeEvent.actionName)?.onPress?.();
  const menu: MenuEntry[] | null = acts.length ? [{ key: "open", label: t("common.open"), icon: "open", onPress: () => router.push(href) }, ...acts] : null;
  // an open menu closes when Archive comes or goes (archived elsewhere: Codex's code review, 6)
  const openMenu = useOwnedMenu(`${item.threadId}:${!!archive}`);
  // either way is Archive (the owner): leading alone, trailing with More beside it
  const swipe = archive ? { color: p.swipe.archive, icon: "archive" as const, label: t("actions.archive"), run: archive, leaves: true } : null;
  return (
    <SwipeRow id={`${item.threadId}:${attempt}`} leading={swipe} trailing={swipe} more={menu ? () => openMenu(menu) : null}>
      <ContextRow href={href} menu={menu} style={styles.row} first={first} label={label} actions={actions} onAction={onAction} onPress={() => router.push(href)}>
        {content}
      </ContextRow>
    </SwipeRow>
  );
}

const styles = StyleSheet.create({
  action: { fontSize: 17 },
  held: { opacity: 0.5 },
  row: { flexDirection: "row", gap: 12, paddingHorizontal: metrics.gutter, paddingTop: 12, paddingBottom: 13 },
  main: { flex: 1, minWidth: 0 },
  from: { fontSize: 17, lineHeight: 22, letterSpacing: -0.41 },
  bold: { fontWeight: "600" },
  subject: { fontSize: 15, lineHeight: 20, letterSpacing: -0.24, marginTop: 1 },
  line: { fontSize: 15, lineHeight: 20, letterSpacing: -0.24, marginTop: 2 },
});
