import { SymbolView } from "expo-symbols";

/**
 * The phone's icons (plan 375, Neon's review, 10): one name each, an SF Symbol on iOS and its Material Symbol on Android,
 * so a screen never names a platform's glyph. Decoration: the control around one says what it does.
 */
const ICONS = {
  check: { ios: "checkmark", android: "check" },
  done: { ios: "checkmark.circle", android: "check_circle" },
  later: { ios: "clock", android: "schedule" },
  remove: { ios: "minus.circle", android: "do_not_disturb_on" },
  open: { ios: "arrow.up.right.square", android: "open_in_new" },
  newsletters: { ios: "newspaper", android: "newspaper" },
  next: { ios: "chevron.right", android: "chevron_right" },
  up: { ios: "chevron.up", android: "expand_less" },
  down: { ios: "chevron.down", android: "expand_more" },
  calendar: { ios: "calendar", android: "calendar_today" },
} as const;

export type IconName = keyof typeof ICONS;

/** the SF Symbol's name, where iOS's own menus take one */
export const sfSymbol = (name: IconName) => ICONS[name].ios;

export function Icon({ name, size, color }: { name: IconName; size: number; color: string }) {
  return <SymbolView name={ICONS[name]} size={size} tintColor={color} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />;
}
