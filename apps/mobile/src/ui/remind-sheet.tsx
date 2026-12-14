import type { RpcLike } from "@terno/client/rpc";
import { presetLabel, presetWhen, reminderWhen } from "@terno/client/when";
import { defaultRemindAt, remindPresets, type ReminderKind } from "@terno/core";
import { t } from "@terno/i18n";
import { useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { haptic } from "../lib/haptics";
import { setReminder } from "../lib/reminders";
import { metrics, usePalette } from "../theme";
import { useMenuSheetClose } from "./action-sheet";
import { menuSheet } from "./menu-store";
import { ChoiceRow, pickOnAndroid, PickWhen, SwitchRow } from "./sheet-rows";
import { snack } from "./snack-store";
import { type } from "./type";

/**
 * Plan 448 §4 (owner's D1: opened only from Ask for now): a reminder for one conversation, on the root menu sheet. "If
 * no reply" first, as a switch (Codex 2: a conditional sentence comes here too), then the time the sentence gave when
 * it's ahead, the presets for that kind and Pick a date… (starting at the sentence's time, else tomorrow at 9). A time
 * gone by is said, and nothing is set. Picking one sets it (replacing the conversation's, as the desktop's picker does)
 * and says so with Undo; closing the sheet sets nothing.
 */
export function openRemindSheet(rpc: RpcLike, threadId: number, at: number | null): void {
  const picked = (dueAt: number, kind: ReminderKind) =>
    void setReminder(rpc, threadId, dueAt, kind, (text) => void snack.show(text)).then((r) => {
      if (!r.ok) return void snack.error(r.text);
      haptic.act();
      snack.show(r.text, r.undo);
    });
  menuSheet.open([], undefined, <RemindHead at={at} onPick={picked} />);
}

export function RemindHead({ at, onPick }: { at: number | null; onPick: (dueAt: number, kind: ReminderKind) => void }) {
  const p = usePalette();
  const close = useMenuSheetClose();
  // the moment the sheet opened: its choices stay what they said while it's open
  const [now] = useState(Date.now);
  const [noReply, setNoReply] = useState(false);
  const [picking, setPicking] = useState(false);
  const [past, setPast] = useState(false);
  const kind: ReminderKind = noReply ? "noReply" : "always";
  const asked = at !== null && at > now ? at : null;
  const start = asked ?? defaultRemindAt(new Date(now));
  // the choices keep the times they showed: one gone by while the sheet stayed open sets nothing, and says so (Codex's
  // code review, 10)
  const go = (dueAt: number) => {
    if (dueAt > Date.now()) return close(() => onPick(dueAt, kind));
    setPicking(false);
    setPast(true);
  };
  const pick = () => {
    setPast(false);
    if (Platform.OS === "ios") return setPicking(true);
    pickOnAndroid(start, (ahead) => (ahead === null ? setPast(true) : go(ahead)));
  };
  if (picking) {
    return (
      <View>
        <Text accessibilityRole="header" style={[styles.heading, { color: p.ink2 }]}>
          {t("dated.pickDate")}
        </Text>
        <PickWhen start={start} label={t("remind.set")} onPick={go} onBack={() => setPicking(false)} />
      </View>
    );
  }
  return (
    <View>
      <Text accessibilityRole="header" style={[styles.heading, { color: p.ink2 }]}>
        {t("remind.title")}
      </Text>
      <SwitchRow label={t("remind.kind.noReply")} hint={t("mobile.remind.noReplyHint")} on={noReply} onChange={setNoReply} />
      {asked !== null ? <ChoiceRow label={t("mobile.remind.asked", { when: reminderWhen(asked, now) })} onPress={() => go(asked)} /> : null}
      {remindPresets(new Date(now), kind).map((preset) => (
        <ChoiceRow key={preset.id} label={presetLabel(preset.id)} subtitle={presetWhen(preset, now)} onPress={() => go(preset.at)} />
      ))}
      <ChoiceRow label={t("dated.pickDate")} onPress={pick} />
      {past ? (
        <Text accessibilityRole="alert" style={[styles.past, { color: p.danger }]}>
          {t("remind.past")}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // the menu sheet's own heading (action-sheet.tsx)
  heading: { ...type.subhead, fontWeight: "500", paddingHorizontal: metrics.gutter, paddingVertical: 8 },
  past: { ...type.footnote, paddingHorizontal: metrics.gutter, paddingVertical: 8 },
});
