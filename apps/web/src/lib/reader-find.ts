import { phraseFinder } from "@terno/core";
import { create } from "zustand";
import { getApp, useApp } from "~/state/app";
import { focusReader } from "./pane-focus";
import { useSearchBody, type BodyMatch } from "./reader-marks";

/**
 * Plan 317: ⌘F in the open conversation. A find bar on the reader's match line: what's typed is marked in the messages as
 * a search's words are (plan 158), in their place while it's open. It belongs to the conversation it was opened in:
 * another one closes it, and its phrase is forgotten.
 */
interface FindState {
  /** the conversation it was opened in */
  threadId: number | null;
  open: boolean;
  phrase: string;
  /** bumped to put focus in the field, its text selected */
  focus: number;
}

export const useReaderFind = create<FindState>(() => ({ threadId: null, open: false, phrase: "", focus: 0 }));

/** The conversation the reader shows and can find in (loaded, not covered by the full message view): set by the reader. */
export const findHost: { current: { threadId: number } | null } = { current: null };

/** The match line's steps (a search's or the find bar's), set while it's up: ⌘G, ⇧⌘G and the menu step through them. */
export const matchSteps: { current: ((by: 1 | -1) => boolean) | null } = { current: null };

/** Where focus was when the bar opened (in a mail's frame, the element in it too): it goes back there when the bar closes. */
let returnTo: { outer: Element | null; inner: Element | null } | null = null;

const LONGEST_PREFILL = 100;

/** Text selected in the reader, one short line of it: what ⌘F finds first, as Safari's does. */
function selectedInReader(): string | null {
  const active = document.activeElement;
  const frame = active instanceof HTMLIFrameElement ? active : null;
  const selection = frame ? frame.contentWindow?.getSelection() : document.getSelection();
  const text = selection?.toString().trim() ?? "";
  if (!text || text.length > LONGEST_PREFILL || /[\r\n]/.test(text)) return null;
  const inReader = frame ?? (selection?.anchorNode instanceof Node ? (selection.anchorNode as Node).parentElement : null);
  return inReader?.closest("[data-testid=reader]") ? text : null;
}

/** Whether the bar is open in the conversation on screen. */
export const finding = (): boolean => {
  const s = useReaderFind.getState();
  return s.open && s.threadId !== null && s.threadId === getApp().selectedId;
};

/** ⌘F: opens the bar (or puts focus back in it, its text selected). False when no conversation on screen can be searched. */
export function openFind(): boolean {
  const host = findHost.current;
  if (!host || host.threadId !== getApp().selectedId) return false;
  const s = useReaderFind.getState();
  const same = s.threadId === host.threadId;
  // (pressed again from the mail or the list while it's open: Esc goes back there, the latest place the user was)
  const outer = document.activeElement;
  if (!outer?.closest("[data-reader-find]")) {
    returnTo = { outer, inner: outer instanceof HTMLIFrameElement ? (outer.contentDocument?.activeElement ?? null) : null };
  }
  const selected = selectedInReader();
  useReaderFind.setState({ threadId: host.threadId, open: true, phrase: selected ?? (same ? s.phrase : ""), focus: s.focus + 1 });
  return true;
}

/** Esc in the field, or Done: the marks go, focus goes back where it was (else to the reader); the reader stays where it is. */
export function closeFind(): void {
  if (!useReaderFind.getState().open) return;
  const back = returnTo;
  returnTo = null;
  useReaderFind.setState({ open: false });
  const outer = back?.outer;
  if (outer instanceof HTMLElement && outer.isConnected && outer !== document.body && !outer.closest("[data-reader-find]")) {
    outer.focus({ preventScroll: true });
    // (a reader that was focusable only while it held focus, after F6, can't take it back: then the reader as F6 focuses it)
    if (document.activeElement !== outer) return void focusReader(document.querySelector<HTMLElement>("[data-testid=reader]"));
    // the link or field it was on in the mail, if that document is still the frame's
    const inner = back?.inner as HTMLElement | null | undefined;
    if (outer instanceof HTMLIFrameElement && inner?.isConnected && inner.ownerDocument === outer.contentDocument && inner !== inner.ownerDocument.body) inner.focus({ preventScroll: true });
  } else focusReader(document.querySelector<HTMLElement>("[data-testid=reader]"));
}

/** Another conversation opened: a bar open in the last one closes, and forgets its phrase (focus went with the conversation). */
export function forgetFind(selectedId: number | null): void {
  const s = useReaderFind.getState();
  if (s.threadId === null || s.threadId === selectedId) return;
  returnTo = null;
  useReaderFind.setState({ threadId: null, open: false, phrase: "" });
}

/** The reader's conversation was put away (List's Back, a layout change): an open bar closes, keeping its phrase for ⌘F there again. */
export function leaveFind(): void {
  returnTo = null;
  if (useReaderFind.getState().open) useReaderFind.setState({ open: false });
}

/**
 * ⌘G / ⇧⌘G: the next or previous match on the reader's line, only while the reader is what's on screen (not under the full
 * message view). With the find bar open they're its own even with nothing found (never the browser's find next).
 */
export function stepMatches(by: 1 | -1): boolean {
  if (findHost.current?.threadId !== getApp().selectedId) return false;
  return (matchSteps.current?.(by) ?? false) || finding();
}

const found: { phrase: string; match: BodyMatch | null } = { phrase: "", match: null };

function findMatchOf(phrase: string): BodyMatch | null {
  if (phrase !== found.phrase) {
    const parts = phraseFinder(phrase);
    found.phrase = phrase;
    found.match = parts ? { key: `find:${phrase}`, parts } : null;
  }
  return found.match;
}

/** Is the find bar open in the conversation on screen? */
export function useFinding(): boolean {
  const selectedId = useApp((s) => s.selectedId);
  return useReaderFind((s) => s.open && s.threadId !== null && s.threadId === selectedId);
}

/** What the reader marks in the bodies: the find bar's phrase while it's open (nothing while it's empty), else a search's words. */
export function useBodyMatch(): BodyMatch | null {
  const search = useSearchBody();
  const selectedId = useApp((s) => s.selectedId);
  const phrase = useReaderFind((s) => (s.open && s.threadId !== null && s.threadId === selectedId ? s.phrase : null));
  return phrase === null ? search : findMatchOf(phrase);
}
