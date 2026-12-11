import { t } from "@terno/i18n";
import { Stack } from "expo-router";
import { Platform, Pressable } from "react-native";
import { useClient } from "../client-context";
import { useBoot } from "../lib/boot";
import { composer } from "../lib/composer";
import { usePalette } from "../theme";
import { Icon, sfSymbol } from "./icon";

/**
 * Plan 377 §4 (design 02, 03): a new message, the bar's rightmost button on Mail's screens: iOS's own glass button;
 * a plain one in Android's bar. From the list's account when it's one account's.
 */
export function ComposeButton({ accountId = null }: { accountId?: number | null }) {
  const p = usePalette();
  const client = useClient();
  const boot = useBoot();
  const write = () => void composer.open(client, { kind: "new", accountId }, boot?.accounts ?? []);
  if (Platform.OS === "ios") {
    return (
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon={sfSymbol("compose")} accessibilityLabel={t("compose.newMessage")} onPress={write} />
      </Stack.Toolbar>
    );
  }
  return (
    <Stack.Screen
      options={{
        headerRight: () => (
          <Pressable accessibilityRole="button" accessibilityLabel={t("compose.newMessage")} hitSlop={8} onPress={write}>
            <Icon name="compose" size={22} color={p.accent} />
          </Pressable>
        ),
      }}
    />
  );
}
