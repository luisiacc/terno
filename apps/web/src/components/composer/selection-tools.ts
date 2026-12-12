import type { Selection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useFormatBar } from "./controller";
import type { linkAt } from "./editor";

type Target = { selection: Selection; link: ReturnType<typeof linkAt> };

/** Position from the two ends only. Reading a whole DOM range can lay out thousands of skipped lines. */
function place(view: EditorView, bar: HTMLElement) {
  const wrap = bar.parentElement!;
  const box = wrap.getBoundingClientRect();
  const scroll = wrap.closest<HTMLElement>("[data-draft-scroll], [data-reader-scroller]");
  const bounds = scroll?.getBoundingClientRect();
  const foot = wrap.closest("form")?.querySelector("[data-draft-foot]")?.getBoundingClientRect();
  const top = Math.max(0, box.top, (bounds?.top ?? 0) + (scroll ? parseFloat(getComputedStyle(scroll).scrollPaddingTop) || 0 : 0));
  const bottom = Math.min(innerHeight, bounds?.bottom ?? Infinity, foot?.top ?? Infinity);
  const { from, to, head } = view.state.selection;
  const start = view.coordsAtPos(from, 1);
  const end = view.coordsAtPos(to, -1);
  const visible = (r: typeof start) => r.bottom > top && r.top < bottom;
  const first = visible(start), last = visible(end);
  const gap = 8;
  const edge = !last || (first && head === from) ? start : end;
  function position(height: number) {
    if (first && start.top - height - gap >= top) return start.top - height - gap;
    if (last && end.bottom + gap + height <= bottom) return end.bottom + gap;
    // A long selection can fill the pane. Stay beside the visible end.
    return edge.top - height - gap >= top ? edge.top - height - gap : edge.bottom + gap;
  }
  // A short pane may fit a single scrollable row on one side but not two wrapped rows.
  bar.removeAttribute("data-compact");
  let height = bar.offsetHeight;
  let anchorY = position(height);
  if (anchorY + height > bottom) {
    bar.setAttribute("data-compact", "");
    height = bar.offsetHeight;
    anchorY = position(height);
  }
  const width = bar.offsetWidth;
  if ((!first && !last) || anchorY < top || anchorY + height > bottom) {
    bar.style.visibility = "hidden";
    return;
  }
  const middle = first && last ? (start.left + end.left) / 2 : first ? start.left : end.left;
  bar.style.left = Math.max(4, Math.min(middle - box.left - width / 2, box.width - width - 4)) + "px";
  bar.style.top = anchorY - box.top + "px";
  bar.style.visibility = "visible";
}

/** The editor publishes at most once per frame. A pointer drag can finish without another transaction. */
export function useSelectionTools(viewRef: RefObject<EditorView | null>, wrapRef: RefObject<HTMLElement | null>, refresh: RefObject<() => void>, draftKey: string) {
  const bar = useRef<HTMLDivElement>(null);
  const dismissed = useRef<Selection | null>(null);
  const dragging = useRef(false);
  const [target, setTarget] = useState<Target | null>(null);

  const menuOpen = () => !!bar.current?.querySelector('[aria-expanded="true"]');

  function update(view: EditorView, link: Target["link"], selectedText: boolean) {
    const selection = view.state.selection;
    if (dismissed.current && !dismissed.current.eq(selection)) dismissed.current = null;
    const selected = selectedText && !useFormatBar.getState().shown;
    // The size menu is portaled, so its trigger owns focus until the menu closes.
    const show = selected && !dismissed.current && !dragging.current && view.editable && !view.composing &&
      (view.hasFocus() || bar.current?.contains(document.activeElement) || menuOpen());
    setTarget((prev) => !show ? null : prev?.selection === selection && prev.link?.href === link?.href ? prev : { selection, link });
    if (show && bar.current) place(view, bar.current);
    return selected;
  }

  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const wrap = wrapRef.current!;
    const sync = () => refresh.current();
    const release = () => {
      dragging.current = false;
      document.removeEventListener("pointerup", release, true);
      document.removeEventListener("pointercancel", release, true);
      sync();
    };
    const start = (event: PointerEvent) => {
      if (event.button !== 0) return;
      dragging.current = true;
      document.addEventListener("pointerup", release, true);
      document.addEventListener("pointercancel", release, true);
      if (bar.current) setTarget(null);
    };
    // Native text drag cancels the pointer before the user has dropped the selection.
    const drag = () => {
      document.removeEventListener("pointercancel", release, true);
      document.removeEventListener("pointerup", release, true);
      dragging.current = true;
      setTarget(null);
    };
    const key = (event: KeyboardEvent) => {
      if (!bar.current || bar.current.style.visibility === "hidden" || event.isComposing || menuOpen()) return;
      if (event.key === "Escape") {
        dismissed.current = view.state.selection;
        setTarget(null);
        view.focus();
      } else if (event.altKey && event.key === "F10") {
        bar.current.querySelector("button")?.focus({ preventScroll: true });
      } else return;
      event.preventDefault();
      event.stopPropagation();
    };
    view.dom.addEventListener("pointerdown", start);
    view.dom.addEventListener("dragstart", drag);
    view.dom.addEventListener("dragend", release);
    wrap.addEventListener("keydown", key, true);
    for (const name of ["focusin", "focusout", "compositionstart", "compositionend"]) wrap.addEventListener(name, sync);
    return () => {
      view.dom.removeEventListener("pointerdown", start);
      view.dom.removeEventListener("dragstart", drag);
      view.dom.removeEventListener("dragend", release);
      wrap.removeEventListener("keydown", key, true);
      for (const name of ["focusin", "focusout", "compositionstart", "compositionend"]) wrap.removeEventListener(name, sync);
      document.removeEventListener("pointerup", release, true);
      document.removeEventListener("pointercancel", release, true);
      dragging.current = false;
      dismissed.current = null;
    };
  }, [draftKey, viewRef, wrapRef, refresh]);

  useLayoutEffect(() => {
    const el = bar.current, view = viewRef.current;
    if (!target || !el || !view) return;
    place(view, el);
    const sync = () => refresh.current();
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    observer.observe(el.parentElement!);
    const pane = el.closest("[data-draft-scroll], [data-reader-scroller]");
    if (pane) observer.observe(pane);
    const foot = el.closest("form")?.querySelector("[data-draft-foot]");
    if (foot) observer.observe(foot);
    const unsubscribe = useFormatBar.subscribe(({ shown }) => {
      if (!shown) return;
      if (el.contains(document.activeElement)) view.focus();
      setTarget(null);
    });
    document.addEventListener("scroll", sync, true);
    return () => {
      unsubscribe();
      document.removeEventListener("scroll", sync, true);
      observer.disconnect();
    };
  }, [target, viewRef, refresh]);
  return { update, target, bar };
}
