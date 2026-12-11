import { digestLabel, faceOf, itemWho, type FeedRow } from "@terno/client/feed";
import { initials } from "@terno/client/format";
import { taskMenu, type TaskMenuItem } from "@terno/client/today-actions";
import { historySentence, historyWhen, todaySentence, todayWhen, type TodayTone } from "@terno/client/today-sentence";
import { presetLabel, presetWhen } from "@terno/client/when";
import type { DigestRow } from "@terno/core";
import { t } from "@terno/i18n";
import { Link, useRouter, type Href } from "expo-router";
import { memo, useRef, useState, type ReactNode } from "react";
import { Platform, StyleSheet, Text, View, type AccessibilityActionEvent } from "react-native";
import ReanimatedSwipeable, { SwipeDirection, type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import { actOnTask } from "../lib/act";
import { NEWSLETTERS_ROUTE, readerHref } from "../routes";
import { metrics, usePalette, type Palette } from "../theme";
import { ActionSheet, type SheetEntry } from "./action-sheet";
import { Avatar, colorOf, NEUTRAL } from "./avatar";
import { Icon, sfSymbol, type IconName } from "./icon";
import { whenBeside } from "./row-layout";
import { RowSurface as Surface } from "./row-surface";

/**
 * One of What matters' rows on the phone (plan 375 §4), the desktop's feed item (plan 324) in the platform's manner: the
 * face, one plain sentence (two lines at most) and when, beside it when short and under it when long (`whenBeside`), in the
 * desktop's tone (missed red, today medium, the rest quiet). The row opens its conversation in What matters' own stack. A
 * task's row swipes: leading, Done; trailing, Later's first choice. A long press opens its menu (`taskMenu`: Open, Done,
 * Later's choices, Remove), iOS's own on iPhone and a sheet on Android; screen readers have the same as actions. Earlier's
 * lines are faded (plan 244), a done one checked and struck through (plan 324); they have nothing to act on.
 */

const SWIPE = 88;

/** the when's ink and weight by its tone (the desktop's WHEN_INK) */
const whenStyle = (tone: TodayTone, later: boolean, p: Palette) => (later || tone === "later" || tone === "none" ? { color: p.ink2 } : tone === "missed" ? { color: p.danger, fontWeight: "500" as const } : { color: p.inkRead, fontWeight: "500" as const });

export const FeedItem = memo(function FeedItem({ row, now, first }: { row: FeedRow; now: number; first: boolean }) {
  const p = usePalette();
  const router = useRouter();
  const thread = row.entry?.thread ?? row.line?.thread;
  if (!thread) return null;
  if (row.line) {
    const done = row.line.outcome === "done";
    const from = thread.fromName || thread.fromEmail;
    const when = historyWhen(row.line, now);
    return (
      <Surface style={styles.row} first={first} label={`${historySentence(row.line)}, ${from}, ${when}`} onPress={() => router.push(readerHref("matters", String(thread.id)))}>
        {/* plan 244: faded, below AA on purpose (the owner's call) */}
        <View style={[styles.line, styles.faded]}>
          {done ? (
            <View style={[styles.check, { backgroundColor: p.fill }]}>
              <Icon name="check" size={16} color={p.ink2} />
            </View>
          ) : (
            <Avatar initials={initials(from)} color={NEUTRAL} />
          )}
          <Sentence when={when} whenStyle={{ color: p.ink2 }}>
            <Text numberOfLines={2} style={[styles.sentence, { color: p.ink2 }, done && styles.struck]}>
              {historySentence(row.line)}
            </Text>
          </Sentence>
        </View>
      </Surface>
    );
  }
  return <OpenItem row={row} now={now} first={first} />;
});

/** the sentence and its when: beside it when short, under it when long */
function Sentence({ when, whenStyle: ink, children }: { when: string | null; whenStyle: object; children: ReactNode }) {
  const beside = whenBeside(when);
  return (
    <>
      <View style={styles.words}>
        {children}
        {when && !beside ? <Text style={[styles.when, styles.under, ink]}>{when}</Text> : null}
      </View>
      {when && beside ? <Text style={[styles.when, ink]}>{when}</Text> : null}
    </>
  );
}

const MENU_ICONS: Record<TaskMenuItem["id"], IconName> = { open: "open", done: "done", later: "later", remove: "remove" };

function OpenItem({ row, now, first }: { row: FeedRow; now: number; first: boolean }) {
  const p = usePalette();
  const router = useRouter();
  const swipe = useRef<SwipeableMethods>(null);
  const [sheet, setSheet] = useState(false);
  const { entry, task, group } = row;
  const thread = entry!.thread;
  const later = row.ahead === true;
  const sentence = todaySentence(entry!);
  const when = todayWhen(entry!, now, group, later);
  const face = faceOf(thread, task, entry);
  const who = itemWho(thread, task, entry);
  const menu = taskMenu(task, now);
  const choices = menu.find((m) => m.id === "later")?.choices ?? [];
  const also = task?.also;
  const label = [sentence, also, who, when.text].filter(Boolean).join(", ");
  const href = readerHref("matters", String(thread.id)) as Href;
  const open = () => router.push(href);

  const act = (action: "done" | "dismiss" | "later", at?: number) => {
    if (task) void actOnTask(task, action, at);
  };
  const run = (id: TaskMenuItem["id"]) => (id === "open" ? open() : id === "done" ? act("done") : id === "remove" ? act("dismiss") : choices[0] && act("later", choices[0].at));
  const named = (id: TaskMenuItem["id"]) => t(id === "open" ? "common.open" : id === "done" ? "dated.done" : id === "later" ? "dated.later" : "dated.remove");
  // the screen reader's: Open is the row's own activation
  const actions = task ? menu.filter((m) => m.id !== "open").map((m) => ({ name: m.id, label: named(m.id) })) : undefined;
  const onAction = (e: AccessibilityActionEvent) => run(e.nativeEvent.actionName as TaskMenuItem["id"]);

  const content = (
    <View style={styles.line}>
      <Avatar initials={initials(face.name || face.email)} color={colorOf(face.email || face.name)} />
      <Sentence when={when.text} whenStyle={whenStyle(when.tone, later, p)}>
        <Text numberOfLines={2} style={[styles.sentence, styles.medium, { color: p.sentence }]}>
          {sentence}
          {also ? <Text style={styles.regular}> {also}</Text> : null}
        </Text>
      </Sentence>
    </View>
  );

  let body: ReactNode;
  if (task && Platform.OS === "ios") {
    // iOS's own long press: the conversation's preview with the menu under it
    body = (
      <Link href={href} asChild>
        <Link.Trigger>
          <Surface style={styles.row} first={first} label={label} actions={actions} onAction={onAction}>
            {content}
          </Surface>
        </Link.Trigger>
        <Link.Menu>
          {menu.map((m) =>
            m.id === "later" ? (
              <Link.Menu key={m.id} title={named(m.id)} icon={sfSymbol("later")}>
                {m.choices.map((c) => (
                  <Link.MenuAction key={c.id} title={presetLabel(c.id)} subtitle={presetWhen(c, now)} onPress={() => act("later", c.at)} />
                ))}
              </Link.Menu>
            ) : (
              <Link.MenuAction key={m.id} title={named(m.id)} icon={sfSymbol(MENU_ICONS[m.id])} {...(m.id === "remove" ? { subtitle: t("whatMatters.menu.removeKeeps"), destructive: true } : {})} onPress={() => run(m.id)} />
            ),
          )}
        </Link.Menu>
      </Link>
    );
  } else {
    const entries: SheetEntry[] = menu.map((m) => ({
      key: m.id,
      label: named(m.id),
      icon: MENU_ICONS[m.id],
      ...(m.id === "later" ? { choices: m.choices.map((c) => ({ key: c.id, label: presetLabel(c.id), subtitle: presetWhen(c, now), onPress: () => act("later", c.at) })) } : { onPress: () => run(m.id) }),
      ...(m.id === "remove" ? { subtitle: t("whatMatters.menu.removeKeeps"), destructive: true } : {}),
    }));
    body = (
      <>
        <Surface style={styles.row} first={first} label={label} actions={actions} onAction={onAction} onPress={open} {...(task ? { onLongPress: () => setSheet(true) } : {})}>
          {content}
        </Surface>
        {task && <ActionSheet entries={entries} open={sheet} onClose={() => setSheet(false)} />}
      </>
    );
  }
  if (!task) return body;
  return (
    <ReanimatedSwipeable
      ref={swipe}
      friction={1.4}
      leftThreshold={SWIPE}
      rightThreshold={SWIPE}
      overshootFriction={6}
      renderLeftActions={() => <SwipeAction color={p.done} icon="check" label={t("dated.done")} side="left" />}
      renderRightActions={choices.length ? () => <SwipeAction color={p.later} icon="later" label={t("dated.later")} side="right" /> : undefined}
      onSwipeableOpen={(direction) => {
        // a full swipe commits, as iOS Mail's does: the row leaves with the answer, its snack has the Undo
        swipe.current?.close();
        if (direction === SwipeDirection.RIGHT) act("done");
        else if (choices[0]) act("later", choices[0].at);
      }}
    >
      {/* opaque under the finger: the actions show only where the row has moved off them */}
      <View style={{ backgroundColor: p.bg }}>{body}</View>
    </ReanimatedSwipeable>
  );
}

function SwipeAction({ color, icon, label, side }: { color: string; icon: IconName; label: string; side: "left" | "right" }) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.swipe, { backgroundColor: color, alignItems: side === "left" ? "flex-start" : "flex-end" }]}>
      <View style={styles.swipeInner}>
        <Icon name={icon} size={22} color={metrics.onFill} />
        <Text style={styles.swipeText}>{label}</Text>
      </View>
    </View>
  );
}

