import { StyleSheet, Text, View } from "react-native";
import { usePalette } from "../theme";

/** A person's initials on their tint. Decoration: the row or header around it says the name. */
export function Avatar({ initials, color, size = 40 }: { initials: string; color: number; size?: number }) {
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
    </View>
  );
}

const styles = StyleSheet.create({
  circle: { alignItems: "center", justifyContent: "center" },
  initials: { fontWeight: "600", letterSpacing: 0.2 },
});
