/**
 * How far a sheet at the foot of a full-screen modal's page lifts its content (Write with AI's). On iOS the page reaches
 * the screen's foot, so the sheet clears the keyboard or the home indicator, whichever is taller. On Android `ModalPage`
 * already ends above the navigation bar, and the keyboard's height leaves that bar out, so only the keyboard is left to
 * clear: the bar's inset counted again floated the sheet a bar's height up (Astra's review of plan 384, 7).
 */
export function sheetBottom(os: string, keyboard: number, bottomInset: number): number {
  "worklet";
  return os === "android" ? keyboard : Math.max(keyboard, bottomInset);
}
