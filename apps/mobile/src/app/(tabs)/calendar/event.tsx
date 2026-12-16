import { strandedIn, unsavedIn, type EditingState } from "@terno/client/calendar/editing";
import { alertChoices, alertsOfChoice, allDayToggled, endAfterDay, endBeforeStart, lastDayOf, movedStart, otherZone, repeatChoiceOf, repeatChoices, repeatOfChoice, timeAtWall, wallMs } from "@terno/client/calendar/draft";
import { timeText } from "@terno/client/calendar/format";
import type { CalendarEventDraft, CalendarTime } from "@terno/core";
import { t } from "@terno/i18n";
import DateTimePicker, { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { Stack, usePreventRemove, useRouter } from "expo-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance } from "react-native";
import { choosableCalendars, providerName, readonlyReason, type PhoneCalendar } from "../../../lib/calendar";
import { haptic } from "../../../lib/haptics";
import { useCalendar, useCell } from "../../../lib/use-calendar";
import { usePalette } from "../../../theme";
import { Row, Section } from "../../../ui/grouped";
import { HeaderClose } from "../../../ui/header-actions";
import { Pill, ripple, showsPressed } from "../../../ui/kit";
import { type } from "../../../ui/type";

/** a time wheel turned saves once it rests, not at every step of it */
const SETTLE_MS = 700;
const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * Plan 475 stage 5: the event sheet, over the Calendar tab (the desktop's inspector, on the same logic: `calendarEditing`).
 * One form, saved as it's changed: a field when it's left, a switch or a choice at once, a time once its wheel rests.
 * Each save says so with an exact Undo. Repeat, Calendar and Alert open their choices in place. A repeating event asks which occurrences a change reaches, and the whole of one
 * whose guests were told asks whether to tell them it's cancelled, in the sheet. An event Terno can't change here says
 * why, and its fields are read only; one changed in its provider after an edit here offers Keep mine or Use theirs.
 * Closing saves what's typed; while a question waits the sheet stays (it can't be pulled away).
 */
export default function EventSheet() {
  const calendar = useCalendar();
  const state = useCell(calendar.editing);
  const router = useRouter();
  const editing = state.editing;
  const gone = editing === null;
  // pulled away with something typed or a question waiting: saved first, as the X does
  usePreventRemove(!gone && (unsavedIn(editing) || state.scopeAsk !== null), () => void calendar.edit.leaveEditing());
  // what's open went (saved and closed, deleted, or never opened): the sheet goes with it (after the hold above lets go)
  useEffect(() => {
    if (gone && router.canGoBack()) router.back();
  }, [gone, router]);
  // the tab went away under it (Calendar turned off): nothing is left open
  useEffect(() => () => void calendar.edit.leaveEditing(), [calendar]);
  if (!editing) return null;
  return <EventForm calendar={calendar} state={state} />;
}

function EventForm({ calendar, state }: { calendar: PhoneCalendar; state: EditingState }) {
  const p = usePalette();
  const editing = state.editing!;
  const { draft, event } = editing;
  const { edit } = calendar;
  const shown = useCell(calendar.shown);
  const calendars = shown.state.calendars;
  const writable = event ? event.writable : true;
  const home = calendars.find((c) => c.id === (event?.calendarId ?? draft.calendarId));
  const provider = providerName(home);
  const reason = event ? readonlyReason(event, calendars) : null;

  // a time's save waits for its wheel to rest; anything else saved meanwhile takes it along
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => settle.current !== null ? clearTimeout(settle.current) : undefined, []);
  const save = () => {
    if (settle.current !== null) clearTimeout(settle.current);
    settle.current = null;
    void edit.saveEditing();
  };
  const set = (patch: Partial<CalendarEventDraft>, commit = true) => {
    edit.edit(patch);
    if (commit) save();
  };
  const setLater = (patch: Partial<CalendarEventDraft>) => {
    edit.edit(patch);
    if (settle.current !== null) clearTimeout(settle.current);
    settle.current = setTimeout(save, SETTLE_MS);
  };
  const setStart = (next: CalendarTime) => setLater(movedStart(draft, next));
  const setEnd = (next: CalendarTime) => {
    // an end before the start isn't saved (it says so)
    if (wallMs(next) < wallMs(draft.start)) return edit.edit({ end: next });
    setLater({ end: next });
  };
  const invalid = endBeforeStart(draft);
  const zone = otherZone(draft, deviceZone());
  const repeat = repeatChoiceOf(draft, event?.rrule ?? null);
  const alert = draft.alerts?.[0] ?? -1;
  const writableCalendars = choosableCalendars(calendars, calendar.scope());
  // a custom repeat of one occurrence can't be shown, so it isn't offered to change here (the desktop's rule)
  const repeatLocked = editing.recurring && editing.occurrenceKey !== null && draft.repeat === undefined && repeat === "custom";
  // Repeat, Calendar and Alert open their choices in place, one at a time (iOS won't show the menu sheet over this one)
  const [choosing, setChoosing] = useState<"repeat" | "calendar" | "alert" | null>(null);
  // a question comes at the top: brought into sight (Delete, at the foot, asks one)
  const page = useRef<ScrollViewInstance>(null);
  const asking = state.scopeAsk?.action ?? (strandedIn(editing) ? "stranded" : null);
  useEffect(() => {
    if (asking) page.current?.scrollTo({ y: 0, animated: false });
  }, [asking]);
  const remove = () => {
    haptic.destructive();
    void edit.deleteEditing();
  };
  return (
    <>
      <Stack.Screen options={{ title: event ? t("calendar.inspector.title") : t("calendar.inspector.new"), headerLargeTitleEnabled: false }} />
      <HeaderClose onPress={() => void edit.leaveEditing()} />
      <ScrollView ref={page} contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" style={{ backgroundColor: p.grouped }} contentContainerStyle={styles.page}>
        {state.scopeAsk?.action === "tell" && (
          <Question text={t("calendar.invites.tellQuestion")}>
            <Pill label={t("calendar.invites.tellYes")} onPress={() => void edit.answerTell(true)} />
            <Pill label={t("calendar.invites.tellNo")} onPress={() => void edit.answerTell(false)} />
            <Pill label={t("common.cancel")} onPress={edit.cancelScope} />
          </Question>
        )}
        {state.scopeAsk && state.scopeAsk.action !== "tell" && (
          <Question text={t("calendar.scope.question")}>
            <Pill label={t(state.scopeAsk.action === "delete" ? "calendar.scope.deleteThis" : "calendar.scope.this")} onPress={() => void edit.answerScope("this")} />
            <Pill label={t(state.scopeAsk.action === "delete" ? "calendar.scope.deleteAll" : "calendar.scope.all")} onPress={() => void edit.answerScope("all")} />
            <Pill label={t("common.cancel")} onPress={edit.cancelScope} />
          </Question>
        )}
        {event?.conflict && provider && (
          <Question text={t("calendar.conflict.text", { provider })}>
            <Pill label={t("calendar.conflict.mine")} onPress={() => void edit.resolveConflict(event.id, "mine")} />
            <Pill label={t("calendar.conflict.theirs", { provider })} onPress={() => void edit.resolveConflict(event.id, "theirs")} />
          </Question>
        )}
        {event?.deviceConflict && (
          <Question text={t(`calendar.deviceConflict.${event.deviceConflict}`)}>
            <Pill label={t("calendar.deviceConflict.mine")} onPress={() => void edit.resolveConflict(event.id, "mine")} />
            <Pill label={t("calendar.deviceConflict.theirs")} onPress={() => void edit.resolveConflict(event.id, "theirs")} />
          </Question>
        )}
        {strandedIn(editing) && (
          <Question text={t("calendar.stranded.text")}>
            <Pill label={t("calendar.stranded.discard")} onPress={edit.discardTyped} />
          </Question>
        )}
        {reason && <Text style={[type.footnote, styles.reason, { color: p.ink2 }]}>{reason}</Text>}
        <Section>
          <TextInput
            accessibilityLabel={t("calendar.field.title")}
            placeholder={t("calendar.field.titlePlaceholder")}
            placeholderTextColor={p.ink3}
            editable={writable}
            autoFocus={editing.fresh}
            value={draft.title}
            onChangeText={(title) => set({ title }, false)}
            onBlur={save}
            onSubmitEditing={save}
            returnKeyType="done"
            style={[type.title3, styles.title, { color: p.ink }]}
          />
          <Field first={false} label={t("calendar.field.location")}>
            <TextInput
              accessibilityLabel={t("calendar.field.location")}
              placeholder={t("calendar.field.location")}
              placeholderTextColor={p.ink3}
              editable={writable}
              value={draft.location ?? ""}
              onChangeText={(location) => set({ location }, false)}
              onBlur={save}
              returnKeyType="done"
              style={[type.body, styles.input, { color: p.ink }]}
            />
          </Field>
        </Section>
        <Section note={invalid ? undefined : zone ? t("calendar.field.zone", { zone }) : undefined}>
          <Row first label={t("calendar.field.allDay")} disabled={!writable} accessory={{ kind: "switch", on: draft.allDay, disabled: !writable, onChange: (on) => set(allDayToggled(draft, on, deviceZone())) }} />
          <WhenRow label={t("calendar.field.starts")} time={draft.start} disabled={!writable} onChange={setStart} />
          <WhenRow label={t("calendar.field.ends")} time={draft.allDay ? lastDayOf(draft.end) : draft.end} disabled={!writable} invalid={invalid} onChange={(next) => setEnd(endAfterDay(next))} />
        </Section>
        {invalid && <Text accessibilityRole="alert" style={[type.footnote, styles.alert, { color: p.danger }]}>{t("calendar.field.endBeforeStart")}</Text>}
        <Section>
          <Choice
            first
            label={t("calendar.field.repeat")}
            choices={repeatChoices(repeat === "custom")}
            current={repeat}
            disabled={!writable || repeatLocked}
            open={choosing === "repeat"}
            onOpen={(on) => setChoosing(on ? "repeat" : null)}
            onPick={(v) => set({ repeat: repeatOfChoice(v) })}
          />
          <Choice
            first={false}
            label={t("calendar.field.calendar")}
            choices={writableCalendars.map((c) => ({ value: c.id, label: c.name }))}
            current={draft.calendarId}
            shown={home?.name}
            disabled={!writable || writableCalendars.length < 2}
            open={choosing === "calendar"}
            onOpen={(on) => setChoosing(on ? "calendar" : null)}
            onPick={(calendarId) => set({ calendarId })}
          />
          <Choice
            first={false}
            label={t("calendar.field.alert")}
            choices={alertChoices()}
            current={alert}
            disabled={!writable}
            open={choosing === "alert"}
            onOpen={(on) => setChoosing(on ? "alert" : null)}
            onPick={(m) => set({ alerts: alertsOfChoice(m) })}
          />
        </Section>
        {event && event.attendees.length > 0 && (
          <Section title={t("calendar.invites.answers")}>
            {event.attendees.map((a, i) => (
              <Row key={a.email} first={i === 0} label={a.name || a.email} lines={a.name ? [{ text: a.email }] : []} value={a.answer === "unknown" ? undefined : t(`calendar.invites.answer.${a.answer}`)} />
            ))}
          </Section>
        )}
        <Section>
          <TextInput
            accessibilityLabel={t("calendar.field.notes")}
            placeholder={t("calendar.field.notes")}
            placeholderTextColor={p.ink3}
            editable={writable}
            multiline
            value={draft.notes ?? ""}
            onChangeText={(notes) => set({ notes }, false)}
            onBlur={save}
            style={[type.body, styles.notes, { color: p.ink }]}
          />
        </Section>
        {event && writable && (
          <Section>
            <Row first label={t("calendar.delete")} tone="danger" onPress={remove} />
          </Section>
        )}
      </ScrollView>
    </>
  );
}

