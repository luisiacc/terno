import { useEffect, useState } from "react";

/**
 * Plan 425: a value once it has held still for `ms` (Search's words while typing): one ask for a word typed, not one per
 * key. Emptied, it's empty at once (nothing to wait for). One timer while the value moves; none once it's settled.
 */
export function useSettled<T>(value: T, ms: number, empty?: T): T {
  const [settled, setSettled] = useState(value);
  const now = empty !== undefined && value === empty;
  useEffect(() => {
    // emptied: the next words start from nothing, never from the last ones
    if (now) return setSettled(value);
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms, now]);
  return now ? value : settled;
}
