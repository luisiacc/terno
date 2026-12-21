import { digestLabel, type FeedRow } from "@terno/client/feed";
import { initials } from "@terno/client/format";
import { taskMenu, type TaskMenuItem } from "@terno/client/today-actions";
import type { TodayTone } from "@terno/client/today-sentence";
import { presetLabel, presetWhen } from "@terno/client/when";
import type { DigestRow } from "@terno/core";
import { t } from "@terno/i18n";
import { useRouter, type Href } from "expo-router";
import { memo, type ReactNode } from "react";
import { StyleSheet, Text, View, type AccessibilityActionEvent } from "react-native";
import { useClient } from "../client-context";
import { actOnTask } from "../lib/act";
import { NEWSLETTERS_ROUTE, readerHref } from "../routes";
import { metrics, usePalette, type Palette } from "../theme";
import { Avatar, colorOf, NEUTRAL } from "./avatar";
import { ContextRow, type MenuEntry } from "./context-row";
import { Icon, type IconName } from "./icon";
import { useOwnedMenu } from "./menu-store";
import { RowCard, RowStill, RowSurface as Surface } from "./row-surface";
import { feedRowText, type FeedLineText, type FeedOpenText } from "./row-text";
import { useLeave } from "./leaving";
import { SwipeRow } from "./swipe-row";
import { type } from "./type";

/**
 * One of What matters' rows on the phone (plan 375 §4), the desktop's feed item (plan 324) in the platform's manner: the
 * face, one plain sentence (two lines at most) and its when under it as a footnote, in the desktop's tone (missed red,
 * today medium, the rest quiet): never a column beside it, so the sentence has the row's width (plan 450). The row opens
 * its conversation in What matters' own stack. A task's row swipes: leading, Done; trailing, Later's first choice. A long
 * press opens its menu (`taskMenu`: Open, Done, Later's choices, Remove), iOS's own on iPhone and a sheet on Android;
 * screen readers have the same as actions. Earlier's lines are faded (plan 244), a done one checked and struck through
 * (plan 324); they have nothing to act on.
 */

/** the when's ink and weight by its tone (the desktop's WHEN_INK) */
const whenStyle = (tone: TodayTone, later: boolean, p: Palette) => (later || tone === "later" || tone === "none" ? { color: p.ink2 } : tone === "missed" ? { color: p.danger, fontWeight: "500" as const } : { color: p.inkRead, fontWeight: "500" as const });

export const FeedItem = memo(function FeedItem({ row, now, first, leaveKey, card = false }: { row: FeedRow; now: number; first: boolean; leaveKey?: string; card?: boolean }) {
  const router = useRouter();
  const text = feedRowText(row, now);
  if (!text) return null;
  if (text.kind === "line")
    return carded(
      card,
      <Surface style={card ? styles.cardRow : styles.row} first={first} card={card} label={text.label} onPress={() => router.push(readerHref("matters", String(row.line!.thread.id)))}>
        <LineView text={text} />
      </Surface>,
    );
  return carded(card, <OpenItem row={row} text={text} now={now} first={first} leaveKey={leaveKey} card={card} />);
});

/** a row on a card of its own where the list's look has cards (plan 454; Glow's glass) */
const carded = (card: boolean, row: ReactNode) => (card ? <RowCard>{row}</RowCard> : row);

/**
 * The row's look from its props alone (plan 386): the live row draws it inside its swipe and menu, the onboarding's preview
 * still. No router or client.
 */
export function FeedItemView({ row, now }: { row: FeedRow; now: number }) {
  const text = feedRowText(row, now);
  return !text ? null : text.kind === "line" ? <LineView text={text} /> : <OpenView text={text} />;
}

/** The row as a picture (plan 386's previews): the live row's surface and look, nothing to press or say */
export function FeedItemStill({ row, now, first }: { row: FeedRow; now: number; first: boolean }) {
  return (
    <RowStill style={styles.row} first={first}>
      <FeedItemView row={row} now={now} />
    </RowStill>
  );
}

/** a history line: faded, a done one checked and struck through */
function LineView({ text }: { text: FeedLineText }) {
  const p = usePalette();
  return (
    // plan 244: faded, below AA on purpose (the owner's call)
    <View style={[styles.line, styles.faded]}>
      {text.done ? (
        <View style={[styles.check, { backgroundColor: p.fill }]}>
          <Icon name="check" size={16} color={p.ink2} />
        </View>
      ) : (
        <Avatar initials={initials(text.from)} color={NEUTRAL} />
      )}
      <Sentence when={text.when} whenStyle={{ color: p.ink2 }}>
        <Text numberOfLines={2} style={[type.subhead, { color: p.ink2 }, text.done && styles.struck]}>
          {text.sentence}
        </Text>
      </Sentence>
    </View>
  );
}

/** an open item: the face, the sentence and its when in its tone */
function OpenView({ text }: { text: FeedOpenText }) {
  const p = usePalette();
  return (
    <View style={styles.line}>
      <Avatar initials={text.face.initials} color={colorOf(text.face.seed)} email={text.face.email} icon={text.face.icon} />
      <Sentence when={text.when.text} whenStyle={whenStyle(text.when.tone, text.later, p)}>
        <Text numberOfLines={2} style={[type.subhead, styles.medium, { color: p.sentence }]}>
          {text.sentence}
          {text.also ? <Text style={styles.regular}> {text.also}</Text> : null}
        </Text>
      </Sentence>
    </View>
  );
}