/** The newsletters' row: the digest's count, opening its page in this stack (plan 161's page as a screen). */
export function DigestItem({ digest, first }: { digest: DigestRow; first: boolean }) {
  const p = usePalette();
  const router = useRouter();
  const label = digestLabel(digest);
  return (
    <Surface style={styles.row} first={first} label={label} onPress={() => router.push(NEWSLETTERS_ROUTE as Href)}>
      <View style={styles.line}>
        <View style={[styles.mark, { backgroundColor: p.fill }]}>
          <Icon name="newsletters" size={20} color={p.ink2} />
        </View>
        <Text numberOfLines={1} style={[styles.sentence, styles.words, styles.medium, { color: p.sentence }]}>
          {label}
        </Text>
        <Icon name="next" size={14} color={p.ink3} />
      </View>
    </Surface>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: metrics.gutter, paddingVertical: 10 },
  // the sentence's first line on the face's middle; a second falls below it
  line: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: metrics.face },
  words: { flex: 1, minWidth: 0 },
  faded: { opacity: 0.45 },
  sentence: { fontSize: 17, lineHeight: 22, letterSpacing: -0.43 },
  medium: { fontWeight: "500" },
  regular: { fontWeight: "400" },
  struck: { textDecorationLine: "line-through" },
  when: { fontSize: 15, lineHeight: 22, fontVariant: ["tabular-nums"] },
  under: { lineHeight: 20 },
  check: { width: metrics.face, height: metrics.face, borderRadius: metrics.face / 2, alignItems: "center", justifyContent: "center" },
  mark: { width: metrics.face, height: metrics.face, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  swipe: { width: SWIPE + 24, justifyContent: "center", paddingHorizontal: 22 },
  swipeInner: { alignItems: "center", gap: 2 },
  swipeText: { color: metrics.onFill, fontSize: 13, fontWeight: "600" },
});
