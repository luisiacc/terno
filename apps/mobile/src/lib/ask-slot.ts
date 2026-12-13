/**
 * Plan 431 §1 (Neon's critique, 1): how the Ask tab stands apart from What matters and Mail. iOS 26.1 has the search
 * tab's round button at the bar's end (`role="search"`), its search field left alone; iOS 27 drops that placement once
 * the field is left alone, and has a tab of its own instead (`prominent`). Before 26.1 the search role is iOS's Search
 * item, which names the tab "Search": Ask is a tab like the others there, and on Android.
 */
export type AskSlot = { role: "search"; disableAutomaticSearchActivation: true } | { prominent: true } | Record<string, never>;

export function askSlot(os: string, version: string | number): AskSlot {
  if (os !== "ios") return {};
  const [major = 0, minor = 0] = String(version).split(".").map(Number);
  if (major >= 27) return { prominent: true };
  if (major === 26 && minor >= 1) return { role: "search", disableAutomaticSearchActivation: true };
  return {};
}
