import { StyleSheet, Text, View } from "react-native";
import { metrics, usePalette } from "../theme";

/**
 * Terno's "t" mark (design 12): the icon's navy in both modes, a white serif letter over 12:1, a hairline edge, corners at
 * the icon's ratio. By size: 56 pt under page 1's preview, 84 pt on Add your mail. Decoration: the title beside it names it.
 */
export function BrandMark({ size }: { size: number }) {
  const p = usePalette();
  const letter = Math.round(size * 0.55);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.mark, { width: size, height: size, borderRadius: Math.round(size * 0.26), backgroundColor: p.brand, borderColor: p.hair }]}
    >
      {/* i18n-ignore: the icon's letter, the same in every language */}
      <Text allowFontScaling={false} style={[styles.letter, { fontSize: letter, lineHeight: Math.round(letter * 1.13) }]}>t</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  mark: { borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center" },
  letter: { color: metrics.onFill, fontFamily: "Georgia" },
});
