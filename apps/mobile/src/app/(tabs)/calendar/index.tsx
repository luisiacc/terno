import { calendarColor, dayLong, dayNumber, hourText, instanceLabel, rangeTitle, spanText, timeText, weekdayNarrow } from "@terno/client/calendar/format";
import { addDays, addMonths, dayLayout, dayStart, inBand, onDay, snapped, viewRange, weekStartFor } from "@terno/client/calendar/view";
import type { Account, CalendarInfo, CalendarInstance } from "@terno/core";
import { localeTag, t } from "@terno/i18n";
import { FlashList } from "@shopify/flash-list";
import { Stack, useIsFocused, useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { scheduleOnRN } from "react-native-worklets";
import { useClient } from "../../../client-context";
import { useBoot } from "../../../lib/boot";
import { agendaRows, monthDays, nowMinutes, readBusy, swiped, swipeStep, weekDays, type AgendaRow, type PhoneCalendar, type PhoneView } from "../../../lib/calendar";
import { haptic } from "../../../lib/haptics";
import { useCalendar, useCell } from "../../../lib/use-calendar";
import { CALENDAR_EVENT_ROUTE, dayOfParam } from "../../../routes";
import { markOf, metrics, usePalette, type Palette } from "../../../theme";
import { useMenuSheetClose } from "../../../ui/action-sheet";
import { barTitled } from "../../../ui/bar-title";
import { Empty } from "../../../ui/empty";
import { HeaderActions, type HeaderAction } from "../../../ui/header-actions";
import { InboxTitle } from "../../../ui/inbox-title";
import { Icon } from "../../../ui/icon";
import { Pill, ripple, showsPressed } from "../../../ui/kit";
import { menuSheet } from "../../../ui/menu-store";
import { PillTabs } from "../../../ui/pill-tabs";
import { type } from "../../../ui/type";

/** an hour of Day's grid, in points */
const HOUR = 52;
/** Day's hour labels' column */
const LABELS = 56;

/**
 * Plan 475 stage 5: the phone's Calendar under its month's title: the week holding the day shown, then that day onward as
 * a list (the desktop's List: each day with events under its heading), or the day's hours (Day). A day tapped in the
 * strip shows it; a swipe on the strip moves a week, on the day's hours a day. The Month sheet (the bar's calendar) goes
 * to any day. An event opens in its sheet; New event, or an empty hour tapped in Day, starts one there.
 */
export default function CalendarScreen() {
  const p = usePalette();
  const calendar = useCalendar();
  const shown = useCell(calendar.shown);
  const accounts = useBoot()?.accounts ?? [];
  const router = useRouter();
  const client = useClient();
  // a notification's tap asks for its day (`calendarHref`)
  const { day: dayParam } = useLocalSearchParams<{ day?: string }>();
  useEffect(() => {
    const day = dayOfParam(dayParam);
    if (day !== null) calendar.engine.goTo(day);
  }, [dayParam, calendar]);
  const view: PhoneView = shown.view === "day" ? "day" : "list";
  const weekStart = weekStartFor(localeTag());
  // the strip's Today moves at midnight while the tab is in front (one timer, to the next midnight; none elsewhere)
  const focused = useIsFocused();
  const [today, setToday] = useState(() => dayStart(Date.now()));
  useEffect(() => {
    if (!focused) return;
    setToday(dayStart(Date.now()));
    const timer = setTimeout(() => setToday(dayStart(Date.now())), Math.max(1000, addDays(dayStart(Date.now()), 1) - Date.now()));
    return () => clearTimeout(timer);
  }, [focused, today]);

  const opened = async (i: CalendarInstance) => {
    haptic.open();
    await calendar.edit.openInstance(i);
    if (calendar.editing.get().editing) router.push(CALENDAR_EVENT_ROUTE as Href);
  };
  const made = async (span?: { startMs: number; endMs: number }) => {
    if (await calendar.edit.newEvent(span)) router.push(CALENDAR_EVENT_ROUTE as Href);
  };
  const anchor = shown.anchor;
  const actions = useMemo<HeaderAction[]>(
    () => [{ key: "new", icon: "plus", label: t("calendar.new"), onPress: () => void calendar.edit.newEvent().then((ok) => ok && router.push(CALENDAR_EVENT_ROUTE as Href)) }],
    [calendar, router],
  );
  // the month in the bar opens the Month sheet (the Inbox's title opens its menu the same way); its chevron points up while
  // the sheet is open
  const [monthSheet, setMonthSheet] = useState<number | null>(null);
  const monthOpen = useSyncExternalStore(menuSheet.subscribe, () => monthSheet !== null && menuSheet.current()?.id === monthSheet);
  const openMonth = useCallback(() => setMonthSheet(menuSheet.open([], undefined, <MonthHead calendar={calendar} client={client} from={calendar.shown.get().anchor} weekStart={weekStart} />)), [calendar, client, weekStart]);
  const calendars = shown.state.calendars;
  return (
    <>
      <Stack.Screen options={barTitled(t("mobile.tab.calendar"), p)} />
      <InboxTitle title={rangeTitle("month", [], anchor)} scope={dayLong(anchor)} open={monthOpen} onPress={openMonth} hint={t("mobile.calendar.monthHint")} />
      <HeaderActions actions={actions} settings />
      <View style={[styles.page, { backgroundColor: p.bg }]}>
        <WeekStrip days={weekDays(anchor, weekStart)} anchor={anchor} today={today} onPick={(d) => calendar.engine.goTo(d)} onSwipe={(dir) => calendar.engine.goTo(swiped("list", anchor, dir))} />
        <View style={styles.controls}>
          <View style={styles.tabs}>
            <PillTabs
              label={t("calendar.view")}
              tabs={[
                { key: "list", label: t("calendar.view.list"), count: 0 },
                { key: "day", label: t("calendar.view.day"), count: 0 },
              ]}
              chosen={view}
              onChoose={(v) => calendar.engine.setView(v)}
            />
          </View>
          {anchor !== today && (
            <View style={styles.today}>
              <Pill label={t("calendar.today")} onPress={() => calendar.engine.today()} />
            </View>
          )}
        </View>
        <View style={[styles.hair, { backgroundColor: p.hair }]} />
        {view === "list" ? (
          <Agenda days={listDays(anchor)} instances={shown.instances} calendars={calendars} accounts={accounts} today={today} loaded={shown.fromMs !== null} onOpen={(i) => void opened(i)} />
        ) : (
          <DayHours day={anchor} instances={shown.instances} calendars={calendars} accounts={accounts} onOpen={(i) => void opened(i)} onNew={(span) => void made(span)} onSwipe={(dir) => calendar.engine.goTo(swiped("day", anchor, dir))} />
        )}
      </View>
    </>
  );
}

/** List's days: the day shown and the six weeks after it (the engine reads the same) */
const listDays = (anchor: number) => viewRange("list", anchor, 0).days;

/** a sideways swipe on what's inside, a step on: the vertical scroll keeps its own */
function useSwipe(onSwipe: (direction: 1 | -1) => void) {
  const step = (direction: 1 | -1) => {
    haptic.selection();
    onSwipe(direction);
  };
  return usePanGesture({
    activeOffsetX: [-16, 16],
    failOffsetY: [-12, 12],
    onDeactivate: (e) => {
      "worklet";
      if (e.canceled) return;
      const direction = swipeStep(e.translationX, e.velocityX);
      if (direction !== 0) scheduleOnRN(step, direction);
    },
  });
}

function WeekStrip({ days, anchor, today, onPick, onSwipe }: { days: number[]; anchor: number; today: number; onPick: (day: number) => void; onSwipe: (direction: 1 | -1) => void }) {
  const p = usePalette();
  const pan = useSwipe(onSwipe);
  return (
    <GestureDetector gesture={pan}>
      <View style={styles.strip} accessibilityRole="tablist" accessibilityLabel={rangeTitle("week", days, anchor)}>
        {days.map((d) => {
          const on = d === anchor;
          const now = d === today;
          const fill = on ? (now ? p.accent : p.ink) : "transparent";
          const ink = on ? (now ? p.onAccent : p.bg) : now ? p.accent : p.ink;
          return (
            <Pressable
              key={d}
              accessibilityRole="tab"
              accessibilityLabel={dayLong(d)}
              accessibilityState={{ selected: on }}
              onPress={() => {
                if (on) return;
                haptic.selection();
                onPick(d);
              }}
              style={styles.stripDay}
              {...ripple(p, "icon")}
            >
              <Text style={[type.caption, { color: now && !on ? p.accent : p.ink2 }]}>{weekdayNarrow(d)}</Text>
              <View style={[styles.dayDisc, { backgroundColor: fill }]}>
                <Text style={[type.callout, styles.dayNumber, { color: ink }, (on || now) && styles.strong]}>{dayNumber(d)}</Text>
              </View>
            </Pressable>
          );
        })}
      </View>
    </GestureDetector>
  );
}

/** an instance's calendar's mark, and its faint fill under Day's block */
const colorOf = (p: Palette, i: CalendarInstance, calendars: readonly CalendarInfo[], accounts: readonly Account[]) => markOf(p, calendarColor(calendars.find((c) => c.id === i.calendarId), accounts));
/** declined or cancelled: struck through, quieter (the desktop's List) */
const struck = (i: CalendarInstance) => i.myAnswer === "declined" || i.status === "cancelled";

function Agenda({ days, instances, calendars, accounts, today, loaded, onOpen }: { days: number[]; instances: readonly CalendarInstance[]; calendars: readonly CalendarInfo[]; accounts: readonly Account[]; today: number; loaded: boolean; onOpen: (i: CalendarInstance) => void }) {
  const p = usePalette();
  const rows = useMemo(() => agendaRows(days, instances), [days, instances]);
  return (
    <FlashList
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: p.bg }}
      contentContainerStyle={styles.agenda}
      data={rows}
      keyExtractor={(r) => r.key}
      getItemType={(r) => r.kind}
      ListEmptyComponent={loaded ? <Empty inList text={t("calendar.list.empty")} /> : null}
      renderItem={({ item }) => <AgendaItem row={item} today={today} calendars={calendars} accounts={accounts} onOpen={onOpen} />}
    />
  );
}

