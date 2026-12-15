import { emailsIn, tokenAt } from "@terno/client/recipients";
import { chipLabel, chipName, chipNoReply, derive, remove, serialize, summaryNames, type Chip, type FieldState } from "@terno/client/recipient-field";
import { formatList, t } from "@terno/i18n";
import { memo, useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, Text, TextInput, View, type AccessibilityActionEvent, type TextInputInstance } from "react-native";
import { useClient } from "../client-context";
import { backspace, commitText, pickPerson, tapChip, typed, type Selection, type Typed } from "../lib/recipient-entry";
import { metrics, usePalette } from "../theme";
import { Icon } from "./icon";
import { ripple, showsPressed } from "./kit";
import { type } from "./type";

/** more chips than this fold into "Ana, Bob and 3 more" while the field isn't being edited (the desktop's) */
const COLLAPSE_OVER = 3;
/** the contract's cap on what a suggestion leaves out */
const EXCLUDE_MAX = 600;
/** a suggestion asked while the index warms is asked once more after this */
const NOT_READY_MS = 400;

const say = (words: string) => AccessibilityInfo.announceForAccessibility(words);
const nameOf = (a: { name: string; email: string }) => a.name || a.email;

/**
 * Plan 383 §7: a recipient field as chips (the desktop's model, plan 34). What's typed commits on `,` `;` Return, a space
 * after an address, leaving the field, a pasted list or a picked suggestion; nobody goes in twice across the draft. A tap
 * selects a chip, a second tap edits it; Backspace with nothing typed selects the last one, and again removes it. An entry
 * that isn't an address stays, in the danger ink, for Send to name. VoiceOver hears each chip by its name and address,
 * with Remove and Edit as its actions. The field's text (`serialize`) is the draft's, so the session saves it as before.
 * Plan 400 (Astra's review 15): what Send found wrong in it is said under it, where it's fixed (Android's live region
 * reads it; the composer, which moves the caret here, has VoiceOver say it).
 */
