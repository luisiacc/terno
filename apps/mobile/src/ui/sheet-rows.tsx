import DateTimePicker, { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { t } from "@terno/i18n";
import { useState } from "react";
import { Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { dayAtTime, followupLaterAt } from "../lib/followups";
import { metrics, usePalette } from "../theme";
import { Icon, type IconName } from "./icon";
import { Pill, ripple, showsPressed } from "./kit";
import { type } from "./type";

/**
 * A time sheet's parts, drawn as the menu sheet's entries are (plan 449's Send later, plan 448's reminder sheet): a switch
 * row with what it does under it, a choice row, and Pick a date… (iOS: the inline picker and its button; Android: the
 * system's day, then its time). Without a glyph, a row's words start at the gutter, as the menu sheet's own do.
 */

/** A switch's row: the whole row turns it; VoiceOver hears one switch, its state and what it does */
export function SwitchRow({ icon, label, hint, on, onChange, disabled = false }: { icon?: IconName; label: string; hint: string; on: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  const p = usePalette();
  return (
    <View style={styles.switchBox}>
      <Pressable {...ripple(p)} accessibilityRole="switch" accessibilityLabel={label} accessibilityHint={hint} accessibilityState={{ checked: on, disabled }} disabled={disabled} onPress={() => onChange(!on)} style={styles.entry}>
        {icon ? <Icon name={icon} size={22} color={p.ink2} /> : null}
        <View style={styles.words}>
          <Text style={[type.body, { color: p.ink }]}>{label}</Text>
          <Text style={[type.subhead, { color: p.ink2 }]}>{hint}</Text>
        </View>
        <Switch value={on} disabled={disabled} onValueChange={onChange} trackColor={{ true: p.tab }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
      </Pressable>
      {/* set off from the times, on the words' line (past the glyph and its gap, where there is one) */}
      <View style={[styles.hair, { backgroundColor: p.hair, marginLeft: metrics.gutter + (icon ? GLYPH : 0) }]} />
    </View>
  );
}

/** One of the sheet's choices */
export function ChoiceRow({ icon, label, subtitle, onPress, disabled = false }: { icon?: IconName; label: string; subtitle?: string; onPress: () => void; disabled?: boolean }) {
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
      {icon ? <Icon name={icon} size={22} color={p.ink2} /> : null}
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
 * iOS's Pick a date…: the inline calendar and time, then its button (`label`: Schedule send by default), and Back where
 * there's somewhere to go back to. The clock is looked at again on the button: a moment that went by while it was open
 * is said, never used.
 */
export function PickWhen({ start, label = t("sendLater.schedule"), onPick, onBack }: { start: number; label?: string; onPick: (at: number) => void; onBack?: () => void }) {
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
        <Pill filled label={label} onPress={go} />
        {onBack ? <Pill label={t("menu.back")} onPress={onBack} /> : null}
      </View>
    </View>
  );
}

/** a row's glyph and the gap after it */
const GLYPH = 22 + 16;

const styles = StyleSheet.create({
  // the menu sheet's entries (action-sheet.tsx): a glyph, then the words
  entry: { flexDirection: "row", alignItems: "center", gap: 16, minHeight: 56, paddingHorizontal: metrics.gutter },
  words: { flex: 1, paddingVertical: 8 },
  switchBox: { paddingBottom: 4 },
  hair: { height: StyleSheet.hairlineWidth, marginTop: 4 },
  pick: { paddingHorizontal: metrics.gutter - 4, gap: 8 },
  past: { paddingHorizontal: 4 },
  pickActs: { flexDirection: "row", gap: 8, paddingHorizontal: 4, paddingTop: 4 },
  dim: { opacity: 0.4 },
});