/**
 * A field chosen from a few (Repeat, Calendar, Alert): its value at the end, and tapped, its choices under it, the one it
 * is checked; one tapped is saved and they close. Opened in place: iOS presents one sheet at a time, so the menu sheet
 * can't come over this one.
 */
function Choice<V>({ first, label, choices, current, shown, disabled, open, onOpen, onPick }: { first: boolean; label: string; choices: readonly { value: V; label: string }[]; current: V; shown?: string; disabled: boolean; open: boolean; onOpen: (on: boolean) => void; onPick: (v: V) => void }) {
  return (
    <>
      <Row first={first} label={label} value={shown ?? choices.find((c) => c.value === current)?.label} disabled={disabled} onPress={() => onOpen(!open)} />
      {open &&
        choices.map((c) => (
          <Row
            key={String(c.value)}
            first={false}
            label={c.label}
            name={`${label}: ${c.label}`}
            accessory={{ kind: "check", on: c.value === current }}
            onPress={() => {
              onOpen(false);
              if (c.value !== current) onPick(c.value);
            }}
          />
        ))}
    </>
  );
}

/** a question the change waits on, its answers under it (the desktop's: on the quiet fill, never a box) */
function Question({ text, children }: { text: string; children: ReactNode }) {
  const p = usePalette();
  return (
    <View accessibilityRole="alert" style={[styles.question, { backgroundColor: p.cell }]}>
      <Text style={[type.subhead, { color: p.ink }]}>{text}</Text>
      <View style={styles.answers}>{children}</View>
    </View>
  );
}

