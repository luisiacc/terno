import { WRITE_TONES, type WriteTone } from "@terno/client/ai-write";
import { WRITING_ONE_OFF_MAX } from "@terno/core";
import { t } from "@terno/i18n";
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { FadeIn, useAnimatedKeyboard, useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { metrics, usePalette } from "../theme";
import { Icon } from "./icon";
import { type } from "./type";
import { ripple, showsPressed } from "./kit";
import { sheetBottom } from "./sheet-inset";
import { useReduceMotion } from "./reduce-motion";

/**
 * Plan 380 §5 (design 14): Write with AI's sheet, drawn over the composer inside its own sheet (never a second modal over
 * it: Neon's review, 4), anchored to the keyboard. What to say, a tone (Brief, Warm, Formal: none is the user's own
 * voice), and Write. Tapping outside, ✕ or Android's Back (the composer's Modal hears it and asks here first) closes it;
 * what was typed is kept for the next opening of this composer. Plan 400 (Astra's review 16): it's never taller than the
 * page above the keyboard; with large text or in landscape what to say scrolls between its title and Write, which stay.
 */
export function WriteSheet({ reply, words, said, tone, onSaid, onTone, onWrite, onClose }: { reply: boolean; words: boolean; said: string; tone: WriteTone | null; onSaid: (said: string) => void; onTone: (tone: WriteTone | null) => void; onWrite: () => void; onClose: () => void }) {
  const p = usePalette();
  const reduced = useReduceMotion();
  const keyboard = useAnimatedKeyboard();
  const insets = useSafeAreaInsets();
  const os = Platform.OS;
  const lifted = useAnimatedStyle(() => ({ paddingBottom: sheetBottom(os, keyboard.height.value, insets.bottom) }));
  // a reply can be written from the conversation alone; a new message needs something to say, or its own words (a tone alone rewrites them)
  const can = reply || words || said.trim().length > 0;
  return (
    <View style={[StyleSheet.absoluteFill, styles.over]}>
      <Pressable accessibilityRole="button" accessibilityLabel={t("common.close")} onPress={onClose} style={[StyleSheet.absoluteFill, { backgroundColor: p.scrim }]} />
      <Animated.View entering={reduced ? undefined : FadeIn.duration(100)} accessibilityViewIsModal style={[styles.sheet, { backgroundColor: p.cell }, lifted]}>
        <View style={styles.head}>
          <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={t("common.close")} hitSlop={6} onPress={onClose} style={[styles.round, { backgroundColor: p.fill }]}>
            <Icon name="close" size={17} color={p.ink} />
          </Pressable>
          <Text accessibilityRole="header" numberOfLines={1} style={[type.headline, styles.title, { color: p.ink }]}>
            {t("aiDraft.button")}
          </Text>
          <View style={styles.round} />
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" style={styles.scroll}>
          <TextInput
            accessibilityLabel={t("mobile.write.placeholder")}
            value={said}
            onChangeText={onSaid}
            placeholder={t("mobile.write.placeholder")}
            placeholderTextColor={p.ink3}
            maxLength={WRITING_ONE_OFF_MAX}
            multiline
            autoFocus
            textAlignVertical="top"
            style={[styles.prompt, { backgroundColor: p.fill, color: p.ink }]}
          />
          <Text style={[type.footnote, styles.hint, { color: p.ink2 }]}>{t(reply ? "mobile.write.hintReply" : "mobile.write.hintNew")}</Text>
        </ScrollView>
        <View style={styles.bar}>
          <View accessibilityRole="radiogroup" accessibilityLabel={t("mobile.write.tones")} style={styles.tones}>
            {WRITE_TONES.map((each) => {
              const on = tone === each;
              return (
                <Pressable
                  {...ripple(p)}
                  key={each}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  // the chosen one again: none, the user's own voice
                  onPress={() => onTone(on ? null : each)}
                  style={({ pressed }) => [styles.tone, { backgroundColor: on ? `${p.accent}${TONE_ON}` : showsPressed(pressed) ? p.hair : p.fill }]}
                >
                  <Text style={[styles.toneText, { color: on ? p.accent : p.inkRead }, on && styles.toneOn]}>{t(`mobile.write.tone.${each}`)}</Text>
                </Pressable>
              );
            })}
          </View>
          <Pressable {...ripple(p)} accessibilityRole="button" accessibilityState={{ disabled: !can }} disabled={!can} onPress={onWrite} style={[styles.go, { backgroundColor: p.accent }, !can && styles.dim]}>
            <Icon name="pen" size={14} color={p.onAccent} />
            <Text style={[styles.goText, { color: p.onAccent }]}>{t("aiDraft.submit")}</Text>
          </Pressable>
        </View>
      </Animated.View>
    </View>
  );
}

/** a chosen tone: the accent at about 13 % (kit.css .tone.on) */
const TONE_ON = "21";

const styles = StyleSheet.create({
  // the sheet at the page's foot, shrinking to what's left above the keyboard (a breath of the scrim kept at the top)
  over: { justifyContent: "flex-end", paddingTop: 24 },
  sheet: { flexShrink: 1, borderTopLeftRadius: 22, borderTopRightRadius: 22 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingTop: 10, paddingBottom: 6 },
  round: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  title: { flex: 1, textAlign: "center" },
  prompt: { marginHorizontal: 16, minHeight: 92, maxHeight: 180, borderRadius: 22, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14, fontSize: 17, lineHeight: 23, letterSpacing: -0.35 },
  hint: { paddingHorizontal: metrics.gutter, paddingTop: 9 },
  bar: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 16, paddingVertical: 12 },
  // large text: the tones wrap rather than push Write off the sheet
  tones: { flexDirection: "row", flexWrap: "wrap", gap: 6, flexShrink: 1 },
  tone: { height: 38, paddingHorizontal: 13, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  toneText: { fontSize: 14, fontWeight: "500" },
  toneOn: { fontWeight: "600" },
  go: { marginLeft: "auto", flexDirection: "row", alignItems: "center", gap: 6, height: 38, paddingHorizontal: 16, borderRadius: 19 },
  goText: { fontSize: 15, fontWeight: "600" },
  dim: { opacity: 0.4 },
});
