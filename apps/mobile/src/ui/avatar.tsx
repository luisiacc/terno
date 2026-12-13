import { avatarColor } from "@terno/client/format";
import { CATEGORY_COLORS } from "@terno/core";
import { StyleSheet, Text, View } from "react-native";
import { usePalette } from "../theme";
import { SenderIcon } from "./sender-icon";

/** the quiet one (slate): a line of Earlier, nobody's own */
export const NEUTRAL = 8;

/** A person's color, 1…8, from their address (or name), as the desktop picks it (`avatarColor`). */
export const colorOf = (seed: string): number => CATEGORY_COLORS.indexOf(avatarColor(seed.toLowerCase())) + 1;

/**
 * A person's initials on their tint, and over them (plan 445) the sender's website icon once there is one: only where
 * `email` is given and `icon` allows it (never in spam, never for someone writing as a person: plan 158's rule, their
 * initials rather than their company's logo). Decoration: the row or header around it says the name.
 */
export function Avatar({ initials, color, size = 40, email, icon = false }: { initials: string; color: number; size?: number; email?: string; icon?: boolean }) {
  const palette = usePalette();
  const [tint, ink] = palette.avatars[(color - 1) % palette.avatars.length] ?? palette.avatars[7]!;
  return (
    <View
      style={[styles.circle, { width: size, height: size, borderRadius: size / 2, backgroundColor: tint }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Text style={[styles.initials, { color: ink, fontSize: Math.round(size * 0.375) }]} allowFontScaling={false}>
        {initials}
      </Text>
      {icon && email ? <SenderIcon email={email} size={size} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  circle: { alignItems: "center", justifyContent: "center", overflow: "hidden" },
  initials: { fontWeight: "600", letterSpacing: 0.2 },
});
