import { useLayoutEffect, useState, type DependencyList, type RefObject } from "react";

export interface StripRoom {
  /** the strip's own width */
  available: number;
  /** each child's width in the strip's hidden copy, in order */
  widths: number[];
}

/**
 * What a one-row strip has room for (Lumen's filter chips, List's Inbox pills, plan 576): the strip's width and its hidden
 * copy's children's, each observed (no polling), read again when `deps` change what the copy holds. `fitStrip` decides
 * from these what shows and what goes behind More. The same object while nothing moved.
 */
export function useStripRoom(strip: RefObject<HTMLElement | null>, mirror: RefObject<HTMLElement | null>, deps: DependencyList): StripRoom {
  const [room, setRoom] = useState<StripRoom>({ available: Infinity, widths: [] });
  useLayoutEffect(() => {
    const s = strip.current;
    const m = mirror.current;
    if (!s || !m) return;
    const read = () => {
      const widths = [...m.children].map((el) => (el as HTMLElement).offsetWidth);
      const available = s.clientWidth;
      setRoom((p) => (p.available === available && p.widths.join() === widths.join() ? p : { available, widths }));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(s);
    for (const el of m.children) ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the caller names what changes the copy
  }, deps);
  return room;
}
