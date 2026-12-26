import { initials, messageDate } from "@terno/client/format";
import type { MessageDetail } from "@terno/core";
import { t } from "@terno/i18n";
import { Platform, Pressable, StyleSheet, Text, useWindowDimensions, View, type AccessibilityActionEvent } from "react-native";
import { useCopied } from "../lib/copy";
import type { ListTab } from "../routes";
import { usePalette } from "../theme";
import { Avatar, colorOf } from "./avatar";
import { Icon } from "./icon";
import { ripple } from "./kit";
import { usePersonMenu } from "./person-card";

/**
 * A message's header in the reader, in the list row's own type (plan 436, the owner's pick, Astra's "In Place"): a small
 * tinted face, the name at the subject's 15 pt in the byline's tone and the date, then the address (open) or its first
 * words (folded).
 *
 * The name and the face open the sender's card (`usePersonMenu`, plan 422) on a tap or a long press (the chevron says so);
 * on a folded message a tap anywhere opens the message and only a long press the card (Neon's critique, 2);
 * the address opens the card on a tap too (plan 577: the card says who the message went to) and copies on a long press,
 * reading "Copied" for a moment in its place; with no card (your own) it copies on a tap as well. None of it for a preview
 * (`inert`), and no card for your own (`mine`). With `toggle` the rest of the header folds the message: a full-size button
 * behind, with the person and the address as buttons beside it, never inside it (Codex's critique, 7). Without it (the one
 * message of a conversation, which leads the page) nothing folds.
 *
 * A sender with no name shows their address once, as the name: it opens the card, whose Copy address copies it; your own
 * nameless message has no card, so there it copies (Codex's critique, 8).
 */
