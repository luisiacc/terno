import type { OneButton } from "@terno/client/one-button";
import { t } from "@terno/i18n";
import type { Ref } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View, type HostInstance } from "react-native";
import type { DictationSession } from "@terno/client/dictation";
import { usePalette } from "../theme";
import { AiMark } from "./ai-mark";
import { DictationWave } from "./dictation-wave";
import { Icon, type IconName } from "./icon";
import { Pill, ripple, showsPressed } from "./kit";
import { useReduceMotion } from "./reduce-motion";
import { type } from "./type";

/** what the bar shows, one at a time (plan 462 §§1–3) */
export type ToolsMode =
  /** the tools, and the AI button where it's offered */
  | { kind: "tools"; button: OneButton | null }
  /** the AI reading or writing: only Stop */
  | { kind: "busy"; reading: boolean }
  /** it just wrote: the ways to change it, until the body is typed in or ✕ */
  | { kind: "refine" }
  /** it just filled gaps: the way back, and Fill again while gaps are left */
  | { kind: "filled"; again: boolean }
  /** a snippet just went in: its Undo, for a moment */
  | { kind: "snippet"; name: string }
  | { kind: "listening"; phase: "starting" | "listening" | "finishing"; subscribe: DictationSession["subscribeLevel"] };

export interface ToolsActs {
  attach: () => void;
  photos: () => void;
  snippets: () => void;
  /** null: no on-device dictation here (§3) */
  mic: (() => void) | null;
  press: () => void;
  stop: () => void;
  undo: () => void;
  refine: (tone: "brief" | "warm" | "formal") => void;
  fillAgain: () => void;
  /** ✕ on the refinements: back to the tools */
  close: () => void;
  undoSnippet: () => void;
  stopListening: () => void;
}

const LABELS = { draftReply: "mobile.compose.ai.draftReply", writeIt: "mobile.compose.ai.writeIt", fillIn: "mobile.compose.ai.fillIn", improve: "mobile.compose.ai.improve" } as const;

/**
 * Plan 462: the bar riding on the keyboard (`KeyboardBar`), at the page's foot when it's down. The tools (Attach,
 * Photos, Snippets, the mic) are icons, named; the one AI button on the right says what a tap will do. While the AI
 * works the bar is Stop; once it has written, the bar is the ways to change it.
 */
export function ComposerTools({ mode, disabled, acts, aiRef }: { mode: ToolsMode; disabled: boolean; acts: ToolsActs; aiRef?: Ref<HostInstance> }) {
  const p = usePalette();
  switch (mode.kind) {
    case "busy":
      return (
        <View accessibilityLiveRegion="polite" style={styles.row}>
          <ActivityIndicator size="small" />
          <Text style={[type.subhead, styles.grow, { color: p.ink2 }]}>{t(mode.reading ? "aiDraft.reading" : "mobile.write.writing")}</Text>
          <Pill label={t("replies.stop")} onPress={acts.stop} />
        </View>
      );
    case "refine":
    case "filled":
      return (
        <View style={styles.row}>
          <Round icon="undo" label={t("mobile.compose.ai.undo")} onPress={acts.undo} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.pills} style={styles.grow}>
            {mode.kind === "refine" ? (
              <>
                <Pill label={t("mobile.compose.ai.shorter")} onPress={() => acts.refine("brief")} />
                <Pill label={t("mobile.compose.ai.warmer")} onPress={() => acts.refine("warm")} />
                <Pill label={t("mobile.compose.ai.formal")} onPress={() => acts.refine("formal")} />
              </>
            ) : mode.again ? (
              <Pill label={t("aiDraft.fillAgain")} onPress={acts.fillAgain} />
            ) : null}
          </ScrollView>
          <Round icon="close" label={t("mobile.compose.ai.done")} onPress={acts.close} />
        </View>
      );
    case "snippet":
      return (
        <View style={styles.row}>
          <Pill icon="undo" label={t("mobile.compose.snippetUndo", { name: mode.name })} disabled={disabled} onPress={acts.undoSnippet} />
        </View>
      );
    case "listening":
      return <Listening mode={mode} onPress={acts.stopListening} />;
    case "tools":
      return (
        <View style={styles.row}>
          <Round icon="attachment" label={t("mobile.compose.attach")} onPress={acts.attach} disabled={disabled} />
          <Round icon="photo" label={t("mobile.compose.photoLibrary")} onPress={acts.photos} disabled={disabled} />
          <Round icon="snippet" label={t("settings.tab.snippets")} onPress={acts.snippets} disabled={disabled} />
          {acts.mic ? <Round icon="mic" label={t("mobile.compose.dictate")} onPress={acts.mic} disabled={disabled} /> : null}
          <View style={styles.grow} />
          {mode.button ? (
            <Pressable
              {...ripple(p)}
              ref={aiRef}
              accessibilityRole="button"
              accessibilityState={{ disabled }}
              disabled={disabled}
              onPress={acts.press}
              hitSlop={4}
              style={({ pressed }) => [styles.ai, { borderColor: p.hair, backgroundColor: showsPressed(pressed) ? p.fill : p.cell }, disabled && styles.dim]}
            >
              <AiMark size={16} color={p.ai} />
              <Text style={[styles.aiText, { color: p.ink }]}>{t(LABELS[mode.button.label])}</Text>
            </Pressable>
          ) : null}
        </View>
      );
  }
}

