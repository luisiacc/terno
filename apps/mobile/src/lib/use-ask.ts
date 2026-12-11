import type { AskSession, AskState } from "@terno/client/ask-session";
import { useSyncExternalStore } from "react";
import { askSession } from "./ask";
import { useClient } from "../client-context";

/**
 * Plan 380 §6: the phone's Ask conversation for a screen, its state read once a frame however fast the answer streams
 * (the perf rule: streams paint by words, batched to the frame).
 */
export function useAsk(): { session: AskSession; state: AskState } {
  const session = askSession(useClient());
  const state = useSyncExternalStore(
    (changed) => {
      let frame: number | null = null;
      const off = session.subscribe(() => {
        frame ??= requestAnimationFrame(() => {
          frame = null;
          changed();
        });
      });
      return () => {
        off();
        if (frame !== null) cancelAnimationFrame(frame);
      };
    },
    session.state,
  );
  return { session, state };
}