export function MessageHeader({ message, open, toggle, personTab, mine, inert = false, icon = false }: { message: MessageDetail; open: boolean; toggle: (() => void) | null; personTab: ListTab | null; mine: (email: string) => boolean; inert?: boolean; icon?: boolean }) {
  const p = usePalette();
  const email = message.from.email;
  const given = message.from.name?.trim() ?? "";
  const named = given !== "" && given !== email;
  const name = named ? given : email;
  const date = messageDate(message.date);
  const person = usePersonMenu(message, inert ? null : personTab, mine);
  const { said, copy } = useCopied();
  // at the accessibility sizes the date takes its own line under the name, as the list row's does (Codex's critique, 9)
  const stacked = useWindowDimensions().fontScale >= STACK_SCALE;
  const copies = !inert && email !== "";
  // plan 445: the sender's website icon where the reader allows it (`icon`: not spam, not a person)
  const face = <Avatar initials={initials(name)} color={colorOf(email || name)} size={FACE} email={email} icon={icon} />;
  const nameText = (shown: string, chevron: boolean) => (
    <>
      {face}
      <Text numberOfLines={1} style={[styles.name, { color: p.byline }]}>
        {shown}
      </Text>
      {chevron && <Icon name="next" size={11} color={p.byline} />}
    </>
  );
  const folds = !!toggle && !inert;
  // what the fold's name already says isn't said again by the words under it (Astra's code review, 4)
  const quiet = folds ? ({ accessibilityElementsHidden: true, importantForAccessibility: "no-hide-descendants" } as const) : {};
  // line one's person: their card; a nameless one of your own copies its address; otherwise only words
  const who = person && (open || !folds) ? (
    <Pressable accessibilityRole="button" accessibilityLabel={t("mobile.reader.person", { name })} hitSlop={NAME_SLOP} onPress={() => person(false)} onLongPress={person} style={styles.who}>
      {nameText(name, true)}
    </Pressable>
  ) : !named && copies && !person && (open || !folds) ? (
    <Pressable accessibilityRole="button" accessibilityLabel={t("mobile.reader.copyAddress", { address: email })} hitSlop={NAME_SLOP} onPress={() => copy(email)} onLongPress={() => copy(email)} style={styles.who}>
      {nameText(said ?? name, false)}
    </Pressable>
  ) : (
    <View {...quiet} pointerEvents="none" style={styles.who}>
      {nameText(name, false)}
    </View>
  );
  const when = (
    <View {...quiet} pointerEvents="none" style={stacked ? styles.dateUnder : styles.date}>
      <Text numberOfLines={1} style={[styles.small, { color: p.byline }]}>
        {date}
      </Text>
    </View>
  );
  // line two: the address while open (when it isn't line one already), the first words while folded
  const second = !open ? (
    <View {...quiet} pointerEvents="none">
      <Text numberOfLines={1} style={[styles.small, styles.line, { color: p.snippet }]}>
        {message.snippet}
      </Text>
    </View>
  ) : named && email ? (
    person ? (
      // plan 577: a tap opens their card (who it went to is there), a long press or VoiceOver's action copies
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("mobile.reader.addressCard", { address: email, name })}
        accessibilityActions={[{ name: "copy", label: t("people.copyAddress") }]}
        onAccessibilityAction={(e: AccessibilityActionEvent) => e.nativeEvent.actionName === "copy" && copy(email)}
        hitSlop={ADDRESS_SLOP}
        onPress={() => person(false)}
        onLongPress={() => copy(email)}
        style={styles.address}
      >
        <Text numberOfLines={1} style={[styles.small, styles.line, { color: p.snippet }]}>
          {said ?? email}
        </Text>
      </Pressable>
    ) : copies ? (
      <Pressable accessibilityRole="button" accessibilityLabel={t("mobile.reader.copyAddress", { address: email })} hitSlop={ADDRESS_SLOP} onPress={() => copy(email)} onLongPress={() => copy(email)} style={styles.address}>
        <Text numberOfLines={1} style={[styles.small, styles.line, { color: p.snippet }]}>
          {said ?? email}
        </Text>
      </Pressable>
    ) : (
      <View pointerEvents="none" style={styles.address}>
        <Text numberOfLines={1} style={[styles.small, styles.line, { color: p.snippet }]}>
          {email}
        </Text>
      </View>
    )
  ) : null;
  const body = (
    <View pointerEvents="box-none">
      <View pointerEvents="box-none" style={styles.l1}>
        {who}
        {!stacked && when}
      </View>
      {stacked && when}
      {second}
    </View>
  );
  if (!folds) return body;
  // folded, the person isn't a button of its own: a long press on the header, or VoiceOver's action, opens their card
  const card = !open && person ? { onLongPress: person, accessibilityActions: [{ name: "person", label: t("mobile.reader.person", { name }) }], onAccessibilityAction: (e: AccessibilityActionEvent) => e.nativeEvent.actionName === "person" && person() } : {};
  return (
    <View>
      {/* VoiceOver's double tap acts here, never at the middle of the frame, where the name or the address may sit (Astra's
          code review, 4) */}
      <Pressable {...ripple(p)} {...card} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={open ? `${name}, ${date}` : `${name}, ${date}, ${message.snippet}`} onPress={toggle!} onAccessibilityTap={toggle!} style={styles.fold} />
      {body}
    </View>
  );
}

/** the face of the list row's sender line (thread-row.tsx) */
const FACE = 20;
/** the row's: iOS's first accessibility size (AX1) is ~1.65×, the largest ordinary one 1.35× */
export const STACK_SCALE = 1.5;
/**
 * the name's reach and the address's, each to half the gap between them and never over it (Astra's code review, 9); the
 * rest above the name and below the address
 */
const LINE_GAP = 4;
const NAME_SLOP = { top: 12, bottom: LINE_GAP / 2, left: 8, right: 8 };
const ADDRESS_SLOP = { top: LINE_GAP / 2, bottom: 12, left: 8, right: 8 };
const track = (sf: number) => (Platform.OS === "ios" ? sf : 0);

const styles = StyleSheet.create({
  // the fold reaches past the header by the touches around it, behind the person and the address
  fold: { position: "absolute", left: 0, right: 0, top: -10, bottom: -10 },
  l1: { flexDirection: "row", alignItems: "center", gap: 8 },
  who: { flexDirection: "row", alignItems: "center", gap: 7, flexShrink: 1, alignSelf: "flex-start" },
  // the list row's sender: the subject's size, a step lighter
  name: { fontSize: 15, lineHeight: 20, letterSpacing: track(-0.24), fontWeight: "500", flexShrink: 1 },
  small: { fontSize: 13, lineHeight: 18, fontVariant: ["tabular-nums"] },
  date: { marginStart: "auto", flexShrink: 0 },
  dateUnder: { marginStart: FACE + 7, marginTop: 2 },
  line: { letterSpacing: track(-0.08) },
  address: { alignSelf: "flex-start", marginTop: LINE_GAP },
});
