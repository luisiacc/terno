import { useId } from "react";

/** An id a paint server can be named by in `url(#…)`: React's own, without the characters it wraps ids in */
export function useSvgId(): string {
  return `scene-${useId().replace(/[^\w-]/g, "")}`;
}