/** the sentence and, under it, its when (plan 450: Fable's footnote) */
function Sentence({ when, whenStyle: ink, children }: { when: string | null; whenStyle: object; children: ReactNode }) {
  return (
    <View style={styles.words}>
      {children}
      {when ? <Text style={[type.footnote, styles.when, ink]}>{when}</Text> : null}
    </View>
  );
}

const MENU_ICONS: Record<TaskMenuItem["id"], IconName> = { open: "open", done: "done", later: "later", remove: "remove" };

function OpenItem({ row, text, now, first, leaveKey, card }: { row: FeedRow; text: FeedOpenText; now: number; first: boolean; leaveKey: string | undefined; card: boolean }) {
  const router = useRouter();
  const leave = useLeave();
  const client = useClient();
  const p = usePalette();
  const { entry, task } = row;
  const thread = entry!.thread;
  const menu = taskMenu(task, now);
  const choices = menu.find((m) => m.id === "later")?.choices ?? [];
  const href = readerHref("matters", String(thread.id)) as Href;
  const open = () => router.push(href);

  // each act takes the row out of the open list: it leaves at once, and comes back if the act fails (leaving)
  const act = (action: "done" | "dismiss" | "later", at?: number) => {
    if (!task) return;
    const work = actOnTask(client, task, action, at);
    if (leave && leaveKey) leave(leaveKey, work);
  };
  const run = (id: TaskMenuItem["id"]) => (id === "open" ? open() : id === "done" ? act("done") : id === "remove" ? act("dismiss") : choices[0] && act("later", choices[0].at));
  const named = (id: TaskMenuItem["id"]) => t(id === "open" ? "common.open" : id === "done" ? "dated.done" : id === "later" ? "dated.later" : "dated.remove");
  // the screen reader's: Open is the row's own activation
  const actions = task ? menu.filter((m) => m.id !== "open").map((m) => ({ name: m.id, label: named(m.id) })) : undefined;
  const onAction = (e: AccessibilityActionEvent) => run(e.nativeEvent.actionName as TaskMenuItem["id"]);

  const openMenu = useOwnedMenu(thread.id);
  const sheet: MenuEntry[] | null = task
    ? menu.map((m) => ({
        key: m.id,
        label: named(m.id),
        icon: MENU_ICONS[m.id],
        ...(m.id === "later" ? { choices: m.choices.map((c) => ({ key: c.id, label: presetLabel(c.id), subtitle: presetWhen(c, now), onPress: () => act("later", c.at) })) } : { onPress: () => run(m.id) }),
        ...(m.id === "remove" ? { subtitle: t("whatMatters.menu.removeKeeps"), destructive: true } : {}),
      }))
    : null;
  return (
    <SwipeRow
      id={thread.id}
      leading={task ? { color: p.swipe.done, icon: "check", label: t("dated.done"), run: () => act("done"), leaves: true } : null}
      trailing={task && choices[0] ? { color: p.swipe.later, icon: "later", label: t("dated.later"), run: () => act("later", choices[0]!.at), leaves: true } : null}
      more={sheet ? () => openMenu(sheet) : null}
      inset={card ? metrics.gutter : 0}
      card={card}
    >
      <ContextRow href={href} menu={sheet} style={card ? styles.cardRow : styles.row} first={first} card={card} label={text.label} actions={actions} onAction={onAction} onPress={open}>
        <OpenView text={text} />
      </ContextRow>
    </SwipeRow>
  );
}

/** The newsletters' row: the digest's count, opening its page in this stack (plan 161's page as a screen). */
export function DigestItem({ digest, first, card = false }: { digest: DigestRow; first: boolean; card?: boolean }) {
  const p = usePalette();
  const router = useRouter();
  const label = digestLabel(digest);
  return carded(
    card,
    <Surface style={card ? styles.cardRow : styles.row} first={first} card={card} label={label} onPress={() => router.push(NEWSLETTERS_ROUTE as Href)}>
      <View style={styles.line}>
        <View style={[styles.mark, { backgroundColor: p.fill }]}>
          <Icon name="newsletters" size={20} color={p.ink2} />
        </View>
        <Text numberOfLines={1} style={[type.subhead, styles.words, styles.medium, { color: p.sentence }]}>
          {label}
        </Text>
        <Icon name="next" size={14} color={p.ink3} />
      </View>
    </Surface>,
  );
}

const styles = StyleSheet.create({
  // plan 385 §2: room on a phone; the open, Earlier and newsletter rows share it
  row: { paddingHorizontal: metrics.gutter, paddingVertical: 14 },
  // on a card: its own margin, a little less room above and below (the card's edge parts it)
  cardRow: { paddingHorizontal: metrics.cardInset, paddingVertical: 12 },
  // the face on the middle of the words and their when
  line: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: metrics.face },
  words: { flex: 1, minWidth: 0 },
  faded: { opacity: 0.45 },
  medium: { fontWeight: "500" },
  regular: { fontWeight: "400" },
  struck: { textDecorationLine: "line-through" },
  // plan 450: the words are the subhead (iOS 15/20, 2 pt under the body they were), the when a footnote under them
  when: { marginTop: 2, fontVariant: ["tabular-nums"] },
  check: { width: metrics.face, height: metrics.face, borderRadius: metrics.face / 2, alignItems: "center", justifyContent: "center" },
  mark: { width: metrics.face, height: metrics.face, borderRadius: 10, alignItems: "center", justifyContent: "center" },
});
