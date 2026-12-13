import { createContext } from "react";

/**
 * Plan 425 (Codex code review, 8): whether the list something sits in is the one shown (a pill chosen). A frozen list's
 * parts don't render, so this is told, not drawn: the list sets it from outside its freeze, and what keeps a timer
 * under it (the connection line's countdown) hears it and stops or starts. Outside a list: always shown.
 */
export interface Sight {
  shown(): boolean;
  on(heard: () => void): () => void;
}

export const ALWAYS_SHOWN: Sight = { shown: () => true, on: () => () => {} };
export const SightContext = createContext<Sight>(ALWAYS_SHOWN);

export function listSight(): Sight & { set(shown: boolean): void } {
  let now = true;
  const listeners = new Set<() => void>();
  return {
    shown: () => now,
    on(heard) {
      listeners.add(heard);
      return () => listeners.delete(heard);
    },
    set(shown) {
      if (shown === now) return;
      now = shown;
      for (const l of listeners) l();
    },
  };
}
