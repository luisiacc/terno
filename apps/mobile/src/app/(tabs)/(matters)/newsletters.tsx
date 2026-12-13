import { initials } from "@terno/client/format";
import { archiveNewsletters, notNewsletter } from "@terno/client/today-actions";
import type { DigestItem } from "@terno/core";
import { t } from "@terno/i18n";
import { Stack, useRouter, type Href } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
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

const TODAY = {};

/**
 * The newsletters page (plan 375 §4; the desktop's digest page, plans 145, 161 and 235), pushed from What matters' row: a
 * row per newsletter, its line under its subject, those still unread in the Inbox in full ink and the rest quieter. Archive
 * all takes the unread ones out of the Inbox (plan 145: read mail stays), with Undo; a long press (iOS's menu, Android's
 * sheet) opens it or says its sender isn't a newsletter, with Undo. Opening one reads it in this stack. Until the digest
 * comes, a spinner; a failure says so with Retry; Archive all is held while it runs (plan 400, Astra's review 21).
 */
export default function Newsletters() {
  const p = usePalette();
  const client = useClient();
  const { reads } = useSpace();
  const { data: digest, error, refresh } = useRpc("today.digest", { ...TODAY, ...reads }, ["todayChanged", "changed"]);
  const [archiving, setArchiving] = useState(false);
  const live = new Set(digest?.liveIds ?? []);
  // plan 445: in the Inbox (unread or read), so never in Spam: its sender's icon may show
  const inbox = new Set([...(digest?.liveIds ?? []), ...(digest?.readIds ?? [])]);
  const archivable = digest?.items.filter((i) => live.has(i.threadId)) ?? [];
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
      <FlatList
        contentInsetAdjustmentBehavior="automatic"
        style={{ backgroundColor: p.bg }}
        contentContainerStyle={{ flexGrow: 1 }}
        data={digest?.items ?? []}
        keyExtractor={(i) => String(i.threadId)}
        ListEmptyComponent={
          error ? <FailedLine where="list" text={error} onRetry={retry} /> : digest === undefined ? <Loading label={t("today.newsletters")} /> : <Empty inList text={t("today.digest.allDone")} />
        }
        // a later ask that failed: the digest shown stays, the failure under it
        ListFooterComponent={error && digest?.items.length ? <FailedLine text={error} onRetry={retry} /> : undefined}
        renderItem={({ item, index }) => <Newsletter item={item} unread={live.has(item.threadId)} icon={inbox.has(item.threadId)} first={index === 0} />}
      />
    </>
  );
}

function Newsletter({ item, unread, icon, first }: { item: DigestItem; unread: boolean; icon: boolean; first: boolean }) {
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
  const actions = item.fromEmail ? [{ name: "notNewsletter", label: t("today.digest.notNewsletter") }] : undefined;
  const onAction = () => void notOne();
  const menu = item.fromEmail
    ? [
        { key: "open", label: t("common.open"), icon: "open" as const, onPress: () => router.push(href) },
        { key: "notNewsletter", label: t("today.digest.notNewsletter"), icon: "remove" as const, onPress: onAction },
      ]
    : null;
  return (
    <ContextRow href={href} menu={menu} style={styles.row} first={first} label={label} actions={actions} onAction={onAction} onPress={() => router.push(href)}>
      {content}
    </ContextRow>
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