/** a labelled row holding its own control (Location's field) */
function Field({ first, label, children }: { first: boolean; label: string; children: ReactNode }) {
  const p = usePalette();
  return (
    <View style={styles.field} accessibilityLabel={label}>
      {!first && <View style={[styles.hair, { backgroundColor: p.hair }]} />}
      {children}
    </View>
  );
}

/**
 * Starts or Ends: iOS's compact date and time (the date alone all day), each opening the system's own picker; on Android
 * the day and the time as words, each opening the system's dialog. The time is the event's own clock (`wallMs`).
 */
function WhenRow({ label, time, disabled, invalid = false, onChange }: { label: string; time: CalendarTime; disabled: boolean; invalid?: boolean; onChange: (next: CalendarTime) => void }) {
  const p = usePalette();
  const value = new Date(wallMs(time));
  const at = (d: Date) => onChange(timeAtWall(time, d.getTime()));
  const dated = time.kind === "date";
  return (
    <View style={styles.when}>
      <View style={[styles.hair, { backgroundColor: p.hair }]} />
      <Text style={[type.body, styles.whenLabel, { color: invalid ? p.danger : disabled ? p.ink3 : p.ink }]}>{label}</Text>
      {Platform.OS === "ios" ? (
        <DateTimePicker
          accessibilityLabel={label}
          value={value}
          mode={dated ? "date" : "datetime"}
          display="compact"
          disabled={disabled}
          accentColor={p.accent}
          onValueChange={(_, d) => at(d)}
        />
      ) : (
        <View style={styles.androidWhen}>
          <AndroidPick label={label} text={value.toLocaleDateString()} disabled={disabled} onPress={() => DateTimePickerAndroid.open({ value, mode: "date", onValueChange: (_, d) => at(new Date(d.getFullYear(), d.getMonth(), d.getDate(), value.getHours(), value.getMinutes())) })} />
          {!dated && <AndroidPick label={label} text={timeText(value.getTime())} disabled={disabled} onPress={() => DateTimePickerAndroid.open({ value, mode: "time", onValueChange: (_, d) => at(new Date(value.getFullYear(), value.getMonth(), value.getDate(), d.getHours(), d.getMinutes())) })} />}
        </View>
      )}
    </View>
  );
}

