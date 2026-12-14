import { createContext } from "react"
import { isQuiet } from "./ui-feedback"

/**
 * Plan 460: whether the event that opened a menu, popover or select was the keyboard's: a key (an arrow on its trigger or its row), the
 * click a key makes (Enter or Space: a click with no pointer detail), or the right-click the app dispatches for ⇧F10.
 */
export function keyboardOpened(event: Event | undefined): boolean {
  if (!event) return false
  if (isQuiet(event) || event.type === "keydown") return true
  return event.type === "click" && (event as MouseEvent).detail === 0
}

/**
 * Plan 460: a menu (or submenu), popover or select the keyboard opened is there at once and gone at once. Its root reads
 * the way it opened and keeps it until it opens again (a keyed one closed by a click doesn't fade either); its content
 * reads this, unless its caller says (one the app opens itself, from a shortcut, never tells its root).
 */
export const StillPopup = createContext(false)
