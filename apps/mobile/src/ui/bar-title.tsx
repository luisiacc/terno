import { Stack } from "expo-router";
import type { ReactElement } from "react";
import { Platform, StyleSheet, Text } from "react-native";
import { GLOW, usePalette, type Palette } from "../theme";
import { type } from "./type";

/**
 * A tab's title in its bar, beside the bar's buttons rather than under them (plan 419's Inbox; What matters and People,
 * owner 2026-12-12): the page starts right under the bar, with no large title's band. `barTitled` is the screen's options
 * (`title` still names Back on the screens pushed over it); `BarTitle` puts the words at the bar's start, iOS's glass left
 * out, Android's own start slot. Plan 425: the options are the same object while the title and the bar's color are (a new
 * one is set on the navigator again, which re-renders its header). Under Glow on iOS the bar is see-through
 * (`BAR_SEE_THROUGH`): the page starts under it, on the field, and scrolls under its edge.
 */
export function barTitled(title: string, p: Palette, bg: string = p.bg) {
  const key = `${bg} ${title}`;
  let options = titled.get(key);
  if (!options) titled.set(key, (options = titledOptions(title, bg)));
  return options;
}
const titledOptions = (title: string, bg: string) =>
  BAR_SEE_THROUGH ? ({ title, headerLargeTitleEnabled: false, headerTransparent: true, headerTitle: "", headerShadowVisible: false } as const) : ({ title, headerLargeTitleEnabled: false, headerTransparent: false, headerTitle: "", headerShadowVisible: false, headerStyle: { backgroundColor: bg } } as const);

/** a tab root's bar lets the page under it show (Glow, iOS's glass bar): what sits at the page's top moves down past it */
export const BAR_SEE_THROUGH = GLOW && Platform.OS === "ios";
/** by color and title: as many as the mailboxes' names */
const titled = new Map<string, ReturnType<typeof titledOptions>>();

export function BarTitle({ children }: { children: ReactElement }) {
  if (Platform.OS === "ios")
    return (
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.View hidesSharedBackground>{children}</Stack.Toolbar.View>
      </Stack.Toolbar>
    );
  return <Stack.Screen options={{ headerLeft: () => children }} />;
}

/** a tab root's title in its bar: the large title's words, on one line */
export function LargeBarTitle({ title }: { title: string }) {
  const p = usePalette();
  return (
    <BarTitle>
      <Text accessibilityRole="header" numberOfLines={1} style={[type.largeTitle, styles.large, { color: p.ink }]}>
        {title}
      </Text>
    </BarTitle>
  );
}

// on the page's 20 pt gutter: iOS's bar puts its start item 16 pt in (the Inbox's title does the same)
const styles = StyleSheet.create({ large: { paddingLeft: Platform.OS === "ios" ? 4 : 0 } });