function AgendaItem({ row, today, calendars, accounts, onOpen }: { row: AgendaRow; today: number; calendars: readonly CalendarInfo[]; accounts: readonly Account[]; onOpen: (i: CalendarInstance) => void }) {
  const p = usePalette();
  if (row.kind === "day") {
    const now = row.day === today;
    return (
      <Text accessibilityRole="header" style={[type.subhead, styles.dayHead, { color: now ? p.accent : p.ink2 }]}>
        {now ? `${t("calendar.today")} · ${dayLong(row.day)}` : dayLong(row.day)}
      </Text>
    );
  }
  const i = row.instance;
  const whole = i.allDay || inBand(i);
  const off = struck(i);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={instanceLabel(i)} onPress={() => onOpen(i)} {...ripple(p)} style={({ pressed }) => [styles.event, showsPressed(pressed) && { backgroundColor: p.fill }]}>
      <View style={styles.when}>
        {whole ? (
          <Text style={[type.footnote, { color: p.ink2 }]} numberOfLines={2}>{spanText(i)}</Text>
        ) : (
          <>
            <Text style={[type.footnote, { color: p.ink }]}>{timeText(i.startMs)}</Text>
            <Text style={[type.footnote, { color: p.ink2 }]}>{timeText(i.endMs)}</Text>
          </>
        )}
      </View>
      <View style={[styles.bar, { backgroundColor: colorOf(p, i, calendars, accounts) }]} />
      <View style={styles.what}>
        <Text numberOfLines={2} style={[type.body, { color: off ? p.ink2 : p.ink }, off && styles.struck]}>{i.title || t("calendar.untitled")}</Text>
        {i.location ? <Text numberOfLines={1} style={[type.footnote, { color: p.ink2 }]}>{i.location}</Text> : null}
      </View>
    </Pressable>
  );
}

