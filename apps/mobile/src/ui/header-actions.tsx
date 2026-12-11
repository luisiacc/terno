import { initials } from "@terno/client/format";
import { t } from "@terno/i18n";
import { Stack, useRouter, type Href } from "expo-router";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { useClient } from "../client-context";
import { useBoot } from "../lib/boot";
import { composer } from "../lib/composer";
import { whoAmI } from "../lib/settings";
import { usePalette } from "../theme";
import { Avatar, colorOf } from "./avatar";
import { Icon, sfSymbol } from "./icon";

/**
 * Plan 377 (designs 02, 03, 08): a screen's bar buttons at its end, drawn together (a screen has one toolbar a side).
 * `compose`: New message, from the list's account when it's one account's (§4). `settings`: you, as your initials, opening
 * Settings (§6), on the tabs' root screens. iOS's own glass buttons; plain ones in Android's bar.
 */
export function HeaderActions({ compose, settings = false }: { compose?: { accountId?: number | null }; settings?: boolean }) {
  const p = usePalette();
  const client = useClient();
  const boot = useBoot();
  const router = useRouter();
  const me = boot ? whoAmI(boot) : null;
  const write = () => void composer.open(client, { kind: "new", accountId: compose?.accountId ?? null }, boot?.accounts ?? []);
  const open = () => router.push("/settings" as Href);
  const you = (
    <Pressable accessibilityRole="button" accessibilityLabel={t("common.settings")} hitSlop={6} onPress={open}>
      {me ? <Avatar initials={initials(me.name)} color={colorOf(me.email)} size={32} /> : <Icon name="general" size={22} color={p.accent} />}
    </Pressable>
  );
  if (Platform.OS === "ios") {
    return (
      <Stack.Toolbar placement="right">
        {compose && <Stack.Toolbar.Button icon={sfSymbol("compose")} accessibilityLabel={t("compose.newMessage")} onPress={write} />}
        {settings && <Stack.Toolbar.View hidesSharedBackground>{you}</Stack.Toolbar.View>}
      </Stack.Toolbar>
    );
  }
  return (
    <Stack.Screen
      options={{
        headerRight: () => (
          <View style={styles.row}>
            {compose && (
              <Pressable accessibilityRole="button" accessibilityLabel={t("compose.newMessage")} hitSlop={8} onPress={write}>
                <Icon name="compose" size={22} color={p.accent} />
              </Pressable>
            )}
            {settings && you}
          </View>
        ),
      }}
    />
  );
}

const styles = StyleSheet.create({ row: { flexDirection: "row", alignItems: "center", gap: 20 } });
