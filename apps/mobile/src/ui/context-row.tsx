import { Link, type Href } from "expo-router";
import type { ReactNode } from "react";
import { Platform, type AccessibilityActionEvent, type StyleProp, type ViewStyle } from "react-native";
import { sfSymbol } from "./icon";
import { choicesOf, useOwnedMenu, type MenuEntry } from "./menu-store";
import { RowSurface, type RowHair } from "./row-surface";

export type { MenuEntry };

/**
 * Plan 397 §1: a list row with a menu on a long press: on iOS the system's own, over a preview of what the row opens
 * (`Link.Preview`: the screen in preview mode, which marks nothing read); on Android the root's menu sheet with the same
 * entries, closed if this row goes or becomes another while it's open (Astra's review, 8). An entry with choices is a
 * submenu (Later's, Move's). With nothing to preview (`href` null: a draft opens a sheet) the long press opens the sheet
 * on iOS too. VoiceOver has the same acts as the row's own actions. `onPress` null: drawn, never opened.
 */
export function ContextRow({ href, menu, label, actions, onAction, onPress, first, hair, card = false, glass = false, style, children }: { href: Href | null; menu: MenuEntry[] | null; label: string; actions?: { name: string; label: string }[]; onAction?: (e: AccessibilityActionEvent) => void; onPress: (() => void) | null; first: boolean; hair?: RowHair; card?: boolean; glass?: boolean; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const openMenu = useOwnedMenu(href === null ? label : JSON.stringify(href));
  const preview = Platform.OS === "ios" && href !== null && !!menu?.length;
  const surface = (
    <RowSurface style={style} first={first} card={card} glass={glass} {...(hair ? { hair } : {})} label={label} actions={actions} onAction={onAction} {...(preview || !onPress ? {} : { onPress })} {...(menu?.length && !preview ? { onLongPress: () => openMenu(menu) } : {})}>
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
  const choices = choicesOf(m);
  if (choices) {
    return (
      <Link.Menu key={m.key} title={m.label} {...(m.icon ? { icon: sfSymbol(m.icon) } : {})} {...(m.note ? { subtitle: m.note } : {})}>
        {choices.map(entry)}
      </Link.Menu>
    );
  }
  return <Link.MenuAction key={m.key} title={m.label} {...(m.icon ? { icon: sfSymbol(m.icon) } : {})} {...(m.subtitle ? { subtitle: m.subtitle } : {})} {...(m.destructive ? { destructive: true } : {})} {...(m.checked ? { isOn: true } : {})} onPress={() => m.onPress?.()} />;
}
