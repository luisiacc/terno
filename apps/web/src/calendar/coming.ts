// Plan 538 (from plan 535's questions): what comes into the open event card. Its room opens at once, or the card would move
// under the pointer; what's in it comes from just above.
import { useState } from "react";
import { openedByKey } from "~/lib/input-way";

/** For what mounts as it comes. `there`: the card opened with it. Brought by a key it's there at once too (plan 460). */
export function useComing(there = false): string {
  const [still] = useState(() => there || openedByKey());
  return still ? "" : "transition-[opacity,translate] duration-base ease-motion starting:-translate-y-1 starting:opacity-0";
}

/** Whether something has been in the card since it opened. */
export function useThereAtFirst(shown: boolean): boolean {
  const [there, setThere] = useState(shown);
  if (there && !shown) setThere(false);
  return there && shown;
}
