import { mentionsAttachment } from "@terno/core";
import { t } from "@terno/i18n";
import { useEffect, useState, useSyncExternalStore, type ReactNode, type Ref } from "react";
import { Pressable, StyleSheet, Text, TextInput, View, type TextInputInstance } from "react-native";
import { spaced } from "@terno/client/dictation";
import type { WriteNow, WriteSession, WriteState, WriteStream } from "../lib/ai-write";
import { metrics, usePalette } from "../theme";
import { FadeWords } from "./fade-words";
import { Icon } from "./icon";
import { Pill, ripple } from "./kit";
import { type } from "./type";

/** what's written, a little airier than reading's body: 25 on iOS (as before), 27 on Android */
export const WRITING_LINE = type.body.lineHeight! + 3;

/** the "attached" check waits for typing to pause */
const ATTACHED_PAUSE_MS = 600;

/**
 * Plan 462 §§1–4: the message. The body as typed; in its place while the AI writes, its words let out at a reading
 * pace (`StreamingText`, the only thing drawn each frame) in the body's own type, so nothing moves when they land;
 * while dictating, what's heard as ghost text at the caret (§3). Under it: what the AI has to say (a failure with Try
 * Again, a quiet notice, the Undo), Improve's fuller email on its card (Use this, Shorter, ✕), and "It says attached
 * and nothing is" with Add files. Never a fill behind the body's text (the owner, plan 162).
 */
export function ComposerBody({ bodyRef, text, placeholder, editable, autoFocus, write, ai, now, files, ghost, undoHere, onAi, onChange, onSelection, onBlur, onUndo, onAttach }: {
  bodyRef: Ref<TextInputInstance>;
  text: string;
  placeholder: string;
  editable: boolean;
  autoFocus: boolean;
  write: WriteSession;
  ai: WriteState;
  now: WriteNow;
  /** files attached: none, and the words say there are, and it says so */
  files: number;
  /** dictation: the words committed so far stay the body; what's being heard shows at `at` (§3) */
  /** dictating: what's heard, in place of `at`…`to` (the selection as listening began) */
  ghost: { at: number; to: number; text: string } | null;
  /** the inline way back: the bar doesn't offer its Undo now (typed over, or its refinements closed: Codex's code review, 8) */
  undoHere: boolean;
  /** an AI act from here: dictation settles first (Codex's code review, 5) */
  onAi: (run: () => void) => void;
  onChange: (text: string) => void;
  onSelection: (selection: { start: number; end: number }) => void;
  onBlur: () => void;
  onUndo: () => void;
  onAttach: () => void;
}) {
  const p = usePalette();
  const streaming = ai.phase === "writing" && ai.into === "body";
  const attached = useAttachedCheck(text, files);
  return (
    <>
      {streaming ? (
        <View style={styles.streaming}>
          <StreamingText stream={write.stream} color={p.ink} />
        </View>
      ) : ghost ? (
        // listening: the body can't be typed in; the words heard so far sit at the caret, lighter until they settle
        <View accessibilityLabel={t("compose.body")} style={styles.streaming}>
          <Text style={[styles.text, { color: p.ink }]}>
            {text.slice(0, ghost.at)}
            {ghost.text ? <Text style={{ color: p.ink3 }}>{spaced(text.slice(0, ghost.at) + text.slice(ghost.to), ghost.at, ghost.text)}</Text> : text.slice(ghost.at, ghost.to)}
            {text.slice(ghost.to)}
          </Text>
        </View>
      ) : (
        <TextInput
          ref={bodyRef}
          accessibilityLabel={t("compose.body")}
          value={text}
          onChangeText={onChange}
          onSelectionChange={(e) => onSelection(e.nativeEvent.selection)}
          onBlur={onBlur}
          editable={editable}
          placeholder={placeholder}
          placeholderTextColor={p.ink3}
          multiline
          scrollEnabled={false}
          autoFocus={autoFocus}
          textAlignVertical="top"
          style={[styles.body, { color: p.ink }]}
        />
      )}
      {ai.phase === "failed" || ai.phase === "waitingBody" ? (
        <View style={[styles.card, { backgroundColor: p.aiCard }]}>
          <Text accessibilityRole="alert" style={[type.subhead, { color: p.ink2 }]}>
            {ai.problem}
          </Text>
          <View style={styles.pills}>
            {now.offered ? <Pill label={t("aiDraft.tryAgain")} onPress={() => onAi(() => void write.retry(now))} /> : null}
            <Pill label={t("replies.dismiss")} onPress={() => write.dismiss()} />
          </View>
        </View>
      ) : null}
      {ai.notice && ai.phase === "idle" ? (
        <View style={styles.line}>
          <Text style={[type.footnote, styles.grow, { color: p.ink2 }]}>{ai.notice}</Text>
          <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={t("replies.dismiss")} hitSlop={10} onPress={() => write.dismiss()}>
            <Icon name="close" size={12} color={p.ink2} />
          </Pressable>
        </View>
      ) : null}
      {ai.cutOff && ai.phase === "idle" && ai.suggestion === null ? <Text style={[type.footnote, styles.line, { color: p.ink2 }]}>{t("aiDraft.check.cutOff")}</Text> : null}
      {write.canBringBack ? (
        <View style={styles.undo}>
          <Pill icon="undo" label={t("aiDraft.undoneUndo")} onPress={() => onAi(() => void write.bringBack())} />
        </View>
      ) : undoHere ? (
        // the bar doesn't offer the way back now (typed over, or its refinements closed): it stays here
        <View style={styles.undo}>
          <Pill icon="undo" label={t("mobile.write.undo")} onPress={onUndo} />
        </View>
      ) : null}
      {ai.phase === "writing" && ai.into === "suggestion" ? (
        <Suggestion>
          <StreamingText stream={write.stream} color={p.ink} />
        </Suggestion>
      ) : ai.suggestion !== null ? (
        <Suggestion>
          <Text selectable style={[styles.text, { color: p.ink }]}>
            {ai.suggestion}
          </Text>
          <View style={styles.pills}>
            <Pressable {...ripple(p)} accessibilityRole="button" onPress={() => onAi(() => void write.useSuggestion())} style={[styles.use, { backgroundColor: p.accent }]}>
              <Text style={[styles.useText, { color: p.onAccent }]}>{t("mobile.compose.ai.use")}</Text>
            </Pressable>
            <Pill label={t("mobile.compose.ai.shorter")} onPress={() => onAi(() => void write.refine("brief", now))} disabled={!now.offered} />
            <View style={styles.grow} />
            <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={t("replies.dismiss")} hitSlop={10} onPress={() => write.dropSuggestion()} style={styles.x}>
              <Icon name="close" size={14} color={p.ink2} />
            </Pressable>
          </View>
        </Suggestion>
      ) : null}
      {attached ? (
        <View style={styles.line}>
          <Icon name="attachment" size={13} color={p.ink2} />
          <Text style={[type.footnote, { color: p.ink2 }]}>{t("beforeSend.attachment")}</Text>
          <Pressable {...ripple(p)} accessibilityRole="button" hitSlop={8} onPress={onAttach}>
            <Text style={[type.footnote, styles.link, { color: p.tab }]}>{t("beforeSend.attach")}</Text>
          </Pressable>
        </View>
      ) : null}
    </>
  );
}

