import { useSyncExternalStore } from "react";

/**
 * Pro's offer (the setup's step, plan 297, and its dialog, plan 348) holds the preview beside the column from this width;
 * narrower, the preview leaves the side (the setup puts it in the column).
 */
const WIDE = "(min-width: 761px)";
const onWidth = (change: () => void) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
};
export const useWide = () => useSyncExternalStore(onWidth, () => window.matchMedia(WIDE).matches);
