/**
 * Plan 542: Add calendars asked for from outside Calendar (the sidebar's card), which has just been shown. It opens once
 * Calendar's own first read is in: before that, a Gmail account would read as having only a Terno calendar.
 */
import { spaceKey } from "~/lib/spaces";
import { getApp, shownSurface, useApp } from "~/state/app";
import { useCalendar } from "./state";

const listeners = new Set<() => void>();
/** Calendar's sidebar opens its list. Nothing waits for it: asked with no sidebar there, it's dropped, never opened later. */
export function onAddCalendars(open: () => void): () => void {
  listeners.add(open);
  return () => void listeners.delete(open);
}

/** A failed read opens nothing (Calendar says its own trouble); neither does another space, or Calendar left meanwhile. */
export function openAddCalendars(): void {
  const space = spaceKey(getApp());
  const here = () => shownSurface(getApp()) === "calendar" && spaceKey(getApp()) === space;
  if (!here()) return;
  const stop = () => {
    offApp();
    offRead();
  };
  const offApp = useApp.subscribe(() => {
    if (!here()) stop();
  });
  const offRead = useCalendar.subscribe((s, prev) => {
    // a read that ends brings the calendars with it, or it failed
    if (!prev.loading || s.loading) return;
    stop();
    if (s.state !== prev.state && s.state.enabled) for (const open of listeners) open();
  });
}
