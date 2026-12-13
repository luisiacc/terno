import { NavigationContext } from "expo-router/react-navigation";
import { useContext, useEffect, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";

/**
 * This screen is in front (its tab chosen, nothing pushed over it) and the app on the screen: the connection line's
 * countdown, plan 398's reel; plan 425's lists and watches, which note changes instead of asking while it isn't. Outside
 * a screen (the menu sheet's card at the root) only the app's state counts. The app's state is read again as it's
 * subscribed, so a return to the front between a screen's first draw and its subscription isn't missed (Codex code
 * review, 6).
 */
const appActive = () => AppState.currentState === "active";
const onAppState = (heard: () => void) => {
  const sub = AppState.addEventListener("change", heard);
  return () => sub.remove();
};

export function useShown(): boolean {
  const navigation = useContext(NavigationContext);
  const [focused, setFocused] = useState(() => navigation?.isFocused() ?? true);
  useEffect(() => {
    if (!navigation) return;
    setFocused(navigation.isFocused());
    const offFocus = navigation.addListener("focus", () => setFocused(true));
    const offBlur = navigation.addListener("blur", () => setFocused(false));
    return () => {
      offFocus();
      offBlur();
    };
  }, [navigation]);
  const active = useSyncExternalStore(onAppState, appActive);
  return focused && active;
}
