import { StyleSheet } from "react-native";

/**
 * Plan 377 §1: the phone's type scale (design kit.css, iOS's text styles at the default size). Sizes scale with Dynamic
 * Type on their own (React Native's `allowFontScaling`); a screen takes a role, never a bare size.
 */
export const type = StyleSheet.create({
  largeTitle: { fontSize: 34, lineHeight: 41, fontWeight: "700", letterSpacing: 0.4 },
  title: { fontSize: 28, lineHeight: 34, fontWeight: "700", letterSpacing: 0.36 },
  title3: { fontSize: 20, lineHeight: 25, fontWeight: "600", letterSpacing: 0.38 },
  headline: { fontSize: 17, lineHeight: 22, fontWeight: "600", letterSpacing: -0.43 },
  body: { fontSize: 17, lineHeight: 22, letterSpacing: -0.43 },
  callout: { fontSize: 16, lineHeight: 21, letterSpacing: -0.31 },
  subhead: { fontSize: 15, lineHeight: 20, letterSpacing: -0.24 },
  footnote: { fontSize: 13, lineHeight: 18, letterSpacing: -0.08 },
  caption: { fontSize: 12, lineHeight: 16 },
});
