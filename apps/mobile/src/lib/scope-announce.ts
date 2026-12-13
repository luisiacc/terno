import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

/**
 * Plan 429: VoiceOver hears the Inbox's new scope once a pick in the Mail menu has taken: after the menu has closed and
 * the scope has settled, in the words the title shows (a choice may resolve to another: All accounts with an account
 * kept out of it), and nothing when it didn't change (Astra's plan 429 code review, 1, 2). `picked` marks a pick from the
 * scope it left; `settled`, given the scope as committed with the menu shut, says what to speak, once.
 */
export function scopeAnnouncer() {
  let from: string | null = null;
  return {
    picked(key: string) {
      from = key;
    },
    settled(key: string, words: string): string | null {
      if (from === null) return null;
      const said = from !== key ? words : null;
      from = null;
      return said;
    },
  };
}

/** the screen's announcer: `picked` from the menu's row, spoken after the commit that shut the menu on the new scope */
export function useScopeAnnouncer(key: string, words: string, menuOpen: boolean) {
  const [announcer] = useState(scopeAnnouncer);
  useEffect(() => {
    if (menuOpen) return;
    const said = announcer.settled(key, words);
    // queued, so the focus the closing menu hands back doesn't cut it off
    if (said) AccessibilityInfo.announceForAccessibilityWithOptions(said, { queue: true });
  }, [announcer, key, words, menuOpen]);
  return announcer;
}
