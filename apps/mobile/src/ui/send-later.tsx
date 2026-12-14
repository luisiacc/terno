import { sendLaterChoices, type AskedAt, type Later } from "@terno/client/send-later";
import { reminderWhen } from "@terno/client/when";
import { t } from "@terno/i18n";
import { useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from "react";
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View, type HostInstance } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { sendLaterRecord } from "../host/send-later-record";
import { tomorrowWords } from "../lib/scheduled";
import { metrics, usePalette } from "../theme";
import { Icon } from "./icon";
import { ripple } from "./kit";
import { useReduceMotion } from "./reduce-motion";
import { ChoiceRow, pickOnAndroid, PickWhen, SwitchRow } from "./sheet-rows";
import { type } from "./type";

/**
 * Plan 449: Send later's parts on the phone, the composer's sheet and a scheduled send's menu alike: "Don't send if they
 * reply" as a real switch with what it does under it (first, since picking a time schedules at once: plan 435's rating
 * round 2), the times as the menu sheet's rows, and Pick a date… (`sheet-rows`). A time already past is said and
 * nothing is scheduled.
 */

/**
 * The composer's Send (§3): a press sends; held, Send later (iOS Mail's gesture), and VoiceOver's and TalkBack's action of
 * the same name. A press that became a hold never sends: Pressable gives a hold its long press and no press.
 */
export function SendButton({ ref, sending, held, label, onSend, onLater }: { ref?: Ref<HostInstance>; sending: boolean; held: boolean; label?: string; onSend: () => void; onLater: () => void }) {
  const p = usePalette();
  // when the finger came down: a hold that drifted (Pressable then drops its long press yet still gives the press on
  // release) is still a hold, never a send (Codex review 1)
  const downAt = useRef<number | null>(null);
  const press = () => {
    const at = downAt.current;
    downAt.current = null;
    if (wasHeld(at, Date.now())) return onLater();
    onSend();
  };
  return (
    <Pressable
      {...ripple(p)}
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={label ?? t("common.send")}
      accessibilityState={{ busy: sending, disabled: held }}
      accessibilityActions={held ? [] : [{ name: "sendLater", label: t("sendLater.button") }]}
      onAccessibilityAction={(e) => e.nativeEvent.actionName === "sendLater" && onLater()}
      disabled={held}
      hitSlop={6}
      onPressIn={() => void (downAt.current = Date.now())}
      onPress={press}
      onLongPress={() => {
        downAt.current = null;
        onLater();
      }}
      style={[styles.send, { backgroundColor: p.accent }, held && !sending && styles.dim]}
    >
      {sending ? <ActivityIndicator color={p.onAccent} /> : <Icon name="send" size={18} color={p.onAccent} />}
    </Pressable>
  );
}

/** React Native's own long press: 500 ms down */
export const HOLD_MS = 500;
/** a press that was down as long as a hold: Send later's, not Send's */
export const wasHeld = (downAt: number | null, upAt: number): boolean => downAt !== null && upAt - downAt >= HOLD_MS;

