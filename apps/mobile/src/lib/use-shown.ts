import { NavigationContext } from "expo-router/react-navigation";
import { useContext, useEffect, useState } from "react";
import { AppState } from "react-native";

/**
 * This screen is in front (its tab chosen, nothing pushed over it) and the app on the screen: the connection line's
 * countdown, plan 398's reel; plan 425's lists and watches, which note changes instead of asking while it isn't. Outside
 * a screen (the menu sheet's card at the root) only the app's state counts.
 */
export function useShown(): boolean {
  const navigation = useContext(NavigationContext);
  const [focused, setFocused] = useState(() => navigation?.isFocused() ?? true);
  const [active, setActive] = useState(() => AppState.currentState === "active");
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
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => setActive(state === "active"));
    return () => sub.remove();
  }, []);
  return focused && active;
}
