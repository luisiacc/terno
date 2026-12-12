import { formatNumber } from "@terno/i18n";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { haptic } from "../lib/haptics";
import { metrics, usePalette } from "../theme";
import { type } from "./type";

export interface PillTab<K extends string> {
  key: K;
  label: string;
  /** unread, inside the pill; none at 0 */
  count: number;
}

/**
 * Plan 412 §2: soft pills choosing among a screen's peers (the Inbox's Inbox · Newsletters · Promotions · All): the
 * chosen one on the accent's tint in accent ink, the others on the quiet fill in secondary ink, each with its unread
 * inside, a hairline under the row. A press ticks (a selection haptic) only when it changes the choice; the row scrolls
 * sideways when it doesn't fit (large type, longer words). The list under it swaps without motion: peers, not a push.
 */
export function PillTabs<K extends string>({ tabs, chosen, onChoose, label }: { tabs: readonly PillTab<K>[]; chosen: K; onChoose: (key: K) => void; label: string }) {
  const p = usePalette();
  return (
    <View style={[styles.bar, { backgroundColor: p.bg }]}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row} accessibilityRole="tablist" accessibilityLabel={label}>
        {tabs.map((tab) => {
          const on = tab.key === chosen;
          const said = tab.count > 0 ? `${tab.label}, ${formatNumber(tab.count)}` : tab.label;
          return (
            // a 44 pt target round a 32 pt pill (Astra's review of plan 412, 13): the ScrollView would clip a hitSlop
            <Pressable
              key={tab.key}
              accessibilityRole="tab"
              accessibilityLabel={said}
              accessibilityState={{ selected: on }}
              onPress={() => {
                if (on) return;
                haptic.selection();
                onChoose(tab.key);
              }}
              style={styles.target}
            >
              {({ pressed }) => (
                <View style={[styles.pill, { backgroundColor: on ? p.pill : p.fill, opacity: pressed && !on ? 0.7 : 1 }]}>
                  <Text numberOfLines={1} style={[type.subhead, styles.text, { color: on ? p.accent : p.ink2 }, on && styles.on]}>
                    {tab.label}
                    {tab.count > 0 && <Text style={styles.count}>{`  ${formatNumber(tab.count)}`}</Text>}
                  </Text>
                </View>
              )}
            </Pressable>
          );
        })}
      </ScrollView>
      <View style={[styles.hair, { backgroundColor: p.hair }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { paddingBottom: 2 },
  row: { gap: 8, paddingHorizontal: metrics.gutter },
  target: { minHeight: 44, paddingVertical: 6, justifyContent: "center" },
  // grows with large text rather than clipping it
  pill: { minHeight: 32, borderRadius: 16, paddingHorizontal: 13, paddingVertical: 4, justifyContent: "center" },
  text: { fontWeight: "500" },
  on: { fontWeight: "600" },
  count: { fontWeight: "400" },
  hair: { position: "absolute", left: 0, right: 0, bottom: 0, height: StyleSheet.hairlineWidth },
});
