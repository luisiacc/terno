import { Stack } from "expo-router";
import type { ReactElement } from "react";
import { Platform, StyleSheet, Text } from "react-native";
import type { Palette } from "../theme";
import { usePalette } from "../theme";
import { GLASS } from "./glass";
import { type } from "./type";

/**
 * A tab's title in its bar, beside the bar's buttons rather than under them (plan 419's Inbox; What matters and People,
 * owner 2026-12-12): the page starts right under the bar, with no large title's band. `barTitled` is the screen's options
 * (`title` still names Back on the screens pushed over it); `BarTitle` puts the words at the bar's start, iOS's glass left
 * out, Android's own start slot. Plan 425: the options are the same object while the title and the bar's color are (a new
 * one is set on the navigator again, which re-renders its header).
 */
export function barTitled(title: string, p: Palette, bg: string = p.ground) {
  const key = `${bg} ${title}`;
  let options = titled.get(key);
  if (!options) titled.set(key, (options = titledOptions(title, bg)));
  return options;
}
const titledOptions = (title: string, bg: string) => ({ title, headerLargeTitleEnabled: false, headerTransparent: false, headerTitle: "", headerShadowVisible: false, headerStyle: { backgroundColor: bg } }) as const;
/** by color and title: as many as the mailboxes' names */
const titled = new Map<string, ReturnType<typeof titledOptions>>();

/**
 * Plan 530: a tab root whose page shows under its bar (Fun mode's What matters), where the bar is iOS's glass; elsewhere
 * nothing would, so it's flat, in the page's own ground. `hard`: the rows end at the bar, never seen through its title;
 * set once the list is there (`listed`), as iOS applies it to the scroll view it finds then.
 */
export function seeThroughBar(title: string, p: Palette, ground: string, listed: boolean) {
  if (!GLASS) return barTitled(title, p, ground);
  // the same object while nothing changes, as `barTitled`'s; it has no color in it
  const key = `${listed} ${title}`;
  let options = seen.get(key);
  if (!options) seen.set(key, (options = seeThroughOptions(title, listed)));
  return options;
}
const seeThroughOptions = (title: string, listed: boolean) => ({ ...titledOptions(title, ""), headerTransparent: true, headerStyle: undefined, scrollEdgeEffects: { top: listed ? "hard" : "automatic" } }) as const;
const seen = new Map<string, ReturnType<typeof seeThroughOptions>>();

/** the plain bar of a page that can have a see-through one: a screen's options merge, so its edge is put back by name */
export const plainBar = (title: string, p: Palette) => ({ ...barTitled(title, p), scrollEdgeEffects: { top: "automatic" } }) as const;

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
