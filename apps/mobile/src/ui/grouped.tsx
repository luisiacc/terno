import { useState, type ReactNode, type Ref } from "react";
import { Pressable, StyleSheet, Switch, Text, View, type HostInstance } from "react-native";
import { haptic } from "../lib/haptics";
import { usePalette } from "../theme";
import { Icon, type IconName } from "./icon";
import { type } from "./type";
import { ripple, showsPressed } from "./kit";

/**
 * Plan 397 §6 (design 09): iOS's inset grouped list, drawn once for Settings: a section is a rounded card on the grouped
 * ground with its title above and a note below; a row is 52 pt, its hairline starting under its text. `titleRef`: the
 * title's native view, for a screen reader's focus moved to it.
 */
export function Section({ title, note, children, titleRef }: { title?: string; note?: string; children?: ReactNode; titleRef?: Ref<HostInstance> }) {
  const p = usePalette();
  return (
    <View style={styles.section}>
      {title ? (
        <Text ref={titleRef} accessibilityRole="header" style={[type.footnote, styles.title, { color: p.ink2 }]}>
          {title}
        </Text>
      ) : null}
      {children ? <View style={[styles.card, { backgroundColor: p.cell }]}>{children}</View> : null}
      {note ? <Text style={[type.footnote, styles.note, { color: p.ink2 }]}>{note}</Text> : null}
    </View>
  );
}

/** a line under a row's label; `danger`: a problem, in the danger ink */
export interface Line {
  text: string;
  danger?: boolean;
}

/**
 * Plan 382 (Neon's review, 11): a switch at a row's end that isn't the row: the row opens its page, the switch is its own
 * control, named for the screen reader (a rule's or a category's on and off beside the way into it).
 */
export interface TrailingSwitch {
  on: boolean;
  onChange: (on: boolean) => void;
  label: string;
  disabled?: boolean;
}

/** `check`: one of a choice (a press on the checked one changes nothing), or with `many`, one of a set, each its own on and off */
type Accessory = { kind: "next" } | { kind: "open" } | { kind: "check"; on: boolean; many?: boolean } | { kind: "switch"; on: boolean; onChange: (on: boolean) => void; disabled?: boolean } | { kind: "none" };

/**
 * One row: an icon (optional), its label and a line under it, a value at the end, then what it does: opens a page
 * (`next`), a web page (`open`), is chosen (`check`) or a switch. A switch row is the switch for the screen reader.
 * `tone`: an act rather than a setting, its label in the accent (Add Account) or the danger ink (Remove Account).
 * `disabled`: an act that can't be done now (Remove… with nothing chosen): a disabled button to a screen reader, its
 * label dimmed (plan 383, Neon's review 8). `name`: what a screen reader calls it when the label alone needs its group's
 * words (plan 455: two groups of the same choices).
 */
export function Row({ icon, lead, label, name, lines = [], value, accessory = { kind: "none" }, first, onPress, hint, tone, disabled = false, trailing }: { icon?: IconName; lead?: ReactNode; label: string; name?: string; lines?: readonly Line[]; value?: string; accessory?: Accessory; first: boolean; onPress?: () => void; hint?: string; tone?: "accent" | "danger"; disabled?: boolean; trailing?: TrailingSwitch }) {
  const p = usePalette();
  const [pressed, setPressed] = useState(false);
  const toggle = accessory.kind === "switch";
  const inset = icon || lead ? 56 : 16;
  // a choice that really changes is felt (plan 400, Astra's review, 20); a switch is the system's, felt as it feels it
  const changes = accessory.kind === "check" && (accessory.many || !accessory.on);
  const choose = onPress && changes
    ? () => {
        haptic.selection();
        onPress();
      }
    : onPress;
  const press = disabled ? undefined : toggle ? (accessory.disabled ? undefined : () => accessory.onChange(!accessory.on)) : choose;
  const label_ = [name ?? label, ...lines.map((l) => l.text)].join(", ");
  const body = (
    <>
      {!first && !trailing && <View style={[styles.hair, { left: inset, backgroundColor: p.hair }]} />}
      {(icon || lead) && <View style={styles.icon}>{lead ?? (icon && <Icon name={icon} size={20} color={p.ink2} />)}</View>}
      <View style={styles.words}>
        <Text style={[type.body, { color: disabled ? p.ink3 : tone === "accent" ? p.accent : tone === "danger" ? p.danger : p.ink }]}>{label}</Text>
        {lines.map((l, i) => (
          <Text key={i} style={[type.footnote, { color: l.danger ? p.danger : p.ink2 }]}>
            {l.text}
          </Text>
        ))}
      </View>
      {value ? <Text style={[type.body, { color: p.ink2 }]}>{value}</Text> : null}
    </>
  );
  // a row that only tells (an account's line) is text to a screen reader, never a disabled button (Astra's step 6 review, 6)
  if (!toggle && !onPress && !disabled) {
    return (
      <View accessible accessibilityLabel={value ? `${label_}, ${value}` : label_} style={styles.row}>
        {body}
      </View>
    );
  }
  const row = (
    <Pressable
      {...ripple(p)}
      accessibilityRole={toggle ? "switch" : accessory.kind === "open" ? "link" : "button"}
      accessibilityLabel={label_}
      accessibilityValue={value ? { text: value } : undefined}
      accessibilityHint={hint}
      accessibilityState={toggle ? { checked: accessory.on, disabled: disabled || Boolean(accessory.disabled) } : accessory.kind === "check" ? { selected: accessory.on, disabled } : disabled ? { disabled } : undefined}
      disabled={!press}
      onPress={press}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={[styles.row, { backgroundColor: showsPressed(pressed) && !toggle ? p.fill : "transparent" }]}
    >
      {body}
      {accessory.kind === "next" && <Icon name="next" size={14} color={p.ink3} />}
      {accessory.kind === "open" && <Icon name="open" size={16} color={p.ink3} />}
      {accessory.kind === "check" && accessory.on && <Icon name="check" size={16} color={p.accent} />}
      {toggle && (
        <Switch
          value={accessory.on}
          disabled={disabled || accessory.disabled}
          onValueChange={accessory.onChange}
          trackColor={{ true: p.tab }}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
      )}
    </Pressable>
  );
  if (!trailing) return row;
  return (
    <View style={styles.split}>
      {!first && <View style={[styles.hair, { left: inset, backgroundColor: p.hair }]} />}
      <View style={styles.splitRow}>{row}</View>
      <Switch
        value={trailing.on}
        disabled={trailing.disabled}
        onValueChange={trailing.onChange}
        trackColor={{ true: p.tab }}
        accessibilityLabel={trailing.label}
        style={styles.trailing}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginHorizontal: 16, marginTop: 24 },
  title: { marginHorizontal: 16, marginBottom: 6 },
  note: { marginHorizontal: 16, marginTop: 6 },
  card: { borderRadius: 26, overflow: "hidden" },
  row: { minHeight: 52, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  hair: { position: "absolute", top: 0, right: 0, height: StyleSheet.hairlineWidth },
  icon: { width: 28, alignItems: "center" },
  words: { flex: 1, gap: 2 },
  split: { flexDirection: "row", alignItems: "center" },
  splitRow: { flex: 1 },
  trailing: { marginRight: 16 },
});
