import { initials, listDate } from "@terno/client/format";
import { peopleRows, personRow, type PeopleRow } from "@terno/client/people";
import { t } from "@terno/i18n";
import { FlashList, type ViewToken } from "@shopify/flash-list";
import { Stack, useRouter } from "expo-router";
import { useCallback, useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { usePeopleList } from "../../../lib/people";
import { personHref } from "../../../routes";
import { metrics, usePalette } from "../../../theme";
import { Avatar, colorOf } from "../../../ui/avatar";
import { Empty } from "../../../ui/empty";
import { barTitled, LargeBarTitle } from "../../../ui/bar-title";
import { HeaderActions } from "../../../ui/header-actions";
import { Loading, Pill } from "../../../ui/kit";
import { RowSurface } from "../../../ui/row-surface";
import { type } from "../../../ui/type";

type Row = Extract<PeopleRow, { kind: "person" }>;

/**
 * People (plan 281, design 08): one list, longest wait first: who has something open with you, its first thing in words
 * and how long it's waited, then everyone else you write to, quieter, with your last email. A row opens their page, and
 * holds its place while they're worked on. Read only while it's shown (`usePeopleList`); a refresh that fails says so
 * over the rows it keeps, with Try Again.
 */
/** New message from any account (the same object each render: HeaderActions is memoized) */
const ANY_ACCOUNT = {};

export default function People() {
  const p = usePalette();
  const { state, store } = usePeopleList();
  const { list, failed, held, lastEmails } = state;
  const rows = useMemo(() => peopleRows(list, "", null, held, "longest").filter((r): r is Row => r.kind === "person"), [list, held]);
  const now = Date.now();
  const onViewable = useCallback(({ viewableItems }: { viewableItems: ViewToken<Row>[] }) => store.askLastEmails(viewableItems.flatMap((v) => (v.item && !v.item.open ? [v.item.email] : []))), [store]);
  const notice = failed ? t("people.listFailed") : list?.index === "off" ? t("people.off") : null;
  return (
    <>
      {/* the title beside you in the bar, no large title's band under it (owner, 2026-12-12) */}
      <Stack.Screen options={barTitled(t("people.title"), p)} />
      <LargeBarTitle title={t("people.title")} />
      <HeaderActions compose={ANY_ACCOUNT} settings />
      {!list && !failed ? (
        <Loading label={t("people.title")} />
      ) : (
        <FlashList
          contentInsetAdjustmentBehavior="automatic"
          style={{ backgroundColor: p.bg }}
          contentContainerStyle={styles.content}
          data={rows}
          keyExtractor={(r) => r.key}
          getItemType={(r) => (r.open?.items.length ? "open" : "quiet")}
          onViewableItemsChanged={onViewable}
          ListHeaderComponent={
            rows.length > 0 && notice ? (
              <View style={styles.notice}>
                <Text style={[type.subhead, styles.noticeText, { color: p.ink2 }]}>{notice}</Text>
                {failed && <Pill label={t("app.tryAgain")} onPress={store.refresh} />}
              </View>
            ) : null
          }
          ListEmptyComponent={
            <Empty inList text={notice ?? (list?.index === "warming" ? t("people.warming") : t("people.empty"))}>
              {failed && <Pill label={t("app.tryAgain")} onPress={store.refresh} />}
            </Empty>
          }
          renderItem={({ item, index }) => <PersonListRow row={item} first={index === 0} now={now} last={lastEmails.get(item.email)} onOpen={() => store.hold(item.key)} />}
        />
      )}
    </>
  );
}

/** `last`: their last conversation's date as their page has it (0: none; undefined: not asked yet), never the index's */
function PersonListRow({ row, first, now, last, onOpen }: { row: Row; first: boolean; now: number; last: number | undefined; onOpen: () => void }) {
  const p = usePalette();
  const router = useRouter();
  const person = row;
  const name = person.name || person.email;
  const open = row.open && row.open.items.length ? personRow(row.open, now) : null;
  const quietLine = !open && last ? t("people.lastEmail", { when: listDate(last, now) }) : person.email;
  const label = open ? [name, `${open.label}, ${open.text}`, open.when?.said, open.more ? t("people.andMore", { count: open.more }) : null].filter(Boolean).join(", ") : `${name}, ${quietLine}`;
  return (
    <RowSurface
      first={first}
      style={styles.row}
      label={label}
      onPress={() => {
        onOpen();
        router.push(personHref(person.email, name));
      }}
    >
      <Avatar initials={initials(name)} color={colorOf(person.email || name)} />
      <View style={styles.main}>
        <View style={styles.l1}>
          <Text numberOfLines={1} style={[type.headline, styles.name, { color: open ? p.ink : p.ink2 }, !open && styles.quiet]}>
            {name}
          </Text>
          {open?.when ? <Text style={[type.subhead, styles.when, { color: open.when.late ? p.danger : p.inkRead }]}>{open.when.text}</Text> : null}
        </View>
        <Text numberOfLines={1} style={[type.subhead, { color: open ? p.sentence : p.ink2 }]}>
          {open ? (
            <>
              <Text style={[styles.kind, { color: p.ink }]}>{open.label}</Text> · {open.text}
              {open.more ? ` ${t("people.andMore", { count: open.more })}` : ""}
            </>
          ) : (
            quietLine
          )}
        </Text>
      </View>
    </RowSurface>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: metrics.gutter, paddingVertical: 12 },
  main: { flex: 1, minWidth: 0, gap: 2 },
  l1: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  name: { flex: 1 },
  quiet: { fontWeight: "400" },
  when: { fontWeight: "500" },
  kind: { fontWeight: "500" },
  notice: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: metrics.gutter, paddingVertical: 10 },
  noticeText: { flex: 1 },
});
