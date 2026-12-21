import { useEffect, type RefObject } from "react";
import { getApp } from "~/state/app";
import { useCalendar, useEditing } from "./state";

/**
 * What had the focus can go with an answer, a delete or an undo, and the browser then drops the focus on the page, where
 * the keys start over. It goes to the event's card while one is open, else to the same event drawn again, else to the
 * title of the dates shown. Only for a control that's gone: a click on an empty spot is left alone.
 */
export function useKeepFocus(surface: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    let last: HTMLElement | null = null;
    let frame = 0;
    const inCalendar = (el: Element) => surface.current?.contains(el) || !!el.closest("[data-testid=calendar-inspector]");
    const onFocus = ({ target }: FocusEvent) => {
      last = target instanceof HTMLElement && inCalendar(target) ? target : null;
    };
    const settle = () => {
      if (document.activeElement !== document.body || !last || last.isConnected || getApp().menuOpen) return;
      const key = last.dataset.calendarInstance;
      const next = document.querySelector<HTMLElement>("[data-testid=calendar-inspector]")
        ?? (key ? surface.current?.querySelector<HTMLElement>(`[data-calendar-instance="${CSS.escape(key)}"]`) : null)
        ?? surface.current?.querySelector<HTMLElement>("[data-testid=calendar-range]");
      next?.focus({ preventScroll: true });
    };
    // after the change is drawn, and after the card has given the focus back where it can
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(settle); });
    };
    document.addEventListener("focusin", onFocus);
    const offs = [useEditing.subscribe(later), useCalendar.subscribe(later)];
    return () => {
      document.removeEventListener("focusin", onFocus);
      offs.forEach((off) => off());
      cancelAnimationFrame(frame);
    };
  }, [surface]);
}