/** an icon-only tool, its glyph muted until pressed */
function Round({ icon, label, onPress, disabled = false }: { icon: IconName; label: string; onPress: () => void; disabled?: boolean }) {
  const p = usePalette();
  return (
    <Pressable {...ripple(p, "icon")} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} hitSlop={4} onPress={onPress} style={({ pressed }) => [styles.round, showsPressed(pressed) && { backgroundColor: p.fill }, disabled && styles.dim]}>
      <Icon name={icon} size={19} color={p.ink2} />
    </Pressable>
  );
}

const STATUS = {
  starting: "mobile.compose.dictate.starting",
  listening: "mobile.compose.dictate.listening",
  finishing: "mobile.compose.dictate.finishing",
} as const;

function Listening({ mode, onPress }: { mode: Extract<ToolsMode, { kind: "listening" }>; onPress: () => void }) {
  const p = usePalette();
  const reduced = useReduceMotion();
  const finishing = mode.phase === "finishing";
  return (
    <View style={styles.row}>
      <Pressable
        {...ripple(p, "icon")}
        accessibilityRole="button"
        accessibilityLabel={t("mobile.compose.dictate.stop")}
        accessibilityState={{ disabled: finishing }}
        disabled={finishing}
        hitSlop={5}
        onPress={onPress}
        style={({ pressed }) => [styles.round, { backgroundColor: p.accent }, (finishing || showsPressed(pressed)) && styles.dim]}
      >
        <Icon name="mic" size={18} color={p.onAccent} />
      </Pressable>
      {mode.phase === "listening" && !reduced ? (
        <DictationWave subscribe={mode.subscribe} />
      ) : (
        <Text accessibilityLiveRegion="polite" numberOfLines={1} style={[type.subhead, styles.grow, { color: p.ink2 }]}>
          {t(STATUS[mode.phase])}
        </Text>
      )}
      <Pill label={t("mobile.compose.ai.done")} disabled={finishing} onPress={onPress} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flex: 1, flexDirection: "row", alignItems: "center", gap: 6 },
  grow: { flex: 1 },
  pills: { flexDirection: "row", alignItems: "center", gap: 8, paddingRight: 8 },
  round: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  ai: { flexDirection: "row", alignItems: "center", gap: 7, height: 36, paddingHorizontal: 14, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth },
  aiText: { fontSize: 15, fontWeight: "600" },
  dim: { opacity: 0.4 },
});
