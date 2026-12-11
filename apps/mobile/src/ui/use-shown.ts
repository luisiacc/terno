import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { AppState } from "react-native";

/** this screen is in front and the app on the screen (the connection line's countdown, plan 396's reel) */
export function useShown(): boolean {
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(() => AppState.currentState === "active");
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => setActive(state === "active"));
    return () => sub.remove();
  }, []);
  return focused && active;
}
