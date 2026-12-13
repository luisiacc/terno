import { create } from "zustand";

/** Plan 432 (the owner's pick, Claude 3): Pro's offer for Ask, a popover grown from the sidebar's Ask row. */
export const useAskOffer = create<{ open: boolean }>(() => ({ open: false }));

/** the row it grows from, when it's on screen */
export const askRow = (): HTMLElement | null => {
  const row = document.querySelector<HTMLElement>("[data-testid=open-ask]");
  return row && row.getClientRects().length > 0 ? row : null;
};

/** Opens it (or closes it, open: the row's second press, ⇧⌘K again); false where the row isn't on screen. */
export function toggleAskOffer(): boolean {
  if (useAskOffer.getState().open) {
    useAskOffer.setState({ open: false });
    return true;
  }
  if (!askRow()) return false;
  useAskOffer.setState({ open: true });
  return true;
}
