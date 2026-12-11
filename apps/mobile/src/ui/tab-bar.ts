import { useFocusEffect } from "expo-router";
import { useCallback, useSyncExternalStore } from "react";

/**
 * Plan 397 §3: a screen with its own bottom toolbar (the reader) puts the tab bar away while it's shown, with the
 * system's own motion (`UITabBarController.setTabBarHidden(_:animated:)`), as a detail view does in iOS's apps: the
 * floating tab bar covered the toolbar. Counted, so a reader over a reader keeps it away.
 */
let hiders = 0;
const listeners = new Set<() => void>();
const publish = () => {
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const useTabBarHidden = (): boolean => useSyncExternalStore(subscribe, () => hiders > 0);

/** While the screen calling it is focused (`active`), the tab bar is away */
export function useHidesTabBar(active = true): void {
  useFocusEffect(
    useCallback(() => {
      if (!active) return;
      hiders++;
      publish();
      return () => {
        hiders--;
        publish();
      };
    }, [active]),
  );
}
