import type { AskSession, AskState } from "@terno/client/ask-session";
import { useSyncExternalStore } from "react";
import { askSession } from "./ask";
import { useClient } from "../client-context";
import { useSpace } from "./space";

/**
 * Plan 380 §6: the phone's Ask conversation for a screen, its state read once a frame however fast the answer streams
 * (the perf rule: streams paint by words, batched to the frame).
 */
export function useAsk(): { session: AskSession; state: AskState } {
  // plan 382: the space's Ask (Astra's review, 2)
  const session = askSession(useClient(), useSpace().reads.accounts);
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
