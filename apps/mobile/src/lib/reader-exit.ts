/**
 * Plan 436 (Astra's code review, 1): the reader's one way out, shared by its Back (the person's) and an act that took the
 * conversation away (archived, deleted: the app's own). Once, only while the reader is in front, so a second press, or an
 * act answering after Back, never takes the screen under it too; back to Mail when nothing is under it (a deep link).
 * Only Back by hand is felt and heard (plan 437).
 */
export interface ReaderNav {
  focused(): boolean;
  canGoBack(): boolean;
  back(): void;
  home(): void;
  /** the person's own Back, felt and heard */
  felt(): void;
}

export function readerExit(nav: ReaderNav): (byHand: boolean) => void {
  let gone = false;
  return (byHand) => {
    if (gone || !nav.focused()) return;
    gone = true;
    if (!nav.canGoBack()) return nav.home();
    if (byHand) nav.felt();
    nav.back();
  };
}
