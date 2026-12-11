import { presetLabel, presetWhen } from "@terno/client/when";
import type { FollowupRow, MessageDetail, ThreadDetail } from "@terno/core";
import { t } from "@terno/i18n";
import DateTimePicker, { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { useMemo, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { useClient } from "../client-context";
import { actOnFollowup } from "../lib/act";
import { useBoot } from "../lib/boot";
import { dayAtTime, followupLater, followupLaterAt, followupLaterStart, followupsIn, followupWords, threadFollowups } from "../lib/followups";
import { aiOffer } from "../lib/offer";
import { useRpc } from "../lib/use-rpc";
import { usePalette } from "../theme";
import { AiCard } from "./ai-card";
import { Icon } from "./icon";
import { Pill } from "./kit";
import { useOwnedMenu } from "./menu-store";
import { snack } from "./snack-store";
import { type } from "./type";

/**
 * Plan 380 §7: the reader's follow-ups, under the summary card: each open one of this conversation on its own card, in the
 * desktop's words (who owes what, then when it comes back), with Done and Later (its moments, or Pick a date…: the
 * system's picker, in the card on iOS and the system's dialogs on Android); the snack says what was done, with its Undo. Nothing where follow-ups aren't offered for its account, nor for mail in Trash or Spam; the
 * backend's snapshot is asked only then.
 */
export function ThreadFollowups({ thread, messages }: { thread: ThreadDetail["thread"]; messages: readonly MessageDetail[] }) {
  const boot = useBoot();
  const offer = useMemo(() => (boot ? aiOffer(boot) : null), [boot]);
  const asked = offer !== null && followupsIn(thread, offer);
  const { data } = useRpc("followups.list", asked ? {} : null, ["followups"]);
  const rows = useMemo(() => (offer ? threadFollowups(data?.rows, thread, offer) : []), [data, thread, offer]);
  if (!rows.length) return null;
  return (
    <View accessibilityRole="list" accessibilityLabel={t("followups.title")} style={styles.list}>
      {rows.map((row) => (
        <Followup key={row.id} row={row} messages={messages} />
      ))}
    </View>
  );
}

function Followup({ row, messages }: { row: FollowupRow; messages: readonly MessageDetail[] }) {
  const p = usePalette();
  const client = useClient();
  const openMenu = useOwnedMenu(`${row.id}:${row.revision}`);
  // one act at a time; the row goes by the backend's next snapshot, and stays (with the snack's why) when it failed
  const [busy, setBusy] = useState(false);
  // Pick a date… on iOS: the moment being picked, and the follow-up as it was then (its revision is what Later applies to)
  const [picking, setPicking] = useState<{ row: FollowupRow; at: number } | null>(null);
  const [past, setPast] = useState(false);
  const { line, when } = followupWords(row, messages);
  const act = (action: "done" | "later", at?: number, shown: FollowupRow = row) => {
    if (busy) return;
    setBusy(true);
    void actOnFollowup(client, shown, action, at).finally(() => setBusy(false));
  };
  /** a picked moment: Later to it when it's ahead, else said */
  const pickedAt = (shown: FollowupRow, picked: number): boolean => {
    const at = followupLaterAt(picked);
    if (at === null) return false;
    act("later", at, shown);
    return true;
  };
  const pick = () => {
    const shown = row;
    const start = followupLaterStart();
    setPast(false);
    if (Platform.OS === "ios") return setPicking({ row: shown, at: start });
    // Android: the system's day, then its time
    DateTimePickerAndroid.open({
      value: new Date(start),
      mode: "date",
      minimumDate: new Date(),
      onValueChange: (_, day) =>
        DateTimePickerAndroid.open({
          value: day,
          mode: "time",
          onValueChange: (__, time) => {
            if (!pickedAt(shown, dayAtTime(day, time))) snack.error(t("remind.past"));
          },
        }),
    });
  };
  const later = () => {
    const now = Date.now();
    openMenu(
      [
        ...followupLater(now).map((c) => ({ key: c.id, label: presetLabel(c.id), subtitle: presetWhen(c, now), onPress: () => act("later", c.at) })),
        { key: "pick", label: t("dated.pickDate"), onPress: pick },
      ],
      t("followup.later"),
    );
  };
  const move = () => {
    if (!picking) return;
    if (!pickedAt(picking.row, picking.at)) return setPast(true);
    setPicking(null);
  };
  return (
    <AiCard>
      <View accessible accessibilityLabel={when ? `${line}, ${when}` : line} style={styles.head}>
        <Icon name="later" size={15} color={p.ink2} />
        <Text style={[type.subhead, styles.line, { color: p.ink }]}>{line}</Text>
      </View>
      {when ? <Text style={[type.footnote, styles.when, { color: p.ink2 }]}>{when}</Text> : null}
      {picking ? (
        <View style={styles.picker}>
          <DateTimePicker
            accessibilityLabel={t("dated.pickDate")}
            value={new Date(picking.at)}
            mode="datetime"
            display="compact"
            minimumDate={new Date()}
            accentColor={p.accent}
            onValueChange={(_, date) => {
              setPast(false);
              setPicking((was) => was && { ...was, at: date.getTime() });
            }}
          />
          {past ? <Text style={[type.footnote, styles.past, { color: p.danger }]}>{t("remind.past")}</Text> : null}
          <View style={styles.pickActs}>
            <Pill filled label={t("dated.laterSet")} onPress={move} disabled={busy} />
            <Pill label={t("common.cancel")} onPress={() => setPicking(null)} />
          </View>
        </View>
      ) : (
        <View style={styles.acts}>
          <Pill label={t("followup.done")} onPress={() => act("done")} disabled={busy} />
          <Pill label={t("followup.later")} icon="down" onPress={later} disabled={busy} />
        </View>
      )}
    </AiCard>
  );
}

const styles = StyleSheet.create({
  list: { gap: 10, marginBottom: 12 },
  head: { flexDirection: "row", gap: 8, alignItems: "flex-start" },
  line: { flex: 1, fontWeight: "500" },
  // under the line's words, past the clock
  when: { marginTop: 2, marginLeft: 23 },
  acts: { flexDirection: "row", gap: 8, marginTop: 10, marginLeft: 23 },
  // the picker's date and time, then Move and Cancel, under the line's words
  picker: { marginTop: 10, marginLeft: 23, alignItems: "flex-start", gap: 8 },
  past: { marginTop: 2 },
  pickActs: { flexDirection: "row", gap: 8 },
});
