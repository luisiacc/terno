import { laterChoices } from "@terno/client/dated";
import { digestLabel, faceOf, itemWho, type FeedRow } from "@terno/client/feed";
import { initials } from "@terno/client/format";
import { historySentence, historyWhen, todaySentence, todayWhen, type TodayTone } from "@terno/client/today-sentence";
import { presetLabel, presetWhen } from "@terno/client/when";
import type { DigestRow, RemindPreset } from "@terno/core";
import { t } from "@terno/i18n";
import { Link } from "expo-router";
import { SymbolView, type SFSymbol } from "expo-symbols";
import { memo, useRef } from "react";
import { Pressable, StyleSheet, Text, View, type AccessibilityActionEvent } from "react-native";
import ReanimatedSwipeable, { SwipeDirection, type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import { actOnTask } from "../lib/act";
import { NEWSLETTERS_ROUTE, readerHref } from "../routes";
import { usePalette, type Palette } from "../theme";
import { Avatar, colorOf } from "./avatar";

/**
 * One of What matters' rows on the phone (plan 375 §4), the desktop's feed item (plan 324) in iOS's manner: the face, one
 * plain sentence (two lines at most) and when at its end, in the desktop's tone (missed red, today medium, the rest quiet).
 * The row opens its conversation in What matters' own stack. A task's row swipes: leading, Done; trailing, Later's first
 * choice; a long press opens iOS's menu with Done, Later's choices and Remove. VoiceOver has the same three as actions.
 * Earlier's lines are faded (plan 244), a done one checked and struck through (plan 324); they have nothing to act on.
 */

const FACE = 40;
const SWIPE = 88;

/** the when's ink and weight by its tone (the desktop's WHEN_INK) */
const whenStyle = (tone: TodayTone, later: boolean, p: Palette) => (later || tone === "later" || tone === "none" ? { color: p.ink2 } : tone === "missed" ? { color: p.danger, fontWeight: "500" as const } : { color: p.inkRead, fontWeight: "500" as const });

export const FeedItem = memo(function FeedItem({ row, now, first }: { row: FeedRow; now: number; first: boolean }) {
  const p = usePalette();
  const thread = row.entry?.thread ?? row.line?.thread;
  if (!thread) return null;
  if (row.line) {
    const done = row.line.outcome === "done";
    const from = thread.fromName || thread.fromEmail;
    return (
      <Link href={readerHref("matters", String(thread.id))} asChild>
        <Pressable accessibilityRole="button" accessibilityLabel={`${historySentence(row.line)}, ${from}, ${historyWhen(row.line, now)}`} style={({ pressed }) => [styles.row, pressed && { backgroundColor: p.fill }]}>
          {!first && <View style={[styles.hair, { backgroundColor: p.hair }]} />}
          {/* plan 244: faded, below AA on purpose (the owner's call) */}
          <View style={[styles.line, styles.faded]}>
            {done ? (
              <View style={[styles.check, { backgroundColor: p.fill }]}>
                <SymbolView name="checkmark" size={16} tintColor={p.ink2} />
              </View>
            ) : (
              <Avatar initials={initials(from)} color={8} />
            )}
            <Text numberOfLines={2} style={[styles.sentence, { color: p.ink2 }, done && styles.struck]}>
              {historySentence(row.line)}
            </Text>
            <Text style={[styles.when, { color: p.ink2 }]}>{historyWhen(row.line, now)}</Text>
          </View>
        </Pressable>
      </Link>
    );
  }
  return <OpenItem row={row} now={now} first={first} />;
});

function OpenItem({ row, now, first }: { row: FeedRow; now: number; first: boolean }) {
  const p = usePalette();
  const swipe = useRef<SwipeableMethods>(null);
  const { entry, task, group } = row;
  const thread = entry!.thread;
  const later = row.ahead === true;
  const sentence = todaySentence(entry!);
  const when = todayWhen(entry!, now, group, later);
  const face = faceOf(thread, task, entry);
  const who = itemWho(thread, task, entry);
  const choices: RemindPreset[] = task ? laterChoices(task, now) : [];
  const also = task?.also;
  const label = [sentence, also, who, when.text].filter(Boolean).join(", ");

  const act = (action: "done" | "dismiss" | "later", at?: number) => {
    if (task) void actOnTask(task, action, at);
  };
  const actions = task
    ? [{ name: "done", label: t("dated.done") }, ...(choices.length ? [{ name: "later", label: t("dated.later") }] : []), { name: "remove", label: t("dated.remove") }]
    : undefined;
  const onAction = (e: AccessibilityActionEvent) => {
    const name = e.nativeEvent.actionName;
    if (name === "done") act("done");
    else if (name === "later" && choices[0]) act("later", choices[0].at);
    else if (name === "remove") act("dismiss");
  };

  const body = (
    <Link href={readerHref("matters", String(thread.id))} asChild>
      <Link.Trigger>
        <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityActions={actions} onAccessibilityAction={onAction} style={({ pressed }) => [styles.row, { backgroundColor: pressed ? p.fill : p.bg }]}>
          {!first && <View style={[styles.hair, { backgroundColor: p.hair }]} />}
          <View style={styles.line}>
            <Avatar initials={initials(face.name || face.email)} color={colorOf(face.email || face.name)} />
            <Text numberOfLines={2} style={[styles.sentence, styles.medium, { color: p.sentence }]}>
              {sentence}
              {also ? <Text style={styles.regular}> {also}</Text> : null}
            </Text>
            {when.text && <Text style={[styles.when, whenStyle(when.tone, later, p)]}>{when.text}</Text>}
          </View>
        </Pressable>
      </Link.Trigger>
      {task && (
        <Link.Menu>
          <Link.MenuAction title={t("dated.done")} icon="checkmark.circle" onPress={() => act("done")} />
          {choices.length > 0 && (
            <Link.Menu title={t("dated.later")} icon="clock">
              {choices.map((c) => (
                <Link.MenuAction key={c.id} title={presetLabel(c.id)} subtitle={presetWhen(c, now)} onPress={() => act("later", c.at)} />
              ))}
            </Link.Menu>
          )}
          <Link.MenuAction title={t("dated.remove")} subtitle={t("whatMatters.menu.removeKeeps")} icon="minus.circle" destructive onPress={() => act("dismiss")} />
        </Link.Menu>
      )}
    </Link>
  );
  if (!task) return body;
  return (
    <ReanimatedSwipeable
      ref={swipe}
      friction={1.4}
      leftThreshold={SWIPE}
      rightThreshold={SWIPE}
      overshootFriction={6}
      renderLeftActions={() => <SwipeAction color={p.done} icon="checkmark" label={t("dated.done")} side="left" />}
      renderRightActions={choices.length ? () => <SwipeAction color={p.later} icon="clock" label={t("dated.later")} side="right" /> : undefined}
      onSwipeableOpen={(direction) => {
        // a full swipe commits, as iOS Mail's does: the row leaves with the answer, its snack has the Undo
        swipe.current?.close();
        if (direction === SwipeDirection.RIGHT) act("done");
        else if (choices[0]) act("later", choices[0].at);
      }}
    >
      {body}
    </ReanimatedSwipeable>
  );
}

function SwipeAction({ color, icon, label, side }: { color: string; icon: SFSymbol; label: string; side: "left" | "right" }) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.swipe, { backgroundColor: color, alignItems: side === "left" ? "flex-start" : "flex-end" }]}>
      <View style={styles.swipeInner}>
        <SymbolView name={icon} size={22} tintColor="#ffffff" />
        <Text style={styles.swipeText}>{label}</Text>
      </View>
    </View>
  );
}

