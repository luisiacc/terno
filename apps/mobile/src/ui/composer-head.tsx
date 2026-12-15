import { t } from "@terno/i18n";
import type { Ref } from "react";
import { Pressable, StyleSheet, Text, View, type HostInstance } from "react-native";
import { usePalette } from "../theme";
import { Icon } from "./icon";
import { ripple } from "./kit";
import { SendButton } from "./send-later";
import { type } from "./type";

/** the bar's side margin, a round button, Send's capsule and the title's breath beyond them */
const MARGIN = 16;
const ROUND = 40;
const CAPSULE = 4 + ROUND + ROUND + 4;
const BREATH = 10;
/** how far the title keeps from each side: centred on the sheet, clear of Close on one and Send's capsule on the other */
export const TITLE_INSET = MARGIN + CAPSULE + BREATH;

/**
 * Plan 462 §1: the composer's bar. Close, the title centred on the sheet, and one capsule holding Send later (a clock,
 * the same sheet a held Send opens) and Send (`SendButton`, unchanged: a hold is Send later, VoiceOver has it as an
 * action). Both wait while the draft is held (sending, a file coming, the AI writing).
 */
export function ComposerHead({ title, held, sending, sendLabel, sendRef, laterRef, onClose, onSend, onLater }: { title: string; held: boolean; sending: boolean; sendLabel?: string; sendRef: Ref<HostInstance>; laterRef: Ref<HostInstance>; onClose: () => void; onSend: () => void; onLater: () => void }) {
  const p = usePalette();
  return (
    <View style={styles.bar}>
      <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={t("common.close")} accessibilityState={{ disabled: held }} disabled={held} hitSlop={6} onPress={onClose} style={[styles.round, { backgroundColor: p.fill }, held && styles.dim]}>
        <Icon name="close" size={17} color={p.ink} />
      </Pressable>
      <View pointerEvents="none" style={[styles.titleBox, { left: TITLE_INSET, right: TITLE_INSET }]}>
        <Text accessibilityRole="header" numberOfLines={1} style={[type.headline, styles.title, { color: p.ink }]}>
          {title}
        </Text>
      </View>
      <View style={[styles.capsule, { backgroundColor: p.fill }]}>
        <Pressable {...ripple(p)} ref={laterRef} accessibilityRole="button" accessibilityLabel={t("sendLater.button")} accessibilityState={{ disabled: held }} disabled={held} hitSlop={4} onPress={onLater} style={[styles.round, held && styles.dim]}>
          <Icon name="later" size={18} color={p.ink} />
        </Pressable>
        <SendButton ref={sendRef} sending={sending} held={held} label={sendLabel} onSend={onSend} onLater={onLater} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: MARGIN, paddingTop: 14, paddingBottom: 8 },
  round: { width: ROUND, height: ROUND, borderRadius: ROUND / 2, alignItems: "center", justifyContent: "center" },
  titleBox: { position: "absolute", top: 14, height: ROUND + 8, justifyContent: "center" },
  title: { textAlign: "center" },
  capsule: { flexDirection: "row", alignItems: "center", height: ROUND + 8, paddingHorizontal: 4, borderRadius: (ROUND + 8) / 2 },
  dim: { opacity: 0.4 },
});
