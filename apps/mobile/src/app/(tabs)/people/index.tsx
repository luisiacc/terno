import { initials, listDate } from "@terno/client/format";
import { personRow } from "@terno/client/people";
import type { PersonEntry, PersonOpen } from "@terno/core";
import { t } from "@terno/i18n";
import { FlashList } from "@shopify/flash-list";
import { Stack, useRouter } from "expo-router";
import { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useRpc } from "../../../lib/use-rpc";
import { personHref } from "../../../routes";
import { metrics, usePalette } from "../../../theme";
import { Avatar, colorOf } from "../../../ui/avatar";
import { Empty } from "../../../ui/empty";
import { HeaderActions } from "../../../ui/header-actions";
import { Loading } from "../../../ui/kit";
import { RowSurface } from "../../../ui/row-surface";
import { type } from "../../../ui/type";

const ASK = {};
type Row = { kind: "open"; person: PersonOpen } | { kind: "quiet"; person: PersonEntry & { key: string } };

/**
 * People (plan 281, design 08): one list, longest wait first: who has something open with you, its first thing in words
 * and how long it's waited, then everyone else you write to, quieter, with your last email. A row opens their page.
 */
export default function People() {
  const p = usePalette();
  const { data, error } = useRpc("people.list", ASK, ["todayChanged", "changed", "personRules"]);
  const rows = useMemo<Row[]>(() => {
    if (!data) return [];
    const open = new Set(data.open.map((o) => o.key));
    return [...data.open.map((person) => ({ kind: "open" as const, person })), ...(data.everyone ?? []).filter((e) => !open.has(e.key)).map((person) => ({ kind: "quiet" as const, person }))];
  }, [data]);
  const now = Date.now();
  return (
    <>
      <Stack.Screen options={{ title: t("people.title") }} />
      <HeaderActions compose={{}} settings />
      {!data && !error ? (
        <Loading label={t("people.title")} />
      ) : (
        <FlashList
          contentInsetAdjustmentBehavior="automatic"
          style={{ backgroundColor: p.bg }}
          contentContainerStyle={styles.content}
          data={rows}
          keyExtractor={(r) => r.person.key}
          getItemType={(r) => r.kind}
          ListEmptyComponent={<Empty inList text={error ? t("people.listFailed") : data?.index === "warming" ? t("people.warming") : t("people.empty")} />}
          renderItem={({ item, index }) => <PersonListRow row={item} first={index === 0} now={now} />}
        />
      )}
    </>
  );
}

function PersonListRow({ row, first, now }: { row: Row; first: boolean; now: number }) {
  const p = usePalette();
  const router = useRouter();
  const { person } = row;
  const name = person.name || person.email;
  const open = row.kind === "open" ? personRow(row.person, now) : null;
  const quietLine = row.kind === "quiet" && row.person.last ? t("people.lastEmail", { when: listDate(row.person.last, now) }) : person.email;
  const label = open ? [name, `${open.label}, ${open.text}`, open.when?.said, open.more ? t("people.moreSaid", { count: open.more }) : null].filter(Boolean).join(", ") : `${name}, ${quietLine}`;
  return (
    <RowSurface first={first} style={styles.row} label={label} onPress={() => router.push(personHref(person.email, name))}>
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
              {open.more ? ` ${t("people.more", { count: open.more })}` : ""}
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
});
