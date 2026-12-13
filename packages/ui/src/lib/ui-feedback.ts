/**
 * Plan 444: moments a component knows and the app may answer (a context menu opened by the pointer). One listener,
 * set by the app while it wants them (interface sounds); the components know nothing of what it does.
 */
export type UiFeedback = "menu"

let listener: ((kind: UiFeedback) => void) | null = null

export function setUiFeedback(fn: ((kind: UiFeedback) => void) | null): void {
  listener = fn
}

const quiet = new WeakSet<Event>()

/** an event the app dispatches for the keyboard (⇧F10 opening a menu): what it opens makes no sound */
export function quietly<E extends Event>(event: E): E {
  quiet.add(event)
  return event
}

export function isQuiet(event: Event | undefined): boolean {
  return event !== undefined && quiet.has(event)
}

export function uiFeedback(kind: UiFeedback): void {
  try {
    listener?.(kind)
  } catch {
    // (feedback is a nicety; it never breaks what the component was doing)
  }
}
