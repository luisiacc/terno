import { useFocusEffect, useRouter } from "expo-router";
import { useCallback } from "react";

/**
 * A pushed page whose reason went (Ask or the AI features turned off) goes back, but only while it's in front, or once
 * it's back in front: from behind, `router.back()` would take whatever is in front instead, another tab's page or the
 * Settings sheet where the switch was turned off (plan 431, Astra's code review, 1).
 */
export function useLeaveWhen(leave: boolean): void {
  const router = useRouter();
  useFocusEffect(
    useCallback(() => {
      if (leave && router.canGoBack()) router.back();
    }, [leave, router]),
  );
}
