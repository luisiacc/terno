import { formatNumber, t } from "@terno/i18n";
import { FlashList } from "@shopify/flash-list";
import { Stack, useRouter, type Href } from "expo-router";
import { useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useBoot, useCounts } from "../../../lib/boot";
import { useMailScope } from "../../../lib/mail-scope";
import { folderPageRows, type FolderRow } from "../../../lib/mailboxes";
import { useRpc } from "../../../lib/use-rpc";
import { mailboxHref } from "../../../routes";
import { metrics, usePalette } from "../../../theme";
import { Empty } from "../../../ui/empty";
import { HeaderActions } from "../../../ui/header-actions";
import { Icon } from "../../../ui/icon";
import { Loading, ripple, showsPressed } from "../../../ui/kit";
import { type } from "../../../ui/type";

/**
 * Plan 419 §3: Folders, from the Mail menu: the Mail scope's accounts' folder trees (each under its account's name when
 * there are several), as the desktop draws them; each opens its list.
 */
export default function Folders() {
  const p = usePalette();
  const boot = useBoot();
  const allCounts = useCounts();
  const scope = useMailScope();
  const scoped = useRpc("counts.get", scope.ids ? { accounts: [...scope.ids] } : null, ["counts"]).data;
  const counts = scope.ids ? scoped : allCounts;
  const rows = useMemo(() => (boot && counts ? folderPageRows(scope.accounts, boot.folders, counts) : null), [boot, counts, scope.accounts]);
  return (
    <>
      <Stack.Screen options={{ title: t("mobile.folders") }} />
      <HeaderActions compose={{ accountId: scope.accountId }} />
      {!rows ? (
        <Loading label={t("mobile.folders")} />
      ) : (
        <FlashList
          contentInsetAdjustmentBehavior="automatic"
          style={{ backgroundColor: p.bg }}
          contentContainerStyle={styles.content}
          data={rows}
          keyExtractor={(r) => r.key}
          getItemType={(r) => r.kind}
          ListEmptyComponent={<Empty inList text={t("mobile.mail.noFolders")} />}
          renderItem={({ item, index }) => <Row row={item} first={index === 0 || rows[index - 1]?.kind === "header"} />}
        />
      )}
    </>
  );
}

function Row({ row, first }: { row: FolderRow; first: boolean }) {
  const p = usePalette();
  const router = useRouter();
  if (row.kind === "header") {
    return (
      <Text accessibilityRole="header" style={[type.footnote, styles.header, { color: p.ink2 }]}>
        {row.label}
      </Text>
    );
  }
  const to = row.open;
  const open = to ? () => router.push(mailboxHref(to) as Href) : undefined;
  const label = row.count ? `${row.label}, ${t("list.row.unread")} ${formatNumber(row.count)}` : row.label;
  const indent = metrics.gutter + row.depth * 20;
  return (
    <Pressable {...ripple(p)} accessibilityRole={open ? "button" : "text"} accessibilityLabel={label} disabled={!open} onPress={open} style={({ pressed }) => [styles.row, { paddingLeft: indent, backgroundColor: showsPressed(pressed) ? p.fill : p.bg }]}>
      {!first && <View style={[styles.hair, { left: indent + 40, backgroundColor: p.hair }]} />}
      <View style={styles.icon}>
        <Icon name="folder" size={22} color={open ? p.accent : p.ink3} />
      </View>
      <Text numberOfLines={1} style={[type.body, styles.label, { color: open ? p.ink : p.ink2 }]}>
        {row.label}
      </Text>
      {row.count > 0 && <Text style={[type.body, { color: p.ink2 }]}>{formatNumber(row.count)}</Text>}
      {open && <Icon name="next" size={14} color={p.ink3} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: 40, flexGrow: 1 },
  header: { paddingHorizontal: metrics.gutter, paddingTop: 28, paddingBottom: 6, textTransform: "uppercase" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48, paddingRight: metrics.gutter },
  hair: { position: "absolute", top: 0, right: 0, height: StyleSheet.hairlineWidth },
  icon: { width: 28, alignItems: "center" },
  label: { flex: 1 },
});
