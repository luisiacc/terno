import { initials } from "@terno/client/format";
import { archiveNewsletters, notNewsletter } from "@terno/client/today-actions";
import type { DigestItem } from "@terno/core";
import { t } from "@terno/i18n";
import { Link, Stack, useRouter, type Href } from "expo-router";
import { useState } from "react";
import { FlatList, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useRpc } from "../../lib/use-rpc";
import { readerHref } from "../../routes";
import { client } from "../../rpc";
import { metrics, usePalette } from "../../theme";
import { ActionSheet } from "../../ui/action-sheet";
import { Avatar, colorOf } from "../../ui/avatar";
import { Empty } from "../../ui/empty";
import { RowSurface } from "../../ui/row-surface";
import { snack } from "../../ui/snack-store";

const TODAY = {};

/**
 * The newsletters page (plan 375 §4; the desktop's digest page, plans 145, 161 and 235), pushed from What matters' row: a
 * row per newsletter, its line under its subject, those still unread in the Inbox in full ink and the rest quieter. Archive
 * all takes the unread ones out of the Inbox (plan 145: read mail stays), with Undo; a long press (iOS's menu, Android's
 * sheet) opens it or says its sender isn't a newsletter, with Undo. Opening one reads it in this stack.
 */
export default function Newsletters() {
  const p = usePalette();
  const { data: digest } = useRpc("today.digest", TODAY, ["todayChanged", "changed"]);
  const live = new Set(digest?.liveIds ?? []);
  const archivable = digest?.items.filter((i) => live.has(i.threadId)) ?? [];
  const archive = async () => {
    try {
      const { archived, undo } = await archiveNewsletters(client, archivable);
      snack.show(t("today.digest.archived", { count: archived }), undo);
    } catch (error) {
      snack.error(error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <>
      <Stack.Screen
        options={{
          title: t("today.newsletters"),
          headerLargeTitleEnabled: false,
          headerRight: archivable.length
            ? () => (
                <Pressable accessibilityRole="button" onPress={() => void archive()} hitSlop={8}>
                  <Text style={[styles.action, { color: p.accent }]}>{t("today.digest.archiveAll", { count: archivable.length })}</Text>
                </Pressable>
              )
            : undefined,
        }}
      />
      <FlatList
        contentInsetAdjustmentBehavior="automatic"
        style={{ backgroundColor: p.bg }}
        contentContainerStyle={{ flexGrow: 1 }}
        data={digest?.items ?? []}
        keyExtractor={(i) => String(i.threadId)}
        ListEmptyComponent={digest !== undefined ? <Empty inList text={t("today.digest.allDone")} /> : undefined}
        renderItem={({ item, index }) => <Newsletter item={item} unread={live.has(item.threadId)} first={index === 0} />}
      />
    </>
  );
}

function Newsletter({ item, unread, first }: { item: DigestItem; unread: boolean; first: boolean }) {
  const p = usePalette();
  const router = useRouter();
  const [sheet, setSheet] = useState(false);
  const href = readerHref("matters", String(item.threadId)) as Href;
  const sender = item.from || item.fromEmail || "";
  const notOne = async () => {
    try {
      snack.show(t("today.digest.notNewsletterDone", { sender }), await notNewsletter(client, [{ email: item.fromEmail ?? "", name: item.from }]));
    } catch {
      snack.error(t("today.digest.notNewsletterFailed", { sender }));
    }
  };
  const label = [item.from, item.subject, item.line].filter(Boolean).join(", ");
  const content = (
    <>
      <Avatar initials={initials(item.from || item.fromEmail || "?")} color={colorOf(item.fromEmail || item.from)} />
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
  const actions = item.fromEmail ? [{ name: "notNewsletter", label: t("today.digest.notNewsletter") }] : undefined;
  const onAction = () => void notOne();
  if (Platform.OS === "ios" && item.fromEmail) {
    return (
      <Link href={href} asChild>
        <Link.Trigger>
          <RowSurface style={styles.row} first={first} label={label} actions={actions} onAction={onAction}>
            {content}
          </RowSurface>
        </Link.Trigger>
        <Link.Menu>
          <Link.MenuAction title={t("common.open")} icon="arrow.up.right.square" onPress={() => router.push(href)} />
          <Link.MenuAction title={t("today.digest.notNewsletter")} icon="xmark.circle" onPress={onAction} />
        </Link.Menu>
      </Link>
    );
  }
  return (
    <>
      <RowSurface style={styles.row} first={first} label={label} actions={actions} onAction={onAction} onPress={() => router.push(href)} {...(item.fromEmail ? { onLongPress: () => setSheet(true) } : {})}>
        {content}
      </RowSurface>
      {item.fromEmail ? (
        <ActionSheet
          open={sheet}
          onClose={() => setSheet(false)}
          entries={[
            { key: "open", label: t("common.open"), icon: "open", onPress: () => router.push(href) },
            { key: "notNewsletter", label: t("today.digest.notNewsletter"), icon: "remove", onPress: onAction },
          ]}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  action: { fontSize: 17 },
  row: { flexDirection: "row", gap: 12, paddingHorizontal: metrics.gutter, paddingTop: 12, paddingBottom: 13 },
  main: { flex: 1, minWidth: 0 },
  from: { fontSize: 17, lineHeight: 22, letterSpacing: -0.41 },
  bold: { fontWeight: "600" },
  subject: { fontSize: 15, lineHeight: 20, letterSpacing: -0.24, marginTop: 1 },
  line: { fontSize: 15, lineHeight: 20, letterSpacing: -0.24, marginTop: 2 },
});