/** Improve's card, on the Whisper surface (plan 181): a breath of fill, no edge */
function Suggestion({ children }: { children: ReactNode }) {
  const p = usePalette();
  return (
    <View accessibilityLabel={t("mobile.compose.ai.suggestion")} style={[styles.card, { backgroundColor: p.aiCard }]}>
      {children}
    </View>
  );
}

/**
 * The words the AI is writing, as they're let out: subscribed to the session's stream alone, so a frame draws this
 * and nothing around it (Codex 12). No live region: the composer says once that the draft is ready.
 */
export function StreamingText({ stream, color }: { stream: WriteStream; color: string }) {
  const text = useSyncExternalStore(stream.subscribe, stream.text);
  return <FadeWords text={text} color={color} style={styles.text} />;
}

/** "It says attached and nothing is": the body's own words (never the quote), read once typing pauses */
function useAttachedCheck(text: string, files: number): boolean {
  const [said, setSaid] = useState(false);
  useEffect(() => {
    if (files > 0) return setSaid(false);
    const timer = setTimeout(() => setSaid(mentionsAttachment(text)), ATTACHED_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [text, files]);
  return said && files === 0;
}

const styles = StyleSheet.create({
  body: { ...type.body, lineHeight: WRITING_LINE, paddingHorizontal: metrics.gutter, paddingTop: 12, minHeight: 160 },
  streaming: { paddingHorizontal: metrics.gutter, paddingTop: 12, minHeight: 160 },
  text: { ...type.body, lineHeight: WRITING_LINE },
  card: { marginHorizontal: metrics.gutter - 8, marginTop: 12, paddingHorizontal: 12, paddingVertical: 12, borderRadius: 16, gap: 12 },
  pills: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  line: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6, paddingHorizontal: metrics.gutter, marginTop: 10 },
  undo: { paddingHorizontal: metrics.gutter, marginTop: 10, alignItems: "flex-start" },
  grow: { flex: 1 },
  link: { fontWeight: "600" },
  use: { minHeight: 32, paddingHorizontal: 14, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  useText: { fontSize: 14, lineHeight: 18, fontWeight: "600" },
  x: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
});
