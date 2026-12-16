import { t } from "@terno/i18n";
import { memo } from "react";
import { Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { usePalette } from "../theme";
import { BarTitle } from "./bar-title";
import { Icon } from "./icon";
import { ripple, showsPressed } from "./kit";
import { type } from "./type";

/**
 * The Inbox's bar title (plan 419 §1's words, plan 429's button): the mailbox with a chevron after it, the scope small
 * under it, and the whole of it opens the Mail menu (the owner moved it here from a Mailboxes ⌄ button at the bar's end).
 * One button for VoiceOver, named by the title and the scope, expanded while the menu is open; the chevron points up
 * then (the title stays in sight over the menu). Memoized with its `BarTitle` (plan 425: a new bar item re-renders the
 * navigator's header), so the screen passes a stable `onPress`. `hint`: what it opens, for another screen's title (plan
 * 475 stage 5: the Calendar's month, opening the Month sheet).
 */
export const InboxTitle = memo(function InboxTitle({ title, scope, open, onPress, hint }: { title: string; scope: string; open: boolean; onPress: () => void; hint?: string }) {
  const p = usePalette();
  const { width } = useWindowDimensions();
  return (
    <BarTitle>
      <Pressable
        {...ripple(p)}
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${scope}`}
        accessibilityHint={hint ?? t("mobile.mail.menu.hint")}
        accessibilityState={{ expanded: open }}
        onPress={onPress}
        // the bar item's own frame is the target: iOS hit-tests a toolbar view inside its bounds, never a slop past them
        // (Neon's plan 429 critique, 1); the room Search, Compose and you leave (Neon, 4; plan 431, Neon's critique, 9)
        style={({ pressed }) => [styles.title, { maxWidth: Math.max(140, width - 208), opacity: showsPressed(pressed) ? 0.6 : 1 }]}
      >
        <View style={styles.line}>
          <Text numberOfLines={1} maxFontSizeMultiplier={CAP} style={[type.title3, styles.name, { color: p.ink }]}>
            {title}
          </Text>
          <Icon name={open ? "up" : "down"} size={CHEVRON} color={p.ink2} />
        </View>
        <Text numberOfLines={1} maxFontSizeMultiplier={CAP} style={[type.footnote, { color: p.ink2 }]}>
          {scope}
        </Text>
      </Pressable>
    </BarTitle>
  );
});

/** the bar doesn't grow with the text, so its two lines grow no further than UIKit's own bar titles (Neon, 4) */
const CAP = Platform.OS === "ios" ? 1.15 : 1.2;
/** SF's chevron beside a 20 pt semibold title; Material's has wide padding in its box (Neon, 6) */
const CHEVRON = Platform.OS === "ios" ? 13 : 18;

const styles = StyleSheet.create({
  // on the page's 20 pt gutter: iOS's bar puts its start item 16 pt in
  title: { minHeight: Platform.OS === "android" ? 48 : 44, justifyContent: "center", alignSelf: "flex-start", paddingStart: Platform.OS === "ios" ? 4 : 0, paddingEnd: 8, borderRadius: 8 },
  line: { flexDirection: "row", alignItems: "center", gap: 5 },
  name: { fontWeight: "600", flexShrink: 1 },
});
