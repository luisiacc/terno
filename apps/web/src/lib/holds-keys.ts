import { useEffect } from "react";
import { setApp } from "~/state/app";

/**
 * The mail's keys wait while a menu that isn't a context menu is open, as a context menu's do: ⌫ or a letter never trashes
 * or archives the conversation behind it, whatever in it has focus. Send later's picker and the scheduled sends' menus
 * (plan 435, Codex's code review of rating round 2): a popover is portaled out of the composer, so the composer's own
 * hold on the keys doesn't reach it.
 */
export function useHoldsKeys(open: boolean): void {
  useEffect(() => {
    if (!open) return;
    setApp({ menuOpen: true });
    return () => setApp({ menuOpen: false });
  }, [open]);
}
