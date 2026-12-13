import { initials, messageDate } from "@terno/client/format";
import type { MessageDetail, ThreadDetail } from "@terno/core";
import { t } from "@terno/i18n";
import { useMemo, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useCopied } from "../lib/copy";
import { readMinutes } from "../lib/read-time";
import type { ListTab } from "../routes";
import { usePalette } from "../theme";
import { Avatar, colorOf } from "./avatar";
import { Icon } from "./icon";
import { STACK_SCALE } from "./message-header";
import { usePersonMenu } from "./person-card";

/**
 * Plan 440: a conversation the reader shows as an article: one message, that the backend says is a newsletter's (absent
 * from an older backend: not one). A reply arriving makes it a conversation again.
 */
export const articleOf = (d: Pick<ThreadDetail, "messages" | "newsletter">): boolean => d.messages.length === 1 && d.newsletter === true;

/**
 * Plan 440 (the owner's pick, "Byline"): a newsletter's sender, under its serif title, as an article's byline: a small
 * tinted face, the name, "· 6 min read", the date at the right. The face and name open the sender's card (plan 422) on a
 * tap or a long press, as plan 436's name does; the card has Copy address. Where there's no card (your own, one sent from
 * here) they copy the address, as plan 436's header does (Codex's critique, 7). None of it in a preview (`inert`).
 *
 * The line is the 44 pt the name is pressed by, never a reach out of its bounds (Codex's critique, 8); at the
 * accessibility sizes, or where they'd leave the name too little room (a narrow phone, Spanish, a long date: Astra's code
 * review, 2), the reading time and the date take the second line, so the name keeps the first. That line sits in the
 * room the first leaves under its words, if any (Astra's, 3), and lets touches through to the name above it.
 */
export function Byline({ message, personTab, mine, inert, icon = false }: { message: MessageDetail; personTab: ListTab | null; mine: (email: string) => boolean; inert: boolean; icon?: boolean }) {
  const p = usePalette();
  const email = message.from.email;
  const name = message.from.name?.trim() || email;
  const date = messageDate(message.date);
  const person = usePersonMenu(message, inert ? null : personTab, mine);
  const { said, copy } = useCopied();
  const minutes = useMemo(() => readMinutes(message), [message.bodyText, message.bodyHtml, message.bodyState]);
  const scale = useWindowDimensions().fontScale;
  // the line's width, and the reading time's and the date's as they're drawn (the same on either line)
  const [room, setRoom] = useState(0);
  const [wide, setWide] = useState({ read: 0, date: 0 });
  const stacked = scale >= STACK_SCALE || (room > 0 && wide.read + wide.date + DOT + GAP * 3 > room - SENDER);
  const who = (shown: string, chevron: boolean) => (
    <>
      <Avatar initials={initials(name)} color={colorOf(email || name)} size={FACE} email={email} icon={icon} />
      <Text numberOfLines={1} style={[styles.small, styles.name, { color: p.ink }]}>
        {shown}
      </Text>
      {chevron && <Icon name="next" size={11} color={p.byline} />}
    </>
  );
  const sender = person ? (
    <Pressable accessibilityRole="button" accessibilityLabel={t("mobile.reader.person", { name })} hitSlop={SLOP} onPress={() => person(false)} onLongPress={person} style={styles.who}>
      {who(name, true)}
    </Pressable>
  ) : !inert && email ? (
    <Pressable accessibilityRole="button" accessibilityLabel={t("mobile.reader.copyAddress", { address: email })} hitSlop={SLOP} onPress={() => copy(email)} onLongPress={() => copy(email)} style={styles.who}>
      {who(said ?? name, false)}
    </Pressable>
  ) : (
    <View style={styles.who}>{who(name, false)}</View>
  );
  const read = minutes === null ? null : t("mobile.reader.readTime", { count: minutes });
  // the dot parts what's said, and isn't said (Codex's critique, 8; Astra's code review, 6); the words are measured
  // alone, so they're as wide on either line
  const dot = <Text accessibilityElementsHidden importantForAccessibility="no" style={[styles.small, { color: p.byline }]}>·</Text>;
  const about = (
    <>
      {read !== null && !stacked && dot}
      {read !== null && (
        <Text numberOfLines={1} onLayout={(e) => setWide((w) => ({ ...w, read: e.nativeEvent.layout.width }))} style={[styles.small, styles.fixed, { color: p.byline }]}>
          {read}
        </Text>
      )}
      {read !== null && stacked && dot}
      <Text numberOfLines={1} onLayout={(e) => setWide((w) => ({ ...w, date: e.nativeEvent.layout.width }))} style={[styles.small, styles.fixed, !stacked && styles.dateRight, { color: p.byline }]}>
        {date}
      </Text>
    </>
  );
  return (
    <View style={styles.byline}>
      <View style={styles.line} onLayout={(e) => setRoom(e.nativeEvent.layout.width)}>
        {sender}
        {!stacked && about}
      </View>
      {stacked && (
        <View pointerEvents="none" style={[styles.under, { marginTop: 2 - Math.max(0, (LINE - 18 * scale) / 2) }]}>
          {about}
        </View>
      )}
    </View>
  );
}

/** a step under the header's 20 pt face: a byline's */
const FACE = 18;
/** the line is 44 pt: the sender's button fills its height; only the sides reach past it */
const LINE = 44;
const SLOP = { top: 0, bottom: 0, left: 8, right: 8 };
const GAP = 6;
/** the dot's width, about */
const DOT = 5;
/** the least the sender keeps beside the reading time and the date: the face, the chevron and a name's first word or so */
const SENDER = 140;

const styles = StyleSheet.create({
  // the words sit 12 pt under the title (its margin) and 16 over what follows, the line's room around them taken back
  byline: { marginTop: -(LINE - 18) / 2, marginBottom: 16 - (LINE - 18) / 2 },
  line: { flexDirection: "row", alignItems: "center", gap: GAP, minHeight: LINE },
  who: { flexDirection: "row", alignItems: "center", gap: 7, flexShrink: 1, alignSelf: "stretch" },
  under: { flexDirection: "row", flexWrap: "wrap", columnGap: GAP, marginStart: FACE + 7, marginBottom: (LINE - 18) / 2 },
  small: { fontSize: 13, lineHeight: 18, letterSpacing: Platform.OS === "ios" ? -0.08 : 0 },
  name: { fontWeight: "600", flexShrink: 1 },
  fixed: { flexShrink: 0, fontVariant: ["tabular-nums"] },
  // the date at the line's end: a margin, so its measured width is its words'
  dateRight: { marginStart: "auto" },
});
