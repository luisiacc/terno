import { Link, type Href } from "expo-router";
import { useEffect, useRef, type ReactNode } from "react";
import { Platform, type AccessibilityActionEvent, type StyleProp, type ViewStyle } from "react-native";
import { sfSymbol } from "./icon";
import { menuSheet, type MenuEntry } from "./menu-store";
import { RowSurface } from "./row-surface";

export type { MenuEntry };

/**
 * Plan 377 §1: a list row with a menu on a long press: on iOS the system's own, over a preview of what the row opens
 * (`Link.Preview`: the screen in preview mode, which marks nothing read); on Android the root's menu sheet with the same
 * entries, closed if this row goes or becomes another while it's open (Astra's review, 8). An entry with choices is a
 * submenu (Later's, Move's). With nothing to preview (`href` null: a draft opens a sheet) the long press opens the sheet
 * on iOS too. VoiceOver has the same acts as the row's own actions. `onPress` null: drawn, never opened.
 */
export function ContextRow({ href, menu, label, actions, onAction, onPress, first, style, children }: { href: Href | null; menu: MenuEntry[] | null; label: string; actions?: { name: string; label: string }[]; onAction?: (e: AccessibilityActionEvent) => void; onPress: (() => void) | null; first: boolean; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const opened = useRef<number | null>(null);
  const identity = href === null ? label : JSON.stringify(href);
  useEffect(
    () => () => {
      if (opened.current !== null) menuSheet.close(opened.current);
      opened.current = null;
    },
    [identity],
  );
  const preview = Platform.OS === "ios" && href !== null && !!menu?.length;
  const surface = (
    <RowSurface style={style} first={first} label={label} actions={actions} onAction={onAction} {...(preview || !onPress ? {} : { onPress })} {...(menu?.length && !preview ? { onLongPress: () => (opened.current = menuSheet.open(menu)) } : {})}>
      {children}
    </RowSurface>
  );
  if (!preview) return surface;
  return (
    <Link href={href} asChild>
      <Link.Trigger>{surface}</Link.Trigger>
      <Link.Preview />
      <Link.Menu>{menu!.map(entry)}</Link.Menu>
    </Link>
  );
}

function entry(m: MenuEntry): ReactNode {
  if (m.choices) {
    return (
      <Link.Menu key={m.key} title={m.label} {...(m.icon ? { icon: sfSymbol(m.icon) } : {})}>
        {m.choices.map(entry)}
      </Link.Menu>
    );
  }
  return <Link.MenuAction key={m.key} title={m.label} {...(m.icon ? { icon: sfSymbol(m.icon) } : {})} {...(m.subtitle ? { subtitle: m.subtitle } : {})} {...(m.destructive ? { destructive: true } : {})} onPress={() => m.onPress?.()} />;
}
