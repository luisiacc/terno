/**
 * Plan 542: Add calendars asked for from outside Calendar (the sidebar's card), which has just been shown. It opens once
 * the calendars have been read: before that, a Gmail account would read as having only a Terno calendar.
 */
import { spaceKey } from "~/lib/spaces";
import { client } from "~/rpc/connection";
import { getApp, shownSurface, useApp } from "~/state/app";
import { calendar } from "./state";

const listeners = new Set<() => void>();
/** Calendar's sidebar opens its list. Nothing waits for it: asked with no sidebar there, it's dropped, never opened later. */
export function onAddCalendars(open: () => void): () => void {
  listeners.add(open);
  return () => void listeners.delete(open);
}

/** A failed read opens nothing (Calendar says its own trouble); neither does another space, or Calendar left meanwhile. */
export async function openAddCalendars(): Promise<void> {
  const space = spaceKey(getApp());
  const here = () => shownSurface(getApp()) === "calendar" && spaceKey(getApp()) === space;
  let left = !here();
  const stop = useApp.subscribe(() => {
    if (!here()) left = true;
  });
  try {
    const state = await client.call("calendar.state", {});
    if (left || !state.enabled) return;
    calendar.take(state);
    for (const open of listeners) open();
  } catch {
    // Calendar's own read says it
  } finally {
    stop();
  }
}
