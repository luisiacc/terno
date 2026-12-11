import { Platform, StyleSheet } from "react-native";
import { typeScale } from "./type-scale";

/**
 * Plan 397 §1: the phone's type scale (design kit.css, iOS's text styles at the default size); on Android Material 3's
 * for the same roles (plan 384 §4, `typeScale`). Sizes scale with the system's text size on their own (React Native's
 * `allowFontScaling`); a screen takes a role, never a bare size.
 */
export const type = StyleSheet.create(typeScale(Platform.OS));
