import type { ReactNode } from "react";
import { Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePalette } from "../theme";

/** UIKit's tab bar content height; the floating iOS 26 bar sits on the safe area's bottom inset */
const TAB_BAR = 49;

/**
 * A quiet empty screen under a large title: one sentence, centered in the space left between the header and the tab
 * bar, and what to do next if any. A ScrollView so the large title still collapses; its content box is the full frame
 * pushed down by the header's inset, so the insets go back in as bottom padding to center it in what's visible. Only on
 * iOS: Android's header and tab bar sit outside the content, so its box is already the visible space. `inList`: a list's
 * own empty state (the list scrolls; its content grows to the frame), a plain box in it.
 */
export function Empty({ text, children, inList = false }: { text: string; children?: ReactNode; inList?: boolean }) {
  const p = usePalette();
  const header = useHeaderHeight();
  const { bottom } = useSafeAreaInsets();
  const under = Platform.OS === "ios" ? header + bottom + TAB_BAR : 0;
  if (inList) {
    return (
      <View style={[styles.box, { paddingBottom: under }]}>
        <Text style={[styles.text, { color: p.ink2 }]}>{text}</Text>
        {children}
      </View>
    );
  }
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: p.bg }}
      contentContainerStyle={[styles.box, { paddingBottom: under }]}
    >
      <Text style={[styles.text, { color: p.ink2 }]}>{text}</Text>
      {children}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  box: { flexGrow: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 32 },
  text: { fontSize: 17, lineHeight: 22, textAlign: "center" },
});
