/**
 * Plan 432: focus that had nowhere left to go in the sidebar's bottom (a card dismissed, Pro's offer closed with its
 * opener gone) lands on the footer's first control: Ask, or the Settings gear where Ask isn't shown.
 */
export function focusFooter(): void {
  (document.querySelector<HTMLElement>("[data-testid=open-ask]") ?? document.querySelector<HTMLElement>("[data-testid=open-settings]"))?.focus();
}
