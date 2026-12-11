import { initials, listDate } from "@terno/client/format";
import type { Category } from "@terno/core";
import { t } from "@terno/i18n";
import { FlashList } from "@shopify/flash-list";
import { Stack, useRouter } from "expo-router";
import { memo, useMemo, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useClient } from "../../../client-context";
import { useBoot } from "../../../lib/boot";
import { inboxAccounts } from "../../../lib/followups";
import { addAll, addRow, emailsIn, rejectRow, rowsLeft, sortRows, type SortRow } from "../../../lib/to-sort";
import { useRpc } from "../../../lib/use-rpc";
import { readerHref } from "../../../routes";
import { markOf, metrics, usePalette } from "../../../theme";
import { Avatar, colorOf } from "../../../ui/avatar";
import { Empty } from "../../../ui/empty";
import { Icon } from "../../../ui/icon";
import { Loading } from "../../../ui/kit";
import { useOwnedMenu } from "../../../ui/menu-store";
import { type } from "../../../ui/type";

/**
 * To sort (plan 380 §7, design 16): the categories' suggestions as one list, look-alike mail folded into one row. Each row
 * is who and the whole subject, then its category as a choice you can change, Not and Add. Add All at the top files every
 * row into the category it shows; the line under the list says what Add does. An answered row leaves at once and comes
 * back if its act fails or is undone. Asked again when the counts move (`counts`, `categorized`).
 */
export default function ToSort() {
  const p = usePalette();
  const client = useClient();
  const boot = useBoot();
  const question = useMemo(() => (boot ? { limit: 200, ...inboxAccounts(boot.accounts) } : null), [boot]);
  const { data, error } = useRpc("categorize.suggestions", question, ["counts", "categorized", "categories"]);
  const categories = useMemo(() => [...(boot?.categories ?? [])].sort((a, b) => a.position - b.position), [boot]);
  const all = useMemo(() => sortRows(data?.items ?? [], categories), [data, categories]);
  // rows answered here, by their own conversation, out of the list until the act fails or is undone
  const [answered, setAnswered] = useState<ReadonlySet<number>>(new Set());
  // a row's category changed here, by its own conversation
  const [chosen, setChosen] = useState<ReadonlyMap<number, number>>(new Map());
  const rows = useMemo(() => rowsLeft(all, answered), [all, answered]);
  const hide = (ids: readonly number[]) => setAnswered((was) => new Set([...was, ...ids]));
  const show = (ids: readonly number[]) => setAnswered((was) => new Set([...was].filter((id) => !ids.includes(id))));
  const categoryOf = (row: SortRow): Category | undefined => categories.find((c) => c.id === (chosen.get(row.thread.id) ?? row.suggested));

  const add = (row: SortRow) => {
    const category = categoryOf(row);
    if (!category) return;
    hide([row.thread.id]);
    void addRow(client, row, category, () => show([row.thread.id])).then((ok) => ok || show([row.thread.id]));
  };
  const reject = (row: SortRow) => {
    hide([row.thread.id]);
    void rejectRow(client, row).then((ok) => ok || show([row.thread.id]));
  };
  const addEvery = () => {
    const shown = rows.filter((r) => categoryOf(r));
    if (!shown.length) return;
    hide(shown.map((r) => r.thread.id));
    void addAll(client, shown, (r) => categoryOf(r)!, (back) => show(back.map((r) => r.thread.id))).then((filed) => {
      const failed = shown.filter((r) => !filed.includes(r)).map((r) => r.thread.id);
      if (failed.length) show(failed);
    });
  };
  const choose = (row: SortRow, categoryId: number) => setChosen((was) => new Map(was).set(row.thread.id, categoryId));

  const title = t("sidebar.toSort");
  const addAllLabel = t("mobile.toSort.addAll");
  return (
    <>
      <Stack.Screen options={{ title, ...(Platform.OS === "ios" ? {} : { headerRight: rows.length ? () => <AddAllButton label={addAllLabel} onPress={addEvery} /> : undefined }) }} />
      {Platform.OS === "ios" && rows.length > 0 && (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button onPress={addEvery}>{addAllLabel}</Stack.Toolbar.Button>
        </Stack.Toolbar>
      )}
      {!boot || (!data && !error) ? (
        <Loading label={title} />
      ) : (
        <FlashList
          contentInsetAdjustmentBehavior="automatic"
          style={{ backgroundColor: p.bg }}
          contentContainerStyle={styles.content}
          data={rows}
          extraData={chosen}
          keyExtractor={(r) => String(r.thread.id)}
          ListHeaderComponent={rows.length ? <Text style={[type.footnote, styles.subtitle, { color: p.ink2 }]}>{t("mobile.toSort.subtitle", { count: emailsIn(rows) })}</Text> : null}
          ListEmptyComponent={<Empty inList text={error ?? t("review.empty.none")} />}
          ListFooterComponent={rows.length ? <Text style={[type.footnote, styles.teach, { color: p.ink2 }]}>{t("mobile.toSort.teach")}</Text> : null}
          renderItem={({ item, index }) => <SortRowView row={item} first={index === 0} category={categoryOf(item)} categories={categories} onAdd={add} onReject={reject} onChoose={choose} />}
        />
      )}
    </>
  );
}

