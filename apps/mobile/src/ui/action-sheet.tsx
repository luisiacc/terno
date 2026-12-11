import { t } from "@terno/i18n";
import { useState, useSyncExternalStore } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { metrics, usePalette } from "../theme";
import { Icon } from "./icon";
import { choicesOf, menuSheet, type MenuEntry } from "./menu-store";

/**
 * The menu sheet (`menuSheet`), one at the root: from the bottom, the entries in their order; an entry with choices opens
 * them in place (Later's, Move's), built as they open. More than fits scrolls, under its heading and above Cancel (a long
 * list of folders: Astra's step 2 review, 14). A tap outside, Back, or Cancel closes it.
 */
export function MenuSheetHost() {
  const shown = useSyncExternalStore(menuSheet.subscribe, menuSheet.current);
  // a new menu is a new sheet: its submenu state starts closed
  return <ActionSheet key={shown?.id ?? 0} entries={shown?.entries ?? []} title={shown?.title} open={shown !== null} onClose={() => shown && menuSheet.close(shown.id)} />;
}

function ActionSheet({ entries, title, open, onClose }: { entries: MenuEntry[]; title?: string | undefined; open: boolean; onClose: () => void }) {
  const p = usePalette();
  const { bottom } = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const [inside, setInside] = useState<{ entry: MenuEntry; choices: MenuEntry[] } | null>(null);
  const close = () => {
    setInside(null);
    onClose();
  };
  const shown = inside?.choices ?? entries;
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={inside ? () => setInside(null) : close} statusBarTranslucent navigationBarTranslucent>
      <Pressable accessibilityLabel={t("common.close")} style={[styles.scrim, { backgroundColor: p.scrim }]} onPress={close} />
      <View style={[styles.sheet, { backgroundColor: p.cell, paddingBottom: bottom + 8 }]}>
        {(inside || title) && <Text style={[styles.heading, { color: p.ink2 }]}>{inside?.entry.label ?? title}</Text>}
        {inside?.entry.note ? <Text style={[styles.note, { color: p.ink2 }]}>{inside.entry.note}</Text> : null}
        <ScrollView style={{ maxHeight: height * 0.6 }} bounces={false}>
        {shown.map((e) => (
          <Pressable
            key={e.key}
            accessibilityRole="button"
            accessibilityLabel={e.subtitle ? `${e.label}, ${e.subtitle}` : e.label}
            accessibilityState={e.checked !== undefined ? { selected: e.checked } : undefined}
            android_ripple={{ color: p.fill }}
            style={styles.entry}
            onPress={() => {
              const choices = choicesOf(e);
              if (choices) return setInside({ entry: e, choices });
              close();
              e.onPress?.();
            }}
          >
            {e.icon && <Icon name={e.icon} size={22} color={e.destructive ? p.danger : p.ink2} />}
            <View style={styles.words}>
              <Text style={[styles.label, { color: e.destructive ? p.danger : p.ink }]}>{e.label}</Text>
              {e.subtitle ? <Text style={[styles.subtitle, { color: p.ink2 }]}>{e.subtitle}</Text> : null}
            </View>
            {e.checked && <Icon name="check" size={18} color={p.accent} />}
          </Pressable>
        ))}
        </ScrollView>
        <Pressable accessibilityRole="button" android_ripple={{ color: p.fill }} style={styles.entry} onPress={inside ? () => setInside(null) : close}>
          <Text style={[styles.label, { color: p.ink2 }]}>{t(inside ? "menu.back" : "common.cancel")}</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1 },
  sheet: { borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingTop: 12 },
  heading: { paddingHorizontal: metrics.gutter, paddingVertical: 8, fontSize: 14, fontWeight: "500" },
  note: { paddingHorizontal: metrics.gutter, marginTop: -6, paddingBottom: 8, fontSize: 13, lineHeight: 18 },
  entry: { flexDirection: "row", alignItems: "center", gap: 16, minHeight: 56, paddingHorizontal: metrics.gutter },
  words: { flex: 1, paddingVertical: 8 },
  label: { fontSize: 16, lineHeight: 22 },
  subtitle: { fontSize: 13, lineHeight: 18 },
});
