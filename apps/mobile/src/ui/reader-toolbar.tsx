import { t } from "@terno/i18n";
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
 *
 * Plan 436: `back` leads the bar where the reader has no header (`backBelow`): its own glass circle, then the acts in one
 * capsule (on iOS 26 items side by side share a background). It's never disabled: an act running never keeps you in.
 */
export function ReaderToolbar({ id, buttons, disabled = false, back = null }: { id: number; buttons: MenuEntry[]; disabled?: boolean; back?: (() => void) | null }) {
  if (Platform.OS === "ios") {
    return (
      <Stack.Toolbar>
        {back && <Stack.Toolbar.Button key="back" icon={sfSymbol("back")} accessibilityLabel={t("menu.back")} separateBackground onPress={back} />}
        {back && <Stack.Toolbar.Spacer key="apart" />}
        {buttons.map((b) => iosItem(b, disabled))}
      </Stack.Toolbar>
    );
  }
  return <Bar id={id} buttons={buttons} disabled={disabled} back={back} />;
}

/**
 * Plan 436 (Codex's critique, 1): Back moves to the bar only where the bar shows. Expo puts `Stack.Toolbar`'s items in
 * iOS's toolbar from iOS 18; below that the reader keeps its header and the header's Back. Android draws its own bar.
 */
export function backBelow(os: string = Platform.OS, version: string | number = Platform.Version): boolean {
  return os === "android" || (os === "ios" && Number.parseInt(String(version), 10) >= 18);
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

function Bar({ id, buttons, disabled, back }: { id: number; buttons: MenuEntry[]; disabled: boolean; back: (() => void) | null }) {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const openMenu = useOwnedMenu(id);
  return (
    <View style={[styles.bar, { paddingBottom: insets.bottom, backgroundColor: p.bg, borderTopColor: p.hair }]}>
      {/* pinned to the leading edge in the ink, apart from the acts (Neon's critique, 6) */}
      {back && (
        <Pressable {...ripple(p, "icon")} key="back" accessibilityRole="button" accessibilityLabel={t("menu.back")} hitSlop={8} onPress={back} style={[styles.button, styles.back]}>
          <Icon name="back" size={22} color={p.ink} />
        </Pressable>
      )}
      <View style={styles.acts}>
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
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: "row", borderTopWidth: StyleSheet.hairlineWidth },
  acts: { flex: 1, flexDirection: "row", justifyContent: "space-around" },
  back: { marginHorizontal: 8 },
  button: { minWidth: 48, minHeight: 48, alignItems: "center", justifyContent: "center" },
});
