/**
 * Plan 381 §7 (Astra's review, 15): what the offline line says to VoiceOver. iOS reads no live region, so a change of its
 * state ("Offline", "Reconnecting…") is announced, once, while a screen showing it is in front; the countdown never is.
 * One announcer for every screen with the line, so moving between them says nothing again.
 */
export function connectionAnnouncer(say: (text: string) => void) {
  let said: string | null = null;
  /** `title`: the line's state now (null: no line); `visible`: a screen showing it is in front and the app is active */
  return (title: string | null, visible: boolean): void => {
    if (title === null) {
      said = null;
      return;
    }
    if (!visible || title === said) return;
    said = title;
    say(title);
  };
}
