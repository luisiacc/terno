import { Stack } from "expo-router";
import type { ReactNode } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePalette } from "../theme";
import { Icon, sfSymbol } from "./icon";
import { choicesOf, useOwnedMenu, type MenuEntry } from "./menu-store";
import { ripple } from "./kit";

/**
 * Plan 397 §3: the reader's bottom bar. On iOS the system's own toolbar (`Stack.Toolbar`), each button an SF Symbol and
 * each menu iOS's; on Android a bar of the same buttons whose menus are the root's sheet (Stage 6 makes it Material's).
 * `buttons` act at once; an entry with choices (Move to, More) opens them. `disabled`: every button, while an act runs
 * (plan 400, Astra's review, 14).
 */
export function ReaderToolbar({ id, buttons, disabled = false }: { id: number; buttons: MenuEntry[]; disabled?: boolean }) {
  if (Platform.OS === "ios") {
    return (
      <Stack.Toolbar>
        {buttons.flatMap((b, i) => [...(i > 0 ? [<Stack.Toolbar.Spacer key={`s${b.key}`} />] : []), iosItem(b, disabled)])}
      </Stack.Toolbar>
    );
  }
  return <Bar id={id} buttons={buttons} disabled={disabled} />;
}

function iosItem(b: MenuEntry, disabled: boolean): ReactNode {
  const choices = choicesOf(b);
  if (!choices) return <Stack.Toolbar.Button key={b.key} icon={sfSymbol(b.icon ?? "more")} accessibilityLabel={b.label} disabled={disabled} onPress={() => b.onPress?.()} />;
  return (
    <Stack.Toolbar.Menu key={b.key} icon={sfSymbol(b.icon ?? "more")} accessibilityLabel={b.label} title={b.label} disabled={disabled}>
      {choices.map(menuItem)}
    </Stack.Toolbar.Menu>
  );
}

function menuItem(m: MenuEntry): ReactNode {
  const choices = choicesOf(m);
  if (choices) {
    return (
      <Stack.Toolbar.Menu key={m.key} title={m.label} {...(m.icon ? { icon: sfSymbol(m.icon) } : {})}>
        {choices.map(menuItem)}
      </Stack.Toolbar.Menu>
    );
  }
  return (
    <Stack.Toolbar.MenuAction key={m.key} {...(m.icon ? { icon: sfSymbol(m.icon) } : {})} {...(m.destructive ? { destructive: true } : {})} {...(m.checked ? { isOn: true } : {})} onPress={() => m.onPress?.()}>
      {m.label}
    </Stack.Toolbar.MenuAction>
  );
}

function Bar({ id, buttons, disabled }: { id: number; buttons: MenuEntry[]; disabled: boolean }) {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const openMenu = useOwnedMenu(id);
  return (
    <View style={[styles.bar, { paddingBottom: insets.bottom, backgroundColor: p.bg, borderTopColor: p.hair }]}>
      {buttons.map((b) => (
        <Pressable
          {...ripple(p, "icon")}
          key={b.key}
          accessibilityRole="button"
          accessibilityLabel={b.label}
          accessibilityState={{ disabled }}
          disabled={disabled}
          hitSlop={8}
          onPress={() => {
            const choices = choicesOf(b);
            if (choices) openMenu(choices, b.label);
            else b.onPress?.();
          }}
          style={styles.button}
        >
          <Icon name={b.icon ?? "more"} size={22} color={disabled ? p.ink3 : p.accent} />
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: "row", justifyContent: "space-around", borderTopWidth: StyleSheet.hairlineWidth },
  button: { minWidth: 48, minHeight: 48, alignItems: "center", justifyContent: "center" },
});
