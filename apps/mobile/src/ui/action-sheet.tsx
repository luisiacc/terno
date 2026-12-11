import { t } from "@terno/i18n";
import { useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { metrics, usePalette } from "../theme";
import { Icon, type IconName } from "./icon";

/**
 * A row's menu where the system has none to give (Android: iOS's is the long press's own, `Link.Menu`): a sheet from the
 * bottom with the same entries in the same order (`taskMenu`). An entry with choices opens them in place (Later's). A tap
 * outside, Back, or Cancel closes it.
 */

export interface SheetEntry {
  key: string;
  label: string;
  icon?: IconName;
  subtitle?: string;
  destructive?: boolean;
  onPress?: () => void;
  choices?: SheetEntry[];
}

export function ActionSheet({ entries, open, onClose }: { entries: SheetEntry[]; open: boolean; onClose: () => void }) {
  const p = usePalette();
  const { bottom } = useSafeAreaInsets();
  const [inside, setInside] = useState<SheetEntry | null>(null);
  const close = () => {
    setInside(null);
    onClose();
  };
  const shown = inside?.choices ?? entries;
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={inside ? () => setInside(null) : close} statusBarTranslucent navigationBarTranslucent>
      <Pressable accessibilityLabel={t("common.close")} style={[styles.scrim, { backgroundColor: p.scrim }]} onPress={close} />
      <View style={[styles.sheet, { backgroundColor: p.cell, paddingBottom: bottom + 8 }]}>
        {inside && <Text style={[styles.heading, { color: p.ink2 }]}>{inside.label}</Text>}
        {shown.map((e) => (
          <Pressable
            key={e.key}
            accessibilityRole="button"
            accessibilityLabel={e.subtitle ? `${e.label}, ${e.subtitle}` : e.label}
            android_ripple={{ color: p.fill }}
            style={styles.entry}
            onPress={() => {
              if (e.choices) return setInside(e);
              close();
              e.onPress?.();
            }}
          >
            {e.icon && <Icon name={e.icon} size={22} color={e.destructive ? p.danger : p.ink2} />}
            <View style={styles.words}>
              <Text style={[styles.label, { color: e.destructive ? p.danger : p.ink }]}>{e.label}</Text>
              {e.subtitle ? <Text style={[styles.subtitle, { color: p.ink2 }]}>{e.subtitle}</Text> : null}
            </View>
          </Pressable>
        ))}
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
  entry: { flexDirection: "row", alignItems: "center", gap: 16, minHeight: 56, paddingHorizontal: metrics.gutter },
  words: { flex: 1, paddingVertical: 8 },
  label: { fontSize: 16, lineHeight: 22 },
  subtitle: { fontSize: 13, lineHeight: 18 },
});