/** The newsletters' row: the digest's count, opening its page in this stack (plan 161's page as a screen). */
export function DigestItem({ digest, first }: { digest: DigestRow; first: boolean }) {
  const p = usePalette();
  const label = digestLabel(digest);
  return (
    <Link href={NEWSLETTERS_ROUTE} asChild>
      <Pressable accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [styles.row, pressed && { backgroundColor: p.fill }]}>
        {!first && <View style={[styles.hair, { backgroundColor: p.hair }]} />}
        <View style={styles.line}>
          <View style={[styles.mark, { backgroundColor: p.fill }]}>
            <SymbolView name="newspaper" size={20} tintColor={p.ink2} />
          </View>
          <Text numberOfLines={1} style={[styles.sentence, styles.medium, { color: p.sentence }]}>
            {label}
          </Text>
          <SymbolView name="chevron.right" size={14} tintColor={p.ink3} />
        </View>
      </Pressable>
    </Link>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: 20, paddingVertical: 10 },
  hair: { position: "absolute", top: 0, left: 72, right: 0, height: StyleSheet.hairlineWidth },
  // the sentence's first line on the face's middle; a second falls below it
  line: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: FACE },
  faded: { opacity: 0.45 },
  sentence: { flex: 1, minWidth: 0, fontSize: 17, lineHeight: 22, letterSpacing: -0.43 },
  medium: { fontWeight: "500" },
  regular: { fontWeight: "400" },
  struck: { textDecorationLine: "line-through" },
  when: { fontSize: 15, lineHeight: 22, fontVariant: ["tabular-nums"] },
  check: { width: FACE, height: FACE, borderRadius: FACE / 2, alignItems: "center", justifyContent: "center" },
  mark: { width: FACE, height: FACE, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  swipe: { width: SWIPE + 24, justifyContent: "center", paddingHorizontal: 22 },
  swipeInner: { alignItems: "center", gap: 2 },
  swipeText: { color: "#ffffff", fontSize: 13, fontWeight: "600" },
});