/** Send later's switch: "Don't send if they reply", with what it does under it */
export function UnlessReplyRow({ on, onChange, disabled = false }: { on: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  return <SwitchRow icon="reply" label={t("sendLater.unlessReply")} hint={t("sendLater.unlessReplyHint")} on={on} onChange={onChange} disabled={disabled} />;
}

/**
 * The composer's Send later (§3), drawn over the composer inside its own sheet as Write's is (Codex 10: the root menu
 * sheet sits under the composer's page sheet). The switch (for a reply that can wait: `reply`) is the phone's
 * remembered one, taken with the time picked; then the time a sentence asked for (plan 448), with Send now beside an
 * exact one, Tomorrow at 8:00 AM and Pick a date…; under them, where it sends from.
 */
export function SendLaterSheet({ reply, asked, onLater, onNow, onClose }: { reply: boolean; asked?: AskedAt | null; onLater: (later: Later) => void; onNow: () => void; onClose: () => void }) {
  const p = usePalette();
  const reduced = useReduceMotion();
  const { bottom } = useSafeAreaInsets();
  const remembered = useSyncExternalStore(sendLaterRecord.subscribe, sendLaterRecord.unlessReply);
  const unlessReply = reply && remembered;
  // the moment the sheet opened: its choices stay what they said while it's open
  const [now] = useState(Date.now);
  const choices = sendLaterChoices(now, { asked: asked ?? null });
  const [picking, setPicking] = useState(false);
  // Android's dialogs gave a moment gone by: said here, the sheet still open
  const [past, setPast] = useState(false);
  const later = (at: number) => onLater({ at, ...(unlessReply && { unlessReply: true }) });
  const pick = () => {
    setPast(false);
    if (Platform.OS === "ios") return setPicking(true);
    pickOnAndroid(choices.pickStart, (at) => (at === null ? setPast(true) : later(at)));
  };
  const tomorrow = tomorrowWords(choices.tomorrow, now);
  return (
    <View style={[StyleSheet.absoluteFill, styles.over]}>
      <Pressable accessibilityRole="button" accessibilityLabel={t("common.close")} onPress={onClose} style={[StyleSheet.absoluteFill, { backgroundColor: p.scrim }]} />
      <Animated.View entering={reduced ? undefined : FadeIn.duration(100)} accessibilityViewIsModal style={[styles.sheet, { backgroundColor: p.cell, paddingBottom: bottom + 8 }]}>
        <View style={styles.head}>
          <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={t("common.close")} hitSlop={6} onPress={onClose} style={[styles.round, { backgroundColor: p.fill }]}>
            <Icon name="close" size={17} color={p.ink} />
          </Pressable>
          <Text accessibilityRole="header" numberOfLines={1} style={[type.headline, styles.title, { color: p.ink }]}>
            {t(picking ? "dated.pickDate" : "sendLater.title")}
          </Text>
          <View style={styles.round} />
        </View>
        <ScrollView style={styles.scroll} bounces={false}>
          {picking ? (
            <PickWhen start={choices.pickStart} onPick={later} onBack={() => setPicking(false)} />
          ) : (
            <>
              {reply ? <UnlessReplyRow on={remembered} onChange={sendLaterRecord.setUnlessReply} /> : null}
              {choices.asked !== null ? <ChoiceRow icon="later" label={t("sendLater.asked", { when: reminderWhen(choices.asked, now) })} onPress={() => later(choices.asked!)} /> : null}
              {choices.nowToo ? <ChoiceRow icon="send" label={t("sendLater.now")} onPress={onNow} /> : null}
              <ChoiceRow icon="tomorrow" label={tomorrow.label} subtitle={tomorrow.subtitle} onPress={() => later(choices.tomorrow)} />
              <ChoiceRow icon="calendar" label={t("dated.pickDate")} onPress={pick} />
              {past ? (
                <Text accessibilityRole="alert" style={[type.footnote, styles.foot, { color: p.danger }]}>
                  {t("remind.past")}
                </Text>
              ) : null}
            </>
          )}
          <Foot />
        </ScrollView>
      </Animated.View>
    </View>
  );
}

/** where a scheduled send goes from, as far as the phone can promise it (Codex 12) */
export function Foot({ children }: { children?: ReactNode }) {
  const p = usePalette();
  return (
    <Text style={[type.footnote, styles.foot, { color: p.ink2 }]}>
      {children ?? t("mobile.sendLater.foot")}
    </Text>
  );
}

const styles = StyleSheet.create({
  over: { justifyContent: "flex-end", paddingTop: 24 },
  sheet: { flexShrink: 1, borderTopLeftRadius: 22, borderTopRightRadius: 22 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingTop: 10, paddingBottom: 6 },
  round: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  // the composer's round buttons (composer.tsx)
  send: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  title: { flex: 1, textAlign: "center" },
  foot: { paddingHorizontal: metrics.gutter, paddingTop: 10, paddingBottom: 8 },
  dim: { opacity: 0.4 },
});
