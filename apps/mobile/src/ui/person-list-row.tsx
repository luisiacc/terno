import { initials, listDate } from "@terno/client/format";
import { personRow, type PeopleRow } from "@terno/client/people";
import { t } from "@terno/i18n";
import { useRouter } from "expo-router";
import { StyleSheet, Text, View } from "react-native";
import { personHref } from "../routes";
import { metrics, usePalette } from "../theme";
import { Avatar, colorOf } from "./avatar";
import { RowSurface } from "./row-surface";
import { type } from "./type";

type Row = Extract<PeopleRow, { kind: "person" }>;

/**
 * `last`: their last conversation's date as their page has it (0: none; undefined: not asked yet), never the index's. It
 * sits at the line's end, as the desktop's (plan 430): the address under the name never changes as dates come in.
 */
export function PersonListRow({ row, first, now, last, onOpen }: { row: Row; first: boolean; now: number; last: number | undefined; onOpen: () => void }) {
  const p = usePalette();
  const router = useRouter();
  const person = row;
  const name = person.name || person.email;
  const open = row.open && row.open.items.length ? personRow(row.open, now) : null;
  const lastEmail = !open && last ? t("people.lastEmail", { when: listDate(last, now) }) : null;
  const label = open ? [name, `${open.label}, ${open.text}`, open.when?.said, open.more ? t("people.andMore", { count: open.more }) : null].filter(Boolean).join(", ") : [name, person.email, lastEmail].filter(Boolean).join(", ");
  return (
    <RowSurface
      first={first}
      style={styles.row}
      label={label}
      onPress={() => {
        onOpen();
        // People is on the Mail tab's stack (plan 431)
        router.push(personHref(person.email, name, "mail"));
      }}
    >
      <Avatar initials={initials(name)} color={colorOf(person.email || name)} />
      <View style={styles.main}>
        <View style={styles.l1}>
          <Text numberOfLines={1} style={[type.headline, styles.name, { color: open ? p.ink : p.ink2 }, !open && styles.quiet]}>
            {name}
          </Text>
          {open?.when ? <Text style={[type.subhead, styles.when, { color: open.when.late ? p.danger : p.inkRead }]}>{open.when.text}</Text> : null}
          {/* one line, never more than its share: the name keeps the rest, and the row's height stays as the date comes */}
          {lastEmail ? (
            <Text numberOfLines={1} style={[type.subhead, styles.lastEmail, { color: p.inkRead }]}>
              {lastEmail}
            </Text>
          ) : null}
        </View>
        <Text numberOfLines={1} style={[type.subhead, { color: open ? p.sentence : p.ink2 }]}>
          {open ? (
            <>
              <Text style={[styles.kind, { color: p.ink }]}>{open.label}</Text> · {open.text}
              {open.more ? ` ${t("people.andMore", { count: open.more })}` : ""}
            </>
          ) : (
            person.email
          )}
        </Text>
      </View>
    </RowSurface>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: metrics.gutter, paddingVertical: 12 },
  main: { flex: 1, minWidth: 0, gap: 2 },
  l1: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  name: { flex: 1 },
  quiet: { fontWeight: "400" },
  when: { fontWeight: "500" },
  lastEmail: { flexShrink: 1, maxWidth: "45%" },
  kind: { fontWeight: "500" },
});