function DayHours({ day, instances, calendars, accounts, onOpen, onNew, onSwipe }: { day: number; instances: readonly CalendarInstance[]; calendars: readonly CalendarInfo[]; accounts: readonly Account[]; onOpen: (i: CalendarInstance) => void; onNew: (span: { startMs: number; endMs: number }) => void; onSwipe: (direction: 1 | -1) => void }) {
  const p = usePalette();
  const pan = useSwipe(onSwipe);
  const [width, setWidth] = useState(0);
  const band = useMemo(() => onDay(instances, day).filter(inBand), [instances, day]);
  const items = useMemo(() => dayLayout(instances, day, 20), [instances, day]);
  // a minute's tick is enough for the now line, and only while Day shows today in front
  const focused = useIsFocused();
  const [now, setNow] = useState(Date.now);
  const line = nowMinutes(day, now);
  useEffect(() => {
    if (!focused || nowMinutes(day, Date.now()) === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, [day, focused]);
  // opens on the morning, or an hour before now today
  const scroll = useRef<ScrollViewInstance>(null);
  useEffect(() => {
    const at = nowMinutes(day, Date.now());
    scroll.current?.scrollTo({ y: Math.max(0, ((at ?? 8 * 60) / 60 - 1) * HOUR), animated: false });
  }, [day]);
  const columns = Math.max(0, width - LABELS - 8);
  return (
    <GestureDetector gesture={pan}>
      <View style={styles.page}>
        {band.length > 0 && (
          <View style={[styles.band, { borderBottomColor: p.hair }]}>
            {band.map((i) => {
              const mark = colorOf(p, i, calendars, accounts);
              return (
                <Pressable key={`${i.eventId}:${i.occurrenceKey}`} accessibilityRole="button" accessibilityLabel={instanceLabel(i)} onPress={() => onOpen(i)} style={[styles.chip, { backgroundColor: `${mark}26` }]}>
                  <View style={[styles.chipBar, { backgroundColor: mark }]} />
                  <Text numberOfLines={1} style={[type.footnote, styles.chipText, { color: p.ink }, struck(i) && styles.struck]}>{i.title || t("calendar.untitled")}</Text>
                </Pressable>
              );
            })}
          </View>
        )}
        <ScrollView ref={scroll} contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: p.bg }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
          <Pressable
            // an empty hour tapped: a new event there, on the half hour
            accessible={false}
            style={{ height: HOUR * 24 + 16 }}
            onPress={(e) => {
              const start = snapped(day, Math.floor(((e.nativeEvent.locationY - 8) / HOUR) * 2) * 30, 30);
              onNew({ startMs: start, endMs: start + 3_600_000 });
            }}
          >
            {Array.from({ length: 24 }, (_, h) => (
              <View key={h} style={[styles.hour, { top: 8 + h * HOUR }]} pointerEvents="none">
                <Text style={[type.caption, styles.hourLabel, { color: p.ink2 }]}>{h === 0 ? "" : hourText(h)}</Text>
                <View style={[styles.hourLine, { backgroundColor: p.hair }]} />
              </View>
            ))}
            {items.map((it) => {
              const i = it.instance;
              const mark = colorOf(p, i, calendars, accounts);
              const w = columns / it.columns;
              const height = (it.height / 60) * HOUR - 2;
              return (
                <Pressable
                  key={`${i.eventId}:${i.occurrenceKey}`}
                  accessibilityRole="button"
                  accessibilityLabel={instanceLabel(i)}
                  onPress={() => onOpen(i)}
                  style={[styles.block, { top: 8 + (it.top / 60) * HOUR + 1, height, left: LABELS + it.column * w, width: w - 2, backgroundColor: `${mark}26` }]}
                >
                  <View style={[styles.blockBar, { backgroundColor: mark }]} />
                  <View style={styles.blockText}>
                    <Text numberOfLines={height > 36 ? 2 : 1} style={[type.footnote, styles.strong, { color: p.ink }, struck(i) && styles.struck]}>{i.title || t("calendar.untitled")}</Text>
                    {height > 44 && <Text numberOfLines={1} style={[type.caption, { color: p.ink2 }]}>{i.location || spanText(i)}</Text>}
                  </View>
                </Pressable>
              );
            })}
            {line !== null && (
              <View pointerEvents="none" style={[styles.now, { top: 8 + (line / 60) * HOUR }]}>
                <View style={[styles.nowDot, { backgroundColor: p.danger }]} />
                <View style={[styles.nowLine, { backgroundColor: p.danger }]} />
              </View>
            )}
          </Pressable>
        </ScrollView>
      </View>
    </GestureDetector>
  );
}

/**
 * The Month sheet: six weeks around a month, a dot under each day with an event (read for those weeks alone, as the sheet
 * opens or moves), the month before and after by its chevrons. A day tapped is shown, and the sheet goes.
 */
function MonthHead({ calendar, client, from, weekStart }: { calendar: PhoneCalendar; client: ReturnType<typeof useClient>; from: number; weekStart: number }) {
  const p = usePalette();
  const close = useMenuSheetClose();
  const [month, setMonth] = useState(from);
  const [busy, setBusy] = useState<Set<number>>(new Set());
  const { days } = monthDays(month, weekStart);
  const shownMonth = new Date(month).getMonth();
  const today = dayStart(Date.now());
  useEffect(() => {
    let live = true;
    readBusy(client, calendar, monthDays(month, weekStart).days).then(
      (b) => live && setBusy(b),
      () => live && setBusy(new Set()),
    );
    return () => {
      live = false;
    };
  }, [client, calendar, month, weekStart]);
  const step = (n: 1 | -1) => {
    haptic.selection();
    setMonth(addMonths(dayStart(month), n));
  };
  return (
    <View style={styles.month}>
      <View style={styles.monthBar}>
        <Text accessibilityRole="header" style={[type.headline, styles.monthTitle, { color: p.ink }]}>{rangeTitle("month", [], month)}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t("calendar.previous")} hitSlop={8} onPress={() => step(-1)} {...ripple(p, "icon")} style={styles.chevron}>
          <Icon name="back" size={20} color={p.accent} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={t("calendar.next")} hitSlop={8} onPress={() => step(1)} {...ripple(p, "icon")} style={styles.chevron}>
          <Icon name="next" size={20} color={p.accent} />
        </Pressable>
      </View>
      <View style={styles.monthRow}>
        {days.slice(0, 7).map((d) => (
          <Text key={d} style={[type.caption, styles.monthCell, { color: p.ink2 }]} accessible={false}>{weekdayNarrow(d)}</Text>
        ))}
      </View>
      {Array.from({ length: 6 }, (_, w) => (
        <View key={w} style={styles.monthRow}>
          {days.slice(w * 7, w * 7 + 7).map((d) => {
            const inMonth = new Date(d).getMonth() === shownMonth;
            const now = d === today;
            const on = d === calendar.shown.get().anchor;
            return (
              <Pressable
                key={d}
                accessibilityRole="button"
                accessibilityLabel={dayLong(d)}
                accessibilityState={{ selected: on }}
                style={styles.monthCell}
                onPress={() => close(() => calendar.engine.goTo(d))}
              >
                <View style={[styles.dayDisc, on && { backgroundColor: now ? p.accent : p.ink }]}>
                  <Text style={[type.callout, styles.dayNumber, { color: on ? (now ? p.onAccent : p.bg) : now ? p.accent : inMonth ? p.ink : p.ink3 }, (on || now) && styles.strong]}>{dayNumber(d)}</Text>
                </View>
                <View style={[styles.dot, { backgroundColor: busy.has(d) ? p.ink2 : "transparent" }]} />
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  strip: { flexDirection: "row", paddingHorizontal: metrics.gutter - 8, paddingTop: 4, paddingBottom: 6 },
  stripDay: { flex: 1, alignItems: "center", gap: 4, paddingVertical: 2 },
  dayDisc: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  dayNumber: { fontVariant: ["tabular-nums"] },
  strong: { fontWeight: "600" },
  controls: { flexDirection: "row", alignItems: "center" },
  tabs: { flex: 1 },
  today: { paddingRight: metrics.gutter },
  hair: { height: StyleSheet.hairlineWidth },
  agenda: { flexGrow: 1, paddingBottom: 120 },
  dayHead: { fontWeight: "600", paddingHorizontal: metrics.gutter, paddingTop: 20, paddingBottom: 6 },
  event: { flexDirection: "row", alignItems: "stretch", gap: 12, paddingHorizontal: metrics.gutter, paddingVertical: 8, minHeight: 52 },
  when: { width: 72, justifyContent: "center" },
  bar: { width: 3, borderRadius: 1.5 },
  what: { flex: 1, justifyContent: "center", gap: 2 },
  struck: { textDecorationLine: "line-through" },
  band: { gap: 4, paddingLeft: LABELS, paddingRight: metrics.gutter - 8, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  chip: { flexDirection: "row", alignItems: "center", borderRadius: 6, minHeight: 28, overflow: "hidden" },
  chipBar: { width: 3, alignSelf: "stretch" },
  chipText: { flex: 1, paddingHorizontal: 8 },
  hour: { position: "absolute", left: 0, right: 0, flexDirection: "row", alignItems: "center", height: 16, marginTop: -8 },
  hourLabel: { width: LABELS - 8, textAlign: "right", paddingRight: 8 },
  hourLine: { flex: 1, height: StyleSheet.hairlineWidth },
  block: { position: "absolute", flexDirection: "row", borderRadius: 6, overflow: "hidden" },
  blockBar: { width: 3 },
  blockText: { flex: 1, paddingHorizontal: 6, paddingVertical: 3 },
  now: { position: "absolute", left: LABELS - 5, right: 0, flexDirection: "row", alignItems: "center", height: 10, marginTop: -5 },
  nowDot: { width: 10, height: 10, borderRadius: 5 },
  nowLine: { flex: 1, height: 1.5 },
  month: { paddingHorizontal: metrics.gutter - 8, paddingBottom: 12 },
  monthBar: { flexDirection: "row", alignItems: "center", paddingHorizontal: 8, paddingBottom: 8 },
  monthTitle: { flex: 1 },
  chevron: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  monthRow: { flexDirection: "row" },
  monthCell: { flex: 1, alignItems: "center", textAlign: "center", paddingVertical: 3 },
  dot: { width: 5, height: 5, borderRadius: 2.5, marginTop: 1 },
});
