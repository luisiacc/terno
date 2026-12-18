import { sendLaterChoices } from "@terno/client/send-later";
import { reminderWhen } from "@terno/client/when";
import type { ScheduledInfo, ScheduledSnapshot } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { useClient } from "../client-context";
import { useSendSound } from "../lib/use-send-sound";
import { useBoot } from "../lib/boot";
import { composer } from "../lib/composer";
import { haptic } from "../lib/haptics";
import { heldBackKey, live, rescheduleScheduled, scheduledEntries, scheduledNote, scheduledReply, scheduledTitle, sendScheduledNow, setScheduledUnlessReply, takeBackScheduled, takeBackText } from "../lib/scheduled";
import { useRpc } from "../lib/use-rpc";
import { metrics, usePalette } from "../theme";
import { useMenuSheetClose } from "./action-sheet";
import { useOwnedMenu } from "./menu-store";
import { UnlessReplyRow } from "./send-later";
import { pickOnAndroid, PickWhen } from "./sheet-rows";
import { snack } from "./snack-store";
import { type } from "./type";

/**
 * Plan 449 §4–5: a scheduled send's menu, from its Drafts row and the reader's line alike, on the root menu sheet:
 * Send now, Tomorrow at 8:00 AM, Pick a date… (a new time's Undo goes back to the old one while that still can be),
 * Don't send if they reply for a reply, and Edit message (it opens once the cancel is done). Its head is live (Codex
 * 11): when it sends, what's true of it now, and the switch, redrawn from the backend's snapshot as they change. While
 * it's cancelling the menu offers nothing, only what it says (Codex 6).
 */

/** The way to a send's menu from a row or a line; closed with what opened it (`identity`); Edit message opens within `within`'s accounts */
export function useScheduledMenu(identity: unknown, within: readonly number[] | null): { open: (s: ScheduledInfo) => void; sendNow: (s: ScheduledInfo) => void; at: (s: ScheduledInfo, at: number) => void; edit: (s: ScheduledInfo) => void } {
  const client = useClient();
  const boot = useBoot();
  const sound = useSendSound();
  const menu = useOwnedMenu(identity);
  const accounts = boot?.accounts;
  const sendNow = useCallback(
    (s: ScheduledInfo) =>
      void sendScheduledNow(client, s.draftId).then((error) => {
        if (error) return snack.error(error);
        sound("sent");
        haptic.act();
      }),
    [client, sound],
  );
  const at = useCallback(
    (s: ScheduledInfo, when: number) =>
      void rescheduleScheduled(client, s.draftId, when).then((r) => {
        if (!r.ok) return snack.error(r.message);
        haptic.act();
        snack.show(t(s.unlessReply ? "sendLater.scheduledUnlessReply" : "sendLater.scheduled", { when: reminderWhen(when) }), r.undo);
      }),
    [client],
  );
  const edit = useCallback(
    (s: ScheduledInfo) => {
      const before = composer.generation();
      void takeBackScheduled(client, s.draftId, (draft) => (composer.generation() === before ? composer.open(client, { kind: "draft", draft }, accounts ?? [], within, { idle: true }) : Promise.resolve(false))).then((r) => {
        const said = takeBackText(r);
        if (said?.error) snack.error(said.text);
        else if (said) snack.show(said.text);
      });
    },
    [client, accounts, within],
  );
  const open = useCallback(
    (s: ScheduledInfo) => {
      const now = Date.now();
      const pick = () => {
        const start = sendLaterChoices(Date.now(), { current: s.sendAt }).pickStart;
        if (Platform.OS !== "ios") return pickOnAndroid(start, (picked) => (picked === null ? snack.error(t("remind.past")) : at(s, picked)));
        menu([], undefined, <PickHead start={start} onPick={(picked) => at(s, picked)} />);
      };
      menu(scheduledEntries(s, now, { sendNow: () => sendNow(s), at: (when) => at(s, when), pick, edit: () => edit(s) }), undefined, <ScheduledHead shown={s} />);
    },
    [menu, sendNow, at, edit],
  );
  return { open, sendNow, at, edit };
}

/** iOS's Pick a date… for a scheduled send: the picker in the menu sheet, Schedule send closing it */
function PickHead({ start, onPick }: { start: number; onPick: (at: number) => void }) {
  const p = usePalette();
  const close = useMenuSheetClose();
  return (
    <View>
      <Text accessibilityRole="header" style={[styles.heading, { color: p.ink2 }]}>
        {t("dated.pickDate")}
      </Text>
      <PickWhen start={start} onPick={(at) => close(() => onPick(at))} />
    </View>
  );
}

/** The send as it is now: when, its line, its switch; the one it was opened for until the snapshot is read */
function ScheduledHead({ shown }: { shown: ScheduledInfo }) {
  const p = usePalette();
  const client = useClient();
  const { data } = useRpc("scheduled.list", {}, ["scheduled"]);
  const s = live(data, shown);
  // the switch moves at once; a refusal puts it back and says why (Codex 11)
  const [turned, setTurned] = useState<boolean | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const shownNow = useRef(true);
  useEffect(() => {
    shownNow.current = true;
    return () => {
      shownNow.current = false;
    };
  }, []);
  if (!s) {
    return <Text style={[styles.heading, { color: p.ink2 }]}>{t("errors.scheduledGone")}</Text>;
  }
  const on = turned ?? s.unlessReply === true;
  const turn = (next: boolean) => {
    setTurned(next);
    setProblem(null);
    void setScheduledUnlessReply(client, s.draftId, next).then((error) => {
      // the sheet gone meanwhile: its refusal is still said (Codex review 2)
      if (!shownNow.current) return void (error && snack.error(error));
      setTurned(null);
      if (error) setProblem(error);
    });
  };
  const note = scheduledNote(s);
  return (
    <View>
      <Text accessibilityRole="header" style={[styles.heading, { color: p.ink2 }]}>
        {scheduledTitle({ sendAt: s.sendAt, unlessReply: on || undefined })}
      </Text>
      {note ? <Text style={[styles.note, { color: note.danger ? p.danger : p.ink2 }]}>{note.text}</Text> : null}
      {scheduledReply(s) && !s.cancelling ? <UnlessReplyRow on={on} onChange={turn} /> : null}
      {problem ? (
        <Text accessibilityRole="alert" style={[styles.note, { color: p.danger }]}>
          {problem}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // the menu sheet's own heading and note (action-sheet.tsx)
  heading: { ...type.subhead, fontWeight: "500", paddingHorizontal: metrics.gutter, paddingVertical: 8 },
  note: { ...type.footnote, paddingHorizontal: metrics.gutter, marginTop: -4, paddingBottom: 8 },
});

/** a count that moves each time `heldBackKey` does: a list's `again` */
export function useHeldBackTurn(snapshot: ScheduledSnapshot | undefined): number {
  const key = heldBackKey(snapshot);
  const [seen, setSeen] = useState({ key, n: 0 });
  if (seen.key === key) return seen.n;
  setSeen({ key, n: seen.n + 1 });
  return seen.n + 1;
}

export { scheduledReply };
