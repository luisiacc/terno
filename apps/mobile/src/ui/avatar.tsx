import { StyleSheet, Text, View } from "react-native";
import { usePalette } from "../theme";

export function Avatar({ initials, color, size = 40 }: { initials: string; color: number; size?: number }) {
  const palette = usePalette();
  const [tint, ink] = palette.avatars[(color - 1) % palette.avatars.length] ?? palette.avatars[7]!;
  return (
    <View style={[styles.circle, { width: size, height: size, borderRadius: size / 2, backgroundColor: tint }]} accessible={false}>
      <Text style={[styles.initials, { color: ink, fontSize: Math.round(size * 0.375) }]}>{initials}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  circle: { alignItems: "center", justifyContent: "center" },
  initials: { fontWeight: "600", letterSpacing: 0.2 },
});
