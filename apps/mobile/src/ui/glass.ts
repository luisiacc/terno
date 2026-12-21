import { isLiquidGlassAvailable } from "expo-glass-effect";
import { Platform } from "react-native";

/** iOS 26's glass, once: false on Android and on older iOS, where the chosen pill keeps its flat tint and a bar its ground */
export const GLASS = Platform.OS === "ios" && isLiquidGlassAvailable();