export function RecipientField({ ref, label, value, others, accountId, autoFocus, editable, problem, trailing, onChange, onState }: { ref?: Ref<RecipientFieldHandle>; label: string; /** plan 462: drawn at the row's end, on its first line (the composer's account) */ trailing?: ReactNode; value: string; /** the draft's other recipient fields */ others: readonly string[]; accountId: number; autoFocus?: boolean; editable: boolean; /** why Send refused this field, until it's edited */ problem?: string | null; onChange: (text: string) => void; /** its chips and what's typed, as they stand (Send commits what's typed in every field by one rule) */ onState?: (state: FieldState | null) => void }) {
  const p = usePalette();
  const client = useClient();
  const input = useRef<TextInputInstance>(null);
  useImperativeHandle(ref, () => ({ focus: () => input.current?.focus() }), []);
  const [focused, setFocused] = useState(false);
  const [field, setField] = useState<FieldState>(() => derive(value, false));
  const [selected, setSelected] = useState<number | null>(null);
  /** the text this field last wrote: another one (the AI's, an Undo) is read again into chips */
  const [emitted, setEmitted] = useState(value);
  if (value !== emitted) {
    setEmitted(value);
    setField(derive(value, focused));
    setSelected(null);
  }
  /** the input's selection, as the field last told it: what a change replaced, and where a suggestion goes */
  const [sel, setSel] = useState<Selection>({ start: 0, end: 0 });
  useEffect(() => {
    onState?.(field);
  }, [field]);
  useEffect(() => () => onState?.(null), []);
  // the people found, with the question they answer: shown and taken only while it's still the one typed (review, 14)
  const [found, setFound] = useState<{ ask: string; items: { name: string; email: string }[] } | null>(null);

  const apply = (next: FieldState) => {
    setField(next);
    const text = serialize(next);
    setEmitted(text);
    if (text !== value) onChange(text);
  };
  const told = (r: Typed) => {
    if (r.added.length) say(t("compose.recipients.added", { count: r.added.length, name: nameOf(r.added[0]!) }));
    else if (r.already) say(t("compose.recipients.already", { name: nameOf(r.already) }));
  };
  const commitTyped = () => {
    if (!field.text.trim()) return;
    const r = commitText(field, field.text, others);
    apply(r.state);
    told(r);
  };
  const removeChip = (chip: Chip) => {
    apply(remove(field, new Set([chip.key])));
    setSelected(null);
    say(t("compose.recipients.removed", { count: 1, name: chipLabel(chip) }));
  };
  const onTap = (key: number) => {
    const r = tapChip(field, selected, key, others);
    if (r.editing) {
      apply(r.state);
      told(r);
    }
    setSelected(r.selected);
    input.current?.focus();
  };
  const editChip = (key: number) => {
    const r = tapChip(field, key, key, others);
    apply(r.state);
    told(r);
    setSelected(null);
    input.current?.focus();
  };

  // what's being completed is the entry at the caret (the selection's end; a stale one past the text, its end)
  const caret = Math.min(sel.end, field.text.length);
  const token = tokenAt(field.text, caret);
  const query = focused ? token.query : "";
  const ask = `${accountId} ${query}`;
  const taken = new Set([...field.chips.map((c) => c.address.email.toLowerCase()), ...others.flatMap(emailsIn)]);
  useEffect(() => {
    if (!query) return setFound(null);
    let live = true;
    let again: ReturnType<typeof setTimeout> | null = null;
    const exclude = [...taken].slice(0, EXCLUDE_MAX);
    const lookup = (retry: boolean) =>
      client
        .call("compose.suggestRecipients", { query, exclude, accountId, limit: 6 })
        .then((r) => {
          if (!live) return;
          setFound({ ask, items: r.items });
          // the index still warming: once more, a moment later (the desktop's autocomplete)
          if (!r.ready && retry) again = setTimeout(() => void lookup(false), NOT_READY_MS);
        })
        .catch(() => live && setFound(null));
    void lookup(true);
    return () => {
      live = false;
      if (again) clearTimeout(again);
    };
  }, [ask]);
  // none while it can't be changed (sent, or the AI writing for these people: plan 380, Astra's review 3); past the cap,
  // or put in since it was asked: never offered twice
  const items = editable && found?.ask === ask ? found.items.filter((a) => !taken.has(a.email.toLowerCase())) : [];
  const pick = (person: { name: string; email: string }) => {
    if (!editable || found?.ask !== ask) return;
    const r = pickPerson(field, caret, person, others);
    apply(r.state);
    setFound(null);
    told(r);
  };

  // the chips' handlers stay the same functions, so typing renders no chip (they read this render's state when called)
  const latest = useRef({ onTap, removeChip, editChip });
  latest.current = { onTap, removeChip, editChip };
  const [handlers] = useState(() => ({ tap: (key: number) => latest.current.onTap(key), remove: (chip: Chip) => latest.current.removeChip(chip), edit: (key: number) => latest.current.editChip(key) }));
  const chipView = (c: Chip) => <ChipView key={c.key} chip={c} selected={selected === c.key} editable={editable} onTap={handlers.tap} onRemove={handlers.remove} onEdit={handlers.edit} />;

  // an entry that isn't an address is never folded away: Send names it, and it has to be seen to be fixed
  // plan 462: at rest, with chips and nothing typed, the input takes no room of its own: the chips and the row's end
  // (the account) stay on one line; focused, it has its width to type in again
  const resting = !focused && field.chips.length > 0 && !field.text;
  const collapsed = !focused && field.chips.length > COLLAPSE_OVER && !field.text && field.chips.every((c) => c.valid);
  return (
    <>
      <View style={[styles.field, { borderBottomColor: p.hair }]}>
        {/* a tap beside the chips types there (at rest the input has no room of its own) */}
        <Pressable accessible={false} disabled={!editable} onPress={() => input.current?.focus()} style={styles.flow}>
        <Text style={[type.body, styles.label, { color: p.ink2 }]}>{label}:</Text>
        {collapsed ? (
          <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={`${label}: ${formatList(field.chips.map(chipName))}`} disabled={!editable} onPress={() => input.current?.focus()} style={styles.summary}>
            <Text numberOfLines={1} style={[type.body, { color: p.ink }]}>
              {t("compose.recipients.summary", { count: field.chips.length - 2, names: formatList(summaryNames(field.chips, 2)) })}
            </Text>
          </Pressable>
        ) : (
          field.chips.slice(0, field.at).map(chipView)
        )}
        {/* where a commit goes: an edited chip's place, else the end (keyed, so moving it keeps its focus) */}
        <TextInput
          key="input"
          ref={input}
          accessibilityLabel={label}
          value={field.text}
          onChangeText={(text) => {
            setSelected(null);
            const r = typed(field, field.text, text, others, sel);
            apply(r.state);
            told(r);
          }}
          onKeyPress={(e) => {
            if (e.nativeEvent.key !== "Backspace" || field.text !== "") return;
            const r = backspace(field, selected);
            if (r.removed) removeChip(r.removed);
            else if (r.selected !== null) {
              setSelected(r.selected);
              const chip = field.chips.find((c) => c.key === r.selected);
              if (chip) say(chipName(chip));
            }
          }}
          onSelectionChange={(e) => setSel(e.nativeEvent.selection)}
          onSubmitEditing={commitTyped}
          submitBehavior={field.text.trim() ? "submit" : "blurAndSubmit"}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            setSelected(null);
            commitTyped();
          }}
          editable={editable}
          autoFocus={autoFocus}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          textContentType="emailAddress"
          returnKeyType="next"
          // shown collapsed, the summary is the field: the input stays (it holds the keyboard's focus) with no width
          style={[type.body, styles.input, collapsed ? styles.hidden : null, resting ? styles.resting : null, { color: p.ink }]}
        />
        {collapsed ? null : field.chips.slice(field.at).map(chipView)}
        </Pressable>
        {trailing}
      </View>
      {problem ? (
        <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={[type.subhead, styles.problem, { color: p.danger }]}>
          {problem}
        </Text>
      ) : null}
      {items.length > 0 ? (
        <View accessibilityLabel={t("compose.suggest.list")} style={{ borderBottomColor: p.hair, borderBottomWidth: StyleSheet.hairlineWidth }}>
          {items.map((person) => (
            <Pressable {...ripple(p)} key={person.email} accessibilityRole="button" accessibilityLabel={person.name ? `${person.name}, ${person.email}` : person.email} onPress={() => pick(person)} style={({ pressed }) => [styles.suggestion, showsPressed(pressed) && { backgroundColor: p.fill }]}>
              {person.name ? <Text numberOfLines={1} style={[type.body, { color: p.ink }]}>{person.name}</Text> : null}
              <Text numberOfLines={1} style={[type.subhead, { color: p.ink2 }]}>
                {person.email}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </>
  );
}

/** what the composer holds of a field: the caret, put where Send found something wrong */
export interface RecipientFieldHandle {
  focus(): void;
}

/**
 * One recipient: its name (or address) on the quiet fill; selected, on the accent; an entry that isn't an address in the
 * danger ink with its mark. Memoized: typing renders none of them.
 */
const ChipView = memo(function ChipView({ chip, selected, editable, onTap, onRemove, onEdit }: { chip: Chip; selected: boolean; editable: boolean; onTap: (key: number) => void; onRemove: (chip: Chip) => void; onEdit: (key: number) => void }) {
  const p = usePalette();
  const noReply = chipNoReply(chip);
  const name = [chipName(chip), !chip.valid && t("compose.recipients.invalid"), noReply && t("compose.recipients.noReply")].filter(Boolean).join(", ");
  const ink = selected ? p.onAccent : chip.valid ? p.ink : p.danger;
  const ground = selected ? (chip.valid ? p.accent : p.danger) : chip.valid ? p.fill : `${p.danger}1f`;
  const act = (e: AccessibilityActionEvent) => {
    if (e.nativeEvent.actionName === "remove") onRemove(chip);
    else if (e.nativeEvent.actionName === "edit") onEdit(chip.key);
  };
  return (
    <Pressable
      {...ripple(p)}
      accessibilityRole="button"
      accessibilityLabel={name}
      hitSlop={{ top: 8, bottom: 8 }}
      accessibilityState={{ selected, disabled: !editable }}
      accessibilityActions={editable ? [{ name: "remove", label: t("compose.recipients.remove", { name: chipLabel(chip) }) }, { name: "edit", label: t("common.edit") }] : []}
      onAccessibilityAction={act}
      disabled={!editable}
      onPress={() => onTap(chip.key)}
      style={[styles.chip, { backgroundColor: ground }]}
    >
      {!chip.valid && <Icon name="warning" size={13} color={ink} />}
      <Text numberOfLines={1} style={[type.subhead, styles.chipText, { color: ink }]}>
        {chipLabel(chip)}
      </Text>
      {/* selected, its own way out: no keyboard's Backspace needed (Neon's review, 10); VoiceOver has the Remove action */}
      {selected && editable ? (
        <Pressable {...ripple(p)} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" hitSlop={10} onPress={() => onRemove(chip)}>
          <Icon name="close" size={11} color={ink} />
        </Pressable>
      ) : null}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  // the composer's field rows: on the gutter, a hairline under; chips wrap within it
  field: { flexDirection: "row", alignItems: "flex-start", gap: 8, minHeight: 44, marginLeft: metrics.gutter, paddingRight: metrics.gutter, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  flow: { flex: 1, flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 6, rowGap: 6, minHeight: 32 },
  label: { marginRight: 2 },
  summary: { flex: 1, minHeight: 32, justifyContent: "center" },
  // room to type on the chips' line; a new line only once what's typed needs one
  input: { flexGrow: 1, minWidth: 80, paddingVertical: 4 },
  resting: { minWidth: 1, flexGrow: 0 },
  hidden: { position: "absolute", width: 1, height: 1, opacity: 0 },
  chip: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 28, maxWidth: "100%", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  chipText: { flexShrink: 1 },
  suggestion: { paddingHorizontal: metrics.gutter, paddingVertical: 8 },
  // as the composer's own problem line
  problem: { marginHorizontal: metrics.gutter, marginVertical: 8 },
});
