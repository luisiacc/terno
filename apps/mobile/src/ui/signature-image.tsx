import { SIGNATURE_PICTURE_WIDTH } from "@terno/client/signature-choice";
import { useState } from "react";
import { Image, StyleSheet, View } from "react-native";
import { usePalette } from "../theme";

/**
 * Plan 385 §5: one of a signature's pictures, as mail shows it: the width its <img> gives (none: its own, at most
 * SIGNATURE_PICTURE_WIDTH) and never wider than `max`, its shape kept. While it's read, or if it can't be, a quiet
 * placeholder of the same width holds its place.
 */
export function SignatureImage({ uri, width, max, label }: { uri: string | null | undefined; width: number | null; max: number; label?: string }) {
  const p = usePalette();
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const shown = Math.min(width ?? natural?.width ?? SIGNATURE_PICTURE_WIDTH, max);
  const height = natural ? (shown * natural.height) / natural.width : 32;
  if (!uri) return <View accessible={Boolean(label)} accessibilityLabel={label} style={[styles.box, { width: Math.min(width ?? 64, max), backgroundColor: p.fill }]} />;
  return (
    <Image
      source={{ uri }}
      accessible={Boolean(label)}
      accessibilityLabel={label}
      accessibilityRole={label ? "image" : undefined}
      onLoad={(e) => setNatural({ width: e.nativeEvent.source.width, height: e.nativeEvent.source.height })}
      resizeMode="contain"
      style={{ width: shown, height }}
    />
  );
}

const styles = StyleSheet.create({ box: { height: 32, borderRadius: 6 } });
