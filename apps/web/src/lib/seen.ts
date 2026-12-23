import { unreachable } from "./covered";

/** Whether someone can be looking at it now: this window in front, and nothing (a page, a dialog, a menu) over it. */
export const seenNow = (el: Element): boolean => document.hasFocus() && document.visibilityState === "visible" && el.isConnected && !unreachable(el);

/** Runs `heard` on every event that can change that, until the returned function. No timer. */
export function onSeenChange(el: Element, heard: () => void): () => void {
  window.addEventListener("focus", heard);
  window.addEventListener("blur", heard);
  window.addEventListener("pageshow", heard);
  document.addEventListener("visibilitychange", heard);
  const covers = new MutationObserver(heard);
  for (let a: Element | null = el; a; a = a.parentElement) covers.observe(a, { attributes: true, attributeFilter: ["inert", "aria-hidden"] });
  return () => {
    window.removeEventListener("focus", heard);
    window.removeEventListener("blur", heard);
    window.removeEventListener("pageshow", heard);
    document.removeEventListener("visibilitychange", heard);
    covers.disconnect();
  };
}
