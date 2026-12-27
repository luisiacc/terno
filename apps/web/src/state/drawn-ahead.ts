import type { ThreadDetail } from "@terno/core";
import { createContext, useContext } from "react";
import { create } from "zustand";
import { useAppearance } from "~/lib/appearance";
import { heldIn, useHeldSends } from "~/lib/held-sends";
import { repliedTo } from "~/lib/inline-answers";
import { shownSurface, useApp } from "./app";
import { onThreadsInvalidated, threadCurrent, useThreads } from "./threads";

/**
 * Plan 580: the conversation List has drawn ahead, unseen: the one the pointer is about to open, once it's read
 * (`lib/warm.ts` decides which). One at most. App builds its page inside a hidden `Activity`, so none of its effects run
 * (nothing is marked read, downloaded, asked or focused) until the click makes it the page.
 *
 * It's a picture of one moment, and hidden it hears of no change: the moment the conversation, the settings, the layout
 * or what's over the list changes, it's let go, and the click draws the page afresh. Opening it lets go of it too: App
 * shows the same tree as its page from that very render on, and nothing is left behind it for Back.
 */
export const useDrawnAhead = create<{ id: number | null }>(() => ({ id: null }));

/** What's worth drawing before anyone asked: past this the page is built on the click, as any other. */
const FRAMES_MAX = 3;
const HTML_MAX = 300_000;
/** plain text costs more to draw than as much HTML: every line of it may be a link */
const TEXT_WEIGHT = 4;

/** the messages that open unfolded (`useFold`): unread ones and the last; and a reply just sent from it draws its own */
function light({ thread, messages }: ThreadDetail): boolean {
  if (heldIn(useHeldSends.getState(), thread.id).length) return false;
  let frames = 0, html = 0;
  messages.forEach((m, i) => {
    // (a folded one with files is read for which of them its text shows)
    if (m.isRead && i < messages.length - 1) {
      if (m.attachments?.length) html += m.bodyHtml?.length ?? 0;
      return;
    }
    // the mail it answers is read too, for answers written inside its history (its HTML, when that's all there is)
    const quotes = repliedTo(messages, m);
    if (quotes && quotes.bodyText === null) html += quotes.bodyHtml?.length ?? 0;
    if (!m.bodyHtml) {
      html += (m.bodyText?.length ?? 0) * TEXT_WEIGHT;
      return;
    }
    frames++;
    html += m.bodyHtml.length;
  });
  return frames <= FRAMES_MAX && html <= HTML_MAX;
}

/** the app's state it was drawn from, or that puts a page over the list */
const WATCHED = ["settings", "accounts", "dialog", "readerOpen", "compose", "heldView"] as const;

/** what listens while a page is drawn (nothing does otherwise) */
const drawn = { stop: null as (() => void) | null };

export function letGoOfDrawn(): void {
  drawn.stop?.();
  drawn.stop = null;
  if (useDrawnAhead.getState().id !== null) useDrawnAhead.setState({ id: null });
}

export function drawAhead(detail: ThreadDetail): void {
  const { id } = detail.thread;
  if (useDrawnAhead.getState().id === id) return;
  letGoOfDrawn();
  const current = () => useThreads.getState().details.get(id) === detail && threadCurrent(id);
  if (!current() || !light(detail)) return;
  const stops = [
    onThreadsInvalidated((ids) => { if (ids.includes(id)) letGoOfDrawn(); }),
    useHeldSends.subscribe((s) => { if (heldIn(s, id).length) letGoOfDrawn(); }),
    useThreads.subscribe(() => { if (!current()) letGoOfDrawn(); }),
    useApp.subscribe((s, p) => { if (WATCHED.some((k) => s[k] !== p[k]) || shownSurface(s) !== shownSurface(p)) letGoOfDrawn(); }),
    useAppearance.subscribe((s, p) => { if (s.layout !== p.layout) letGoOfDrawn(); }),
  ];
  drawn.stop = () => stops.forEach((stop) => stop());
  useDrawnAhead.setState({ id });
}

/**
 * True inside a page drawn ahead: what a component's markup does by itself, with no effect, waits for it to be opened
 * (a mail's frame, whose document would fetch its remote pictures).
 */
export const Unopened = createContext(false);
export const useUnopened = (): boolean => useContext(Unopened);