function AndroidPick({ label, text, disabled, onPress }: { label: string; text: string; disabled: boolean; onPress: () => void }) {
  const p = usePalette();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${label}, ${text}`} disabled={disabled} onPress={onPress} {...ripple(p)} style={({ pressed }) => [styles.androidPick, { backgroundColor: showsPressed(pressed) ? p.hair : p.fill }]}>
      <Text style={[type.body, { color: disabled ? p.ink3 : p.ink }]}>{text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: 48 },
  reason: { marginHorizontal: 32, marginTop: 20 },
  alert: { marginHorizontal: 32, marginTop: 6 },
  question: { marginHorizontal: 16, marginTop: 20, borderRadius: 26, padding: 16, gap: 12 },
  answers: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  title: { paddingHorizontal: 16, paddingVertical: 14, minHeight: 56 },
  field: { minHeight: 52, justifyContent: "center" },
  input: { paddingHorizontal: 16, paddingVertical: 14 },
  hair: { position: "absolute", top: 0, left: 16, right: 0, height: StyleSheet.hairlineWidth },
  when: { minHeight: 52, flexDirection: "row", alignItems: "center", paddingLeft: 16, paddingRight: 12, paddingVertical: 6 },
  whenLabel: { flex: 1 },
  androidWhen: { flexDirection: "row", gap: 8 },
  androidPick: { borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  notes: { minHeight: 120, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14, textAlignVertical: "top" },
});
