import { t } from "@terno/i18n";
import { Stack, useRouter, type Href } from "expo-router";
import { Platform, Pressable, StyleSheet, Text } from "react-native";
import { useSpace } from "../lib/space";
import { usePalette } from "../theme";
import { Icon, sfSymbol } from "./icon";
import { ripple } from "./kit";
import { menuSheet, type MenuEntry } from "./menu-store";
import { type } from "./type";

/**
 * Plan 382 §6: the space switcher at the start of Mailboxes' bar, while spaces are on and one has an account here: the
 * space shown (or All accounts), opening the choice of every account, each space, and Edit Spaces…. iOS's own menu in its
 * toolbar; on Android a button opening the menu sheet.
 */
export function SpaceSwitcher() {
  const p = usePalette();
  const router = useRouter();
  const { space, offered, switchTo } = useSpace();
  if (!offered.length) return null;
  const name = space?.name ?? t("space.all");
  const entries: MenuEntry[] = [
    { key: "all", label: t("space.all"), checked: space === null, onPress: () => switchTo(null) },
    ...offered.map((s): MenuEntry => ({ key: s.id, label: s.name, checked: space?.id === s.id, onPress: () => switchTo(s.id) })),
    { key: "edit", label: t("space.edit"), icon: "spaces", onPress: () => router.push("/settings/spaces" as Href) },
  ];
  if (Platform.OS === "ios") {
    // the space's name is the button (a bar button with an icon shows only the icon, and nothing said which space this is)
    return (
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Menu title={name} accessibilityLabel={t("space.switcher", { name })} accessibilityHint={t("space.switcherHint")}>
          {entries.map((e) => (
            <Stack.Toolbar.MenuAction key={e.key} {...(e.icon ? { icon: sfSymbol(e.icon) } : {})} {...(e.checked ? { isOn: true } : {})} onPress={() => e.onPress?.()}>
              {e.label}
            </Stack.Toolbar.MenuAction>
          ))}
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
    );
  }
  return (
    <Stack.Screen
      options={{
        headerLeft: () => (
          <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={t("space.switcher", { name })} accessibilityHint={t("space.switcherHint")} hitSlop={8} onPress={() => menuSheet.open(entries, t("space.squares"))} style={styles.button}>
            <Text numberOfLines={1} style={[type.headline, styles.name, { color: p.accent }]}>
              {name}
            </Text>
            <Icon name="down" size={12} color={p.accent} />
          </Pressable>
        ),
      }}
    />
  );
}

const styles = StyleSheet.create({ button: { flexDirection: "row", alignItems: "center", gap: 4, maxWidth: 180 }, name: { flexShrink: 1 } });
