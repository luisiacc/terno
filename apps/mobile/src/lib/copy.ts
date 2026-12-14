import { t } from "@terno/i18n";
import { setStringAsync } from "expo-clipboard";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo } from "react-native";
import { haptic } from "./haptics";

/**
 * what's copied stays on this phone, never another device's clipboard (Universal Clipboard), and Android's preview of the
 * clipboard doesn't show it: it's mail (Astra's code review, 3)
 */
export const PRIVATE_COPY = { ios: { localOnly: true }, android: { isSensitive: true } } as const;

/**
 * Plan 436: text to the clipboard, felt and said to VoiceOver and TalkBack. Never a snack: one would replace a snack holding
 * an act's Undo (Codex's critique, 12). True when it was copied. Where nothing on screen will say it failed (a menu that
 * has closed), `failed` says it instead (Astra's code review, 12).
 */
export async function copyText(text: string, failed?: (words: string) => void): Promise<boolean> {
  let done = false;
  try {
    done = await setStringAsync(text, PRIVATE_COPY);
  } catch {
    done = false;
  }
  if (done) haptic.copied();
  if (!done && failed) failed(t("mobile.copyFailed"));
  else AccessibilityInfo.announceForAccessibility(t(done ? "mobile.copied" : "mobile.copyFailed"));
  return done;
}

/** how long "Copied" stands in a copied line's place */
export const SAID_FOR = 1500;

/**
 * A line that copies: `copy` copies, then `said` is "Copied" (or "Couldn't copy") for `SAID_FOR`, for the line to show in
 * place of its words. Nothing is said after the line has gone. `failed` says "Couldn't copy" when what was to be copied
 * couldn't be had (plan 451: the connection's details, asked of the engine).
 */
export function useCopied(): { said: string | null; copy: (text: string) => void; failed: () => void } {
  const [said, setSaid] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);
  const say = (done: boolean) => {
    if (!alive.current) return;
    setSaid(t(done ? "mobile.copied" : "mobile.copyFailed"));
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setSaid(null), SAID_FOR);
  };
  const copy = (text: string) => void copyText(text).then(say);
  const failed = () => {
    AccessibilityInfo.announceForAccessibility(t("mobile.copyFailed"));
    say(false);
  };
  return { said, copy, failed };
}
