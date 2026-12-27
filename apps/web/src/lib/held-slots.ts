import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { stillGoing } from "~/lib/going";
import { useApp, type AppState } from "~/state/app";

const NONE: never[] = [];

/**
 * Plan 40 (lifted for plan 443): rows a fold hides, shown only because you're in them, stay after a mouse click in the
 * sidebar takes you elsewhere, until the pointer leaves the sidebar (or keyboard focus leaves the group), so nothing
 * moves under the pointer. `slotOf` is the hidden row where you are now, or null (nothing hidden is where you are, or
 * the fold is open): a module-level function that reads the stores, bound once with the listeners. What's held belongs
 * to its `epoch` (plan 443: the space and the fold): another one lets it go. Returns the held rows and a release (a
 * toggle on purpose lets them go).
 */
export function useHeldSlots<T>(anchorRef: RefObject<HTMLElement | null>, groupRef: RefObject<HTMLElement | null>, slotOf: (s: AppState) => T | null, epoch = ""): [T[], () => void] {
  const [state, setState] = useState<{ epoch: string; list: T[] }>({ epoch, list: NONE });
  // the epoch a hold made now belongs to (holds happen in a store listener, between renders)
  const epochNow = useRef(epoch);
  useLayoutEffect(() => {
    epochNow.current = epoch;
    // another epoch lets go for good: coming back to the last one never revives its holds (Codex code review #3)
    setState((h) => (h.epoch === epoch || !h.list.length ? h : { epoch, list: NONE }));
  }, [epoch]);
  useEffect(() => {
    const aside = anchorRef.current?.closest("aside");
    const group = groupRef.current;
    if (!aside || !group) return;
    let over = false;
    /** the hidden row you were in when a mouse click landed here; held only if that click takes you elsewhere */
    let armed: T | null = null;
    const drop = () => setState((h) => (h.list.length ? { epoch: h.epoch, list: NONE } : h));
    // captured, so it runs before the click's own handler: with a mouse or pen (a keyboard's click or a tap has no pointer resting here)
    const click = (e: MouseEvent) => {
      const type = (e as PointerEvent).pointerType;
      if (type !== "mouse" && type !== "pen") return;
      armed = slotOf(useApp.getState());
    };
    // the click's dispatch is over (the window hears it last): one that went nowhere (the row's own, the + of
    // Categories) holds nothing; one whose place is still on its way (plan 581) holds as it comes, or
    // as a key brings it at once. A key or a press disarms too, in case a handler stopped the click on its way up
    const disarm = () => void (stillGoing() || (armed = null));
    // the click navigated (inside its handler, or as its list came): the hold joins that render
    const unsubscribe = useApp.subscribe((s) => {
      if (armed === null || slotOf(s) === armed) return;
      const left = armed;
      armed = null;
      setState((h) => {
        const list = h.epoch === epochNow.current ? h.list : NONE;
        return { epoch: epochNow.current, list: list.includes(left) ? list : [...list, left] };
      });
    });
    const enter = (e: PointerEvent) => (over = e.pointerType !== "touch");
    // the pointer left, or something covered the sidebar (a dialog): they go, except under keyboard focus (then on blur);
    // a row a click focused isn't the keyboard's (plan 443: a click on another account of the group kept the hold)
    const leave = () => {
      over = false;
      // (gone before the place it picked came: nothing is under it to keep still)
      armed = null;
      const active = document.activeElement;
      if (!active || !group.contains(active) || !active.matches(":focus-visible")) drop();
    };
    const blur = (e: FocusEvent) => {
      if (!over && !group.contains(e.relatedTarget as Node | null)) drop();
    };
    aside.addEventListener("click", click, true);
    window.addEventListener("click", disarm);
    window.addEventListener("keydown", disarm, true);
    window.addEventListener("pointerdown", disarm, true);
    aside.addEventListener("pointerenter", enter);
    aside.addEventListener("pointerleave", leave);
    group.addEventListener("focusout", blur);
    return () => {
      unsubscribe();
      aside.removeEventListener("click", click, true);
      window.removeEventListener("click", disarm);
      window.removeEventListener("keydown", disarm, true);
      window.removeEventListener("pointerdown", disarm, true);
      aside.removeEventListener("pointerenter", enter);
      aside.removeEventListener("pointerleave", leave);
      group.removeEventListener("focusout", blur);
    };
  }, [anchorRef, groupRef, slotOf]);
  const release = () => setState((h) => (h.list.length ? { epoch: h.epoch, list: NONE } : h));
  return [state.epoch === epoch ? state.list : NONE, release];
}
