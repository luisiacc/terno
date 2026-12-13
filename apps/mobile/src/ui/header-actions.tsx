import { initials } from "@terno/client/format";
import { t } from "@terno/i18n";
import { Stack, useRouter, type Href } from "expo-router";
import { memo, type ReactElement } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { useClient } from "../client-context";
import { useBoot } from "../lib/boot";
import { composer } from "../lib/composer";
import { useSpace } from "../lib/space";
import { whoAmI } from "../lib/settings";
import { usePalette } from "../theme";
import { Avatar, colorOf } from "./avatar";
import { Icon, sfSymbol } from "./icon";
import { useOwnedMenu, type MenuEntry } from "./menu-store";
import { ripple } from "./kit";

/**
 * Plan 397 (designs 02, 03, 08): a screen's bar buttons at its end, drawn together (a screen has one toolbar a side).
 * `compose`: New message, from the list's account when it's one account's (§4). `settings`: you, as your initials, opening
 * Settings (§6), on the tabs' root screens. `more`: the screen's ⋯, its entries in the menu sheet (Search's Ask history,
 * plan 380). `lead`: a control of the screen's own, after Compose (the Inbox's Mailboxes ⌄, plan 419). iOS's own glass
 * buttons; plain ones in Android's bar. Memoized (plan 425): drawn again, its toolbar's children are set on the navigator
 * again, so a screen passes the same `compose`, `more` and `lead` while they say the same.
 */
export const HeaderActions = memo(function HeaderActions({ compose, settings = false, more, lead }: { compose?: { accountId?: number | null }; settings?: boolean; more?: MenuEntry[] | null; lead?: ReactElement }) {
  const p = usePalette();
  const client = useClient();
  const boot = useBoot();
  const router = useRouter();
  const me = boot ? whoAmI(boot) : null;
  // plan 382 §6: from a space, a new message is from one of its accounts, and its From offers only them (Astra's review, 7)
  const space = useSpace();
  const write = () => void composer.open(client, { kind: "new", accountId: compose?.accountId ?? null }, boot?.accounts ?? [], space.ids);
  const open = () => router.push("/settings" as Href);
  const openMenu = useOwnedMenu("header");
  const showMore = more?.length ? () => openMenu(more) : null;
  const you = (
    <Pressable {...ripple(p, "icon")} accessibilityRole="button" accessibilityLabel={t("common.settings")} hitSlop={6} onPress={open}>
      {me ? <Avatar initials={initials(me.name)} color={colorOf(me.email)} size={32} /> : <Icon name="general" size={22} color={p.accent} />}
    </Pressable>
  );
  if (Platform.OS === "ios") {
    return (
      <Stack.Toolbar placement="right">
        {showMore && <Stack.Toolbar.Button icon={sfSymbol("more")} accessibilityLabel={t("threadMenu.more")} onPress={showMore} />}
        {compose && <Stack.Toolbar.Button icon={sfSymbol("compose")} accessibilityLabel={t("compose.newMessage")} onPress={write} />}
        {lead && <Stack.Toolbar.View hidesSharedBackground>{lead}</Stack.Toolbar.View>}
        {settings && <Stack.Toolbar.View hidesSharedBackground>{you}</Stack.Toolbar.View>}
      </Stack.Toolbar>
    );
  }
  return (
    <Stack.Screen
      options={{
        headerRight: () => (
          <View style={styles.row}>
            {showMore && (
              <Pressable {...ripple(p, "icon")} accessibilityRole="button" accessibilityLabel={t("threadMenu.more")} hitSlop={8} onPress={showMore}>
                <Icon name="more" size={22} color={p.accent} />
              </Pressable>
            )}
            {compose && (
              <Pressable {...ripple(p, "icon")} accessibilityRole="button" accessibilityLabel={t("compose.newMessage")} hitSlop={8} onPress={write}>
                <Icon name="compose" size={22} color={p.accent} />
              </Pressable>
            )}
            {lead}
            {settings && you}
          </View>
        ),
      }}
    />
  );
});

const styles = StyleSheet.create({ row: { flexDirection: "row", alignItems: "center", gap: 20 } });
