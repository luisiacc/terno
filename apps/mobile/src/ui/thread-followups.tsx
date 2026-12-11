import { presetLabel, presetWhen } from "@terno/client/when";
import type { FollowupRow, MessageDetail, ThreadDetail } from "@terno/core";
import { t } from "@terno/i18n";
import { useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useClient } from "../client-context";
import { actOnFollowup } from "../lib/act";
import { useBoot } from "../lib/boot";
import { followupLater, followupsIn, followupWords, threadFollowups } from "../lib/followups";
import { aiOffer } from "../lib/offer";
import { useRpc } from "../lib/use-rpc";
import { usePalette } from "../theme";
import { AiCard } from "./ai-card";
import { Icon } from "./icon";
import { Pill } from "./kit";
import { useOwnedMenu } from "./menu-store";
import { type } from "./type";

/**
 * Plan 380 §7: the reader's follow-ups, under the summary card: each open one of this conversation on its own card, in the
 * desktop's words (who owes what, then when it comes back), with Done and Later (any moment ahead); the snack says what
 * was done, with its Undo. Nothing where follow-ups aren't offered for its account, nor for mail in Trash or Spam; the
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
  const { line, when } = followupWords(row, messages);
  const act = (action: "done" | "later", at?: number) => {
    if (busy) return;
    setBusy(true);
    void actOnFollowup(client, row, action, at).finally(() => setBusy(false));
  };
  const later = () => {
    const now = Date.now();
    openMenu(
      followupLater(now).map((c) => ({ key: c.id, label: presetLabel(c.id), subtitle: presetWhen(c, now), onPress: () => act("later", c.at) })),
      t("followup.later"),
    );
  };
  return (
    <AiCard>
      <View accessible accessibilityLabel={when ? `${line}, ${when}` : line} style={styles.head}>
        <Icon name="later" size={15} color={p.ink2} />
        <Text style={[type.subhead, styles.line, { color: p.ink }]}>{line}</Text>
      </View>
      {when ? <Text style={[type.footnote, styles.when, { color: p.ink2 }]}>{when}</Text> : null}
      <View style={styles.acts}>
        <Pill label={t("followup.done")} onPress={() => act("done")} disabled={busy} />
        <Pill label={t("followup.later")} icon="down" onPress={later} disabled={busy} />
      </View>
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
});
