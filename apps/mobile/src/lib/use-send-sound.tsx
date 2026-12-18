import type { SendOutcome } from "@terno/client/send-draft";
import { createContext, useCallback, useContext, useLayoutEffect, useRef, type ReactNode } from "react";
import { uiSounds } from "../host/ui-sounds";

const SendSound = createContext<(kind: SendOutcome["kind"]) => void>(() => {});

/** Plan 490: a scheduled row can disappear before Send now resolves. Keep its preference current above navigation. */
export function SendSoundProvider({ enabled, children }: { enabled: boolean | undefined; children: ReactNode }) {
  const on = useRef(enabled);
  useLayoutEffect(() => {
    on.current = enabled;
    return () => { on.current = false; };
  }, [enabled]);
  const sound = useCallback((kind: SendOutcome["kind"]) => {
    if (on.current && (kind === "sent" || kind === "held")) uiSounds.sent();
  }, []);
  return <SendSound.Provider value={sound}>{children}</SendSound.Provider>;
}

export const useSendSound = () => useContext(SendSound);
