import { initials, messageDate } from "@terno/client/format";
import type { MessageDetail } from "@terno/core";
import { t } from "@terno/i18n";
import { Pressable, StyleSheet, Text, View, type AccessibilityActionEvent } from "react-native";
import type { ListTab } from "../routes";
import { usePalette } from "../theme";
import { Avatar, colorOf } from "./avatar";
import { ripple } from "./kit";
import { usePersonMenu } from "./person-card";
import { type } from "./type";

/**
 * A message's header in the reader: their face, name and day, then the address (open) or its first words (folded). A tap
 * folds or unfolds it. Plan 417: the sender's card (`usePersonMenu`) on a long press, on their face pressed, and as
 * VoiceOver's action; none for your own (`mine`: the conversation's identities, aliases you send as among them).
 */
export function MessageHeader({ message, open, toggle, personTab, mine }: { message: MessageDetail; open: boolean; toggle: () => void; personTab: ListTab | null; mine: (email: string) => boolean }) {
  const p = usePalette();
  const name = message.from.name || message.from.email;
  // the address under the name, unless the name is the address
  const address = message.from.email && message.from.email !== name ? message.from.email : null;
  const person = usePersonMenu(message, personTab, mine);
  const face = <Avatar initials={initials(name)} color={colorOf(message.from.email || name)} />;
  return (
    <Pressable
      {...ripple(p)}
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={`${name}, ${messageDate(message.date)}`}
      {...(person ? { accessibilityActions: [{ name: "person", label: t("mobile.reader.person", { name }) }], onAccessibilityAction: (e: AccessibilityActionEvent) => e.nativeEvent.actionName === "person" && person() } : {})}
      onPress={toggle}
      onLongPress={person}
      style={styles.from}
    >
      {/* their face, pressed, opens their card too (the row folds the message) */}
      {person ? (
        <Pressable accessibilityRole="button" accessibilityLabel={t("mobile.reader.person", { name })} hitSlop={4} onPress={person}>
          {face}
        </Pressable>
      ) : (
        face
      )}
      <View style={styles.who}>
        <View style={styles.l1}>
          <Text numberOfLines={1} style={[styles.name, { color: p.ink }]}>
            {name}
          </Text>
          <Text style={[styles.date, { color: p.ink2 }]}>{messageDate(message.date)}</Text>
        </View>
        {open ? (
          address && (
            <Text numberOfLines={1} style={[styles.snippet, { color: p.ink2 }]}>
              {address}
            </Text>
          )
        ) : (
          <Text numberOfLines={1} style={[styles.snippet, { color: p.ink2 }]}>
            {message.snippet}
          </Text>
        )}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  from: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  who: { flex: 1, minWidth: 0 },
  l1: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  name: { ...type.headline, flex: 1 },
  date: type.subhead,
  snippet: { ...type.subhead, marginTop: 2 },
});
