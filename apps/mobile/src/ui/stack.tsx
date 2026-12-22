import { Stack } from "expo-router";
import type { ReactNode } from "react";
import { Platform } from "react-native";
import { feltLayout } from "../lib/nav-feedback";
import { fieldOf, usePalette } from "../theme";
import { FieldPage, useFunMode } from "./field";
import { useReduceMotion } from "./reduce-motion";

/**
 * Each tab's navigation stack: iOS's large title over glass, collapsing as the list scrolls; on Android a flat Material top
 * bar on the page's ground, no shadow (plan 384 §4: the hairlines draw the edges). A tab's layout also exports
 * `unstable_settings` so a screen reached by a link still has the tab's root under it, and Back names it. Reduce Motion:
 * a push or pop is instant (plan 399 §6). Going back is felt (plan 437 §7). In Fun mode (plan 530) its pages are drawn on
 * the field, `glow` its lights: but a conversation, whose mail is read on plain paper, and What matters' root, which draws
 * its own (`ownRoot`).
 */
export function TabStack({ children, animate = true, glow = "blue", ownRoot = false }: { children?: ReactNode; animate?: boolean; glow?: "blue" | "ask"; ownRoot?: boolean }) {
  const p = usePalette();
  const reduced = useReduceMotion();
  const fun = useFunMode();
  const lit = (route: string) => !PLAIN.test(route) && !(ownRoot && route === "index");
  return (
    <Stack
      screenLayout={(screen) => feltLayout(lit(screen.route.name) ? { ...screen, children: <FieldPage glow={glow}>{screen.children}</FieldPage> } : screen)}
      screenOptions={({ route }) => {
        const ground = fun && lit(route.name) ? fieldOf(p).base : p.bg;
        return {
          ...(reduced || !animate ? { animation: "none" as const } : {}),
          headerLargeTitleEnabled: true,
          headerTransparent: Platform.OS === "ios",
          headerLargeTitleShadowVisible: false,
          ...(Platform.OS === "android" ? { headerShadowVisible: false, headerStyle: { backgroundColor: ground } } : {}),
          headerTintColor: p.accent,
          headerTitleStyle: { color: p.ink },
          headerLargeTitleStyle: { color: p.ink },
          contentStyle: { backgroundColor: ground },
        };
      }}
    >
      {children}
    </Stack>
  );
}

/** the pages never on the field: a conversation and the developer's */
const PLAIN = /^(\[id\]$|dev\/)/;

/** The root screen kept under anything pushed, even by a deep link (expo-router's initialRouteName). */
export const ROOT_FIRST = { initialRouteName: "index" } as const;
