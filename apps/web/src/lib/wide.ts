import { useSyncExternalStore } from "react";

/** Whether a media query holds, kept as the window changes. */
const mediaHook = (condition: string) => {
  const onChange = (change: () => void) => {
    const query = window.matchMedia(condition);
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  };
  return () => useSyncExternalStore(onChange, () => window.matchMedia(condition).matches);
};

/**
 * Pro's offer (the setup's step, plan 297, and its dialog, plan 348) holds the preview beside the column from this width;
 * narrower, the preview leaves the side (the setup puts it in the column). Its CSS twin is `max-[761px]:` (width < 761),
 * so the layout and this agree at every width, 760.5 included (the Codex code review #5).
 */
export const useWide = mediaHook("(min-width: 761px)");

/** Plan 541: setup's first step has its picture under its words from this height (a MacBook Air's window has it). */
export const useTall = mediaHook("(min-height: 640px)");
