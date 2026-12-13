import { t } from "@terno/i18n";
import { memo } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { usePalette } from "../theme";
import { Icon } from "./icon";
import { type } from "./type";

/**
 * The Inbox's bar title (plan 419 §1's words, plan 429's button): the mailbox with a chevron after it, the scope small
 * under it, and the whole of it opens the Mail menu (the owner moved it here from a Mailboxes ⌄ button at the bar's end).
 * One button for VoiceOver, named by the title and the scope, expanded while the menu is open. Props only.
 */
export const InboxTitle = memo(function InboxTitle({ title, scope, open, onPress }: { title: string; scope: string; open: boolean; onPress: () => void }) {
  const p = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${scope}`}
      accessibilityHint={t("mobile.mail.menu.hint")}
      accessibilityState={{ expanded: open }}
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [styles.title, { opacity: pressed ? 0.6 : 1 }]}
    >
      <View style={styles.line}>
        <Text numberOfLines={1} style={[type.title3, styles.name, { color: p.ink }]}>
          {title}
        </Text>
        <Icon name="down" size={12} color={p.ink2} />
      </View>
      <Text numberOfLines={1} style={[type.footnote, { color: p.ink2 }]}>
        {scope}
      </Text>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  // on the page's 20 pt gutter: iOS's bar puts its start item 16 pt in
  title: { maxWidth: 190, paddingLeft: Platform.OS === "ios" ? 4 : 0 },
  line: { flexDirection: "row", alignItems: "center", gap: 5 },
  name: { fontWeight: "600", flexShrink: 1 },
});
