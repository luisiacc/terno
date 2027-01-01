/**
 * Opening the print sheet: the only print code in the startup bundle (the
 * sheet and the document builder load when it opens). Every way in (⌘P, the
 * Archivo menu, the toolbar, the palette, a menu) ends here, under one set of
 * rules.
 */
import { selectionInstead } from "~/lib/page-of";
import { chordOf } from "@terno/core";
import { isMac } from "~/lib/select";
import { linkAt, type MenuLink } from "@terno/reader/menu-link";
import { getApp, setApp } from "~/state/app";

export type PrintIntent = "print" | "pdf";

/** What a sheet prints, fixed when it opens: the thread, and the message it was opened on (if any). */
export interface PrintTarget {
  threadId: number;
  messageId: number | null;
  intent: PrintIntent;
}

/** The thread the reader shows, if a print may start now: no dialog or menu up, no new message in the pane, no bulk selection, not inert. */
export function printableThread(): number | null {
  const s = getApp();
  if (document.getElementById("root")?.inert) return null;
  if (s.dialog !== null || s.menuOpen || s.compose !== null || selectionInstead(s)) return null;
  return s.selectedId;
}

/** Opens the sheet on an explicit target. Already open: nothing (a key and its menu accelerator can't open it twice). */
export function openPrint(target: PrintTarget): void {
  if (getApp().dialog === "print") return;
  setApp({ dialog: "print", printTarget: target, menuOpen: false });
}

/** ⌘P / ⇧⌘P, Archivo, the toolbar and the palette: the open thread, when printing applies. */
export function printCommand(intent: PrintIntent): void {
  const threadId = printableThread();
  if (threadId !== null) openPrint({ threadId, messageId: null, intent });
}

/**
 * Keys pressed inside a mail's frame never reach the document's handler: the
 * print chords are passed on (else the browser prints the frame alone).
 * Palette dismissal can restore frame focus before the sheet takes it.
 */
export function forwardPrintKey(e: KeyboardEvent): void {
  if (e.key === "Escape" && !e.isComposing && !e.defaultPrevented && getApp().dialog === "print") {
    e.preventDefault();
    setApp({ dialog: null, printTarget: null });
    return;
  }
  const chord = chordOf({ key: e.key, meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey }, isMac);
  if (chord !== "mod+p" && chord !== "mod+shift+p") return;
  e.preventDefault();
  printCommand(chord === "mod+p" ? "print" : "pdf");
}

/**
 * Plan 284: is a link's menu ours (its items) rather than the browser's? On the desktop every link we offer (it has
 * no other menu); on the web an address's, which writes to it: a page's keeps the browser's (new tab, copy).
 */
export function ownsLinkMenu(link: MenuLink | null): boolean {
  return link !== null && (Boolean(window.ternoDesktop) || link.kind === "mail");
}

/**
 * A right-click in a message opens its menu (Imprimir este mensaje…). On the
 * web the browser's own menu stays for selected text, web links and images
 * (copy, open); an address's link takes ours, its picture too (plan 284).
 * The desktop app has no other menu there.
 */
export function wantsNativeMenu(target: EventTarget | null, selection: string): boolean {
  if (window.ternoDesktop) return false;
  if (selection.trim() !== "") return true;
  const on = (target as Element | null)?.closest?.("a[href], img, input, textarea, [contenteditable=true]");
  return Boolean(on) && !ownsLinkMenu(linkAt(on!));
}
