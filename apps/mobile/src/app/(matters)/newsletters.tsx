import { initials } from "@terno/client/format";
import type { DigestItem } from "@terno/core";
import { t } from "@terno/i18n";
import { Link, Stack } from "expo-router";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { useRpc } from "../../lib/use-rpc";
import { readerHref } from "../../routes";
import { client } from "../../rpc";
import { usePalette } from "../../theme";
import { Avatar, colorOf } from "../../ui/avatar";
import { Empty } from "../../ui/empty";
import { snack } from "../../ui/snack";

const TODAY = {};

/**
 * The newsletters page (plan 375 §4; the desktop's digest page, plans 145, 161 and 235), pushed from What matters' row: a
 * row per newsletter, its line under its subject, those still unread in the Inbox in full ink and the rest quieter. Archive
 * all takes the unread ones out of the Inbox (plan 145: read mail stays), with Undo; a long press says a sender isn't a
 * newsletter, with Undo. Opening one reads it in this stack.
 */
export default function Newsletters() {
  const p = usePalette();
  const { data: digest } = useRpc("today.digest", TODAY, ["todayChanged", "changed"]);
  const live = new Set(digest?.liveIds ?? []);
  const archivable = digest?.items.filter((i) => live.has(i.threadId)) ?? [];
  const archive = async () => {
    try {
      const r = await client.call("today.digestArchive", { items: archivable.map((i) => ({ threadId: i.threadId, lastDate: i.lastDate, messageCount: i.messageCount, ...(i.fromEmail ? { fromEmail: i.fromEmail } : {}) })) });
      const undoId = r.undoId;
      snack.show(t("today.digest.archived", { count: r.archived }), undoId === null ? undefined : () => client.call("threads.undo", { undoId }));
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
  const notNewsletter = async () => {
    const sender = item.from || item.fromEmail || "";
    try {
      await client.call("today.notNewsletter", { senders: [{ email: item.fromEmail ?? "", name: item.from }] });
      snack.show(t("today.digest.notNewsletterDone", { sender }), () => client.call("today.newsletterAgain", { email: item.fromEmail ?? "" }));
    } catch {
      snack.error(t("today.digest.notNewsletterFailed", { sender }));
    }
  };
  return (
    <Link href={readerHref("matters", String(item.threadId))} asChild>
      <Link.Trigger>
        <Pressable accessibilityRole="button" accessibilityLabel={[item.from, item.subject, item.line].filter(Boolean).join(", ")} style={({ pressed }) => [styles.row, { backgroundColor: pressed ? p.fill : p.bg }]}>
          {!first && <View style={[styles.hair, { backgroundColor: p.hair }]} />}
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
        </Pressable>
      </Link.Trigger>
      {item.fromEmail ? (
        <Link.Menu>
          <Link.MenuAction title={t("today.digest.notNewsletter")} icon="xmark.circle" onPress={() => void notNewsletter()} />
        </Link.Menu>
      ) : null}
    </Link>
  );
}

const styles = StyleSheet.create({
  action: { fontSize: 17 },
  row: { flexDirection: "row", gap: 12, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 13 },
  hair: { position: "absolute", top: 0, left: 72, right: 0, height: StyleSheet.hairlineWidth },
  main: { flex: 1, minWidth: 0 },
  from: { fontSize: 17, lineHeight: 22, letterSpacing: -0.41 },
  bold: { fontWeight: "600" },
  subject: { fontSize: 15, lineHeight: 20, letterSpacing: -0.24, marginTop: 1 },
  line: { fontSize: 15, lineHeight: 20, letterSpacing: -0.24, marginTop: 2 },
});
