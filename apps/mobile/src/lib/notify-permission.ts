import { useCallback, useEffect, useState } from "react";
import { AppState } from "react-native";
import { lifecycleNative, type Permission } from "../host/lifecycle-native";
import { notices } from "../host/phone-notices";

/**
 * Plan 381 §5: iOS's permission for Terno's notifications, read again each time the app comes back (it may have been
 * changed in iOS Settings meanwhile). Null until read, and where the module isn't built (nothing offers it there).
 */
export function useNotifyPermission(): { permission: Permission | null; request(): Promise<Permission | null> } {
  const [permission, setPermission] = useState<Permission | null>(null);
  useEffect(() => {
    const port = lifecycleNative();
    if (!port) return;
    let live = true;
    const read = () => void port.permission().then((p) => live && setPermission(p), () => {});
    read();
    const sub = AppState.addEventListener("change", (state) => state === "active" && read());
    return () => {
      live = false;
      sub.remove();
    };
  }, []);
  const request = useCallback(async () => {
    const port = lifecycleNative();
    if (!port) return null;
    const answer = await port.requestPermission().catch(() => null);
    if (answer) setPermission(answer);
    // what the badge should show is written again now that iOS may show it (Astra's review, 14)
    if (answer === "granted" || answer === "provisional") notices?.reapplyBadge();
    return answer;
  }, []);
  return { permission, request };
}