function AddAllButton({ label, onPress }: { label: string; onPress: () => void }) {
  const p = usePalette();
  return (
    <Pressable accessibilityRole="button" hitSlop={8} onPress={onPress}>
      <Text style={[type.headline, { color: p.accent }]}>{label}</Text>
    </Pressable>
  );
}

const SortRowView = memo(function SortRowView({ row, first, category, categories, onAdd, onReject, onChoose }: { row: SortRow; first: boolean; category: Category | undefined; categories: readonly Category[]; onAdd: (row: SortRow) => void; onReject: (row: SortRow) => void; onChoose: (row: SortRow, categoryId: number) => void }) {
  const p = usePalette();
  const router = useRouter();
  const openMenu = useOwnedMenu(row.thread.id);
  const { thread } = row;
  const from = thread.fromName || thread.fromEmail;
  const many = row.threadIds.length > 1;
  const subject = thread.subject || t("common.noSubject");
  const name = category?.name ?? "";
  const pick = () =>
    openMenu(
      categories.map((c) => ({ key: String(c.id), label: c.name, ...(c.id === category?.id ? { icon: "check" as const } : {}), onPress: () => onChoose(row, c.id) })),
      t("mobile.toSort.category"),
    );
  return (
    <View style={styles.row}>
      {!first && <View style={[styles.hair, { backgroundColor: p.hair }]} />}
      <Pressable accessibilityRole="button" accessibilityLabel={`${from}, ${subject}${many ? `, ${t("mobile.toSort.count", { count: row.threadIds.length })}` : ""}`} onPress={() => router.push(readerHref("mail", String(thread.id)))} style={styles.top}>
        <Avatar initials={initials(from)} color={colorOf(thread.fromEmail || from)} />
        <View style={styles.main}>
          <View style={styles.l1}>
            <Text numberOfLines={1} style={[styles.from, { color: p.ink }]}>
              {from}
            </Text>
            <Text style={[type.subhead, { color: p.ink2 }]}>{many ? t("mobile.toSort.count", { count: row.threadIds.length }) : listDate(thread.lastDate)}</Text>
          </View>
          <Text style={[type.subhead, styles.subject, { color: p.ink2 }]}>{subject}</Text>
        </View>
      </Pressable>
      <View style={styles.decide}>
        <Pressable accessibilityRole="button" accessibilityLabel={`${t("mobile.toSort.category")}, ${name}`} onPress={pick} style={({ pressed }) => [styles.pick, { backgroundColor: pressed ? p.hair : p.fill }]}>
          <View style={[styles.dot, { backgroundColor: markOf(p, category?.color) }]} />
          <Text numberOfLines={1} style={[styles.pickText, { color: p.ink }]}>
            {name}
          </Text>
          <Icon name="down" size={12} color={p.ink2} />
        </Pressable>
        <View style={styles.acts}>
          <Pressable accessibilityRole="button" hitSlop={6} onPress={() => onReject(row)} style={({ pressed }) => [styles.skip, pressed && { opacity: 0.6 }]}>
            <Text style={[styles.actText, { color: p.ink2 }]}>{t("review.reject", { category: name })}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={many ? t("review.acceptGroup", { count: row.threadIds.length, category: name }) : t("review.accept", { category: name })} hitSlop={6} onPress={() => onAdd(row)} style={({ pressed }) => [styles.add, { backgroundColor: `${p.accent}${pressed ? "33" : "1f"}` }]}>
            <Text style={[styles.actText, styles.addText, { color: p.accent }]}>{t("mobile.toSort.add")}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  content: { flexGrow: 1 },
  subtitle: { paddingHorizontal: metrics.gutter, paddingBottom: 6 },
  row: { paddingTop: 14, paddingBottom: 15, paddingHorizontal: metrics.gutter },
  hair: { position: "absolute", top: 0, right: 0, left: metrics.hairInset, height: StyleSheet.hairlineWidth },
  top: { flexDirection: "row", gap: 12 },
  main: { flex: 1, minWidth: 0 },
  l1: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  from: { flex: 1, fontSize: 17, lineHeight: 22, fontWeight: "600", letterSpacing: -0.41 },
  subject: { marginTop: 2 },
  // under the words, past the face
  decide: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 11, marginLeft: metrics.face + 12 },
  pick: { flexDirection: "row", alignItems: "center", gap: 7, minHeight: 36, paddingLeft: 13, paddingRight: 11, borderRadius: 18, flexShrink: 1 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  pickText: { fontSize: 15, fontWeight: "500", flexShrink: 1 },
  acts: { marginLeft: "auto", flexDirection: "row", alignItems: "center", gap: 6 },
  skip: { minHeight: 36, paddingHorizontal: 10, justifyContent: "center" },
  add: { minHeight: 36, paddingHorizontal: 14, borderRadius: 18, justifyContent: "center" },
  actText: { fontSize: 15, fontWeight: "500" },
  addText: { fontWeight: "600" },
  teach: { paddingTop: 18, paddingBottom: 40, paddingRight: metrics.gutter, paddingLeft: metrics.hairInset },
});
