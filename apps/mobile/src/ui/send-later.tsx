import DateTimePicker, { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { sendLaterChoices, type AskedAt, type Later } from "@terno/client/send-later";
import { reminderWhen } from "@terno/client/when";
import { t } from "@terno/i18n";
import { useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from "react";
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View, type HostInstance } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { sendLaterRecord } from "../host/send-later-record";
import { dayAtTime, followupLaterAt } from "../lib/followups";
import { tomorrowWords } from "../lib/scheduled";
import { metrics, usePalette } from "../theme";
import { Icon, type IconName } from "./icon";
import { Pill, ripple, showsPressed } from "./kit";
import { useReduceMotion } from "./reduce-motion";
import { type } from "./type";

/**
 * Plan 449: Send later's parts on the phone, the composer's sheet and a scheduled send's menu alike: "Don't send if they
 * reply" as a real switch with what it does under it (first, since picking a time schedules at once: plan 435's rating
 * round 2), the times as the menu sheet's rows, and Pick a date… (iOS: the inline picker with Schedule send; Android:
 * the system's day, then its time). A time already past is said and nothing is scheduled.
 */

/**
 * The composer's Send (§3): a press sends; held, Send later (iOS Mail's gesture), and VoiceOver's and TalkBack's action of
 * the same name. A press that became a hold never sends: Pressable gives a hold its long press and no press.
 */
export function SendButton({ ref, sending, held, onSend, onLater }: { ref?: Ref<HostInstance>; sending: boolean; held: boolean; onSend: () => void; onLater: () => void }) {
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
      accessibilityLabel={t("common.send")}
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

/** The switch row: the whole row turns it; VoiceOver hears one switch, its state and what it does */
export function UnlessReplyRow({ on, onChange, disabled = false }: { on: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  const p = usePalette();
  return (
    <View style={styles.switchBox}>
      <Pressable
        {...ripple(p)}
        accessibilityRole="switch"
        accessibilityLabel={t("sendLater.unlessReply")}
        accessibilityHint={t("sendLater.unlessReplyHint")}
        accessibilityState={{ checked: on, disabled }}
        disabled={disabled}
        onPress={() => onChange(!on)}
        style={styles.entry}
      >
        <Icon name="reply" size={22} color={p.ink2} />
        <View style={styles.words}>
          <Text style={[type.body, { color: p.ink }]}>{t("sendLater.unlessReply")}</Text>
          <Text style={[type.subhead, { color: p.ink2 }]}>{t("sendLater.unlessReplyHint")}</Text>
        </View>
        <Switch value={on} disabled={disabled} onValueChange={onChange} trackColor={{ true: p.tab }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
      </Pressable>
      <View style={[styles.hair, { backgroundColor: p.hair }]} />
    </View>
  );
}

/** One of the sheet's choices, drawn as the menu sheet's entries are */
export function ChoiceRow({ icon, label, subtitle, onPress, disabled = false }: { icon: IconName; label: string; subtitle?: string; onPress: () => void; disabled?: boolean }) {
  const p = usePalette();
  return (
    <Pressable
      {...ripple(p)}
      accessibilityRole="button"
      accessibilityLabel={subtitle ? `${label}, ${subtitle}` : label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.entry, showsPressed(pressed) && { backgroundColor: p.fill }, disabled && styles.dim]}
    >
      <Icon name={icon} size={22} color={p.ink2} />
      <View style={styles.words}>
        <Text style={[type.body, { color: p.ink }]}>{label}</Text>
        {subtitle ? <Text style={[type.subhead, { color: p.ink2 }]}>{subtitle}</Text> : null}
      </View>
    </Pressable>
  );
}

/** Android's Pick a date…: the system's day, then its time; `onPicked` gets the moment ahead, or null for one gone by */
export function pickOnAndroid(start: number, onPicked: (at: number | null) => void): void {
  DateTimePickerAndroid.open({
    value: new Date(start),
    mode: "date",
    minimumDate: new Date(),
    onValueChange: (_, day) =>
      DateTimePickerAndroid.open({
        value: day,
        mode: "time",
        onValueChange: (__, time) => onPicked(followupLaterAt(dayAtTime(day, time))),
      }),
  });
}

/**
 * iOS's Pick a date…: the inline calendar and time, then Schedule send (Back, in the composer's sheet, returns to the
 * times). The clock is looked at again on Schedule send: a moment that went by while it was open is said, never sent.
 */
export function PickWhen({ start, onPick, onBack }: { start: number; onPick: (at: number) => void; onBack?: () => void }) {
  const p = usePalette();
  const [at, setAt] = useState(start);
  const [past, setPast] = useState(false);
  const go = () => {
    const ahead = followupLaterAt(at);
    if (ahead === null) return setPast(true);
    onPick(ahead);
  };
  return (
    <View style={styles.pick}>
      <DateTimePicker
        accessibilityLabel={t("dated.pickDate")}
        value={new Date(at)}
        mode="datetime"
        display="inline"
        minimumDate={new Date()}
        accentColor={p.accent}
        onValueChange={(_, date) => {
          setPast(false);
          setAt(date.getTime());
        }}
      />
      {past ? (
        <Text accessibilityRole="alert" style={[type.footnote, styles.past, { color: p.danger }]}>
          {t("remind.past")}
        </Text>
      ) : null}
      <View style={styles.pickActs}>
        <Pill filled label={t("sendLater.schedule")} onPress={go} />
        {onBack ? <Pill label={t("menu.back")} onPress={onBack} /> : null}
      </View>
    </View>
  );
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
  // the menu sheet's entries (action-sheet.tsx): a glyph, then the words
  entry: { flexDirection: "row", alignItems: "center", gap: 16, minHeight: 56, paddingHorizontal: metrics.gutter },
  words: { flex: 1, paddingVertical: 8 },
  switchBox: { paddingBottom: 4 },
  // set off from the times, on the words' line (the glyph and its gap)
  hair: { height: StyleSheet.hairlineWidth, marginLeft: metrics.gutter + 22 + 16, marginTop: 4 },
  foot: { paddingHorizontal: metrics.gutter, paddingTop: 10, paddingBottom: 8 },
  pick: { paddingHorizontal: metrics.gutter - 4, gap: 8 },
  past: { paddingHorizontal: 4 },
  pickActs: { flexDirection: "row", gap: 8, paddingHorizontal: 4, paddingTop: 4 },
  dim: { opacity: 0.4 },
});
