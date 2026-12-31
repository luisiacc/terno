import { flushSync } from "react-dom";
import { spaced } from "@terno/client/dictation";
import { dictatingIn, dropDictation, stopDictation, toggleDictation } from "~/lib/dictation";

/**
 * Plan 587: dictation in a one-line field (Ask's): the words show in it as they're heard, at the caret, in place of what
 * was selected. Typing in it ends the dictation: the words are the person's to change from then on.
 */
export interface DictatedField {
  id: string;
  input: () => HTMLInputElement | null;
  set: (value: string) => void;
  max?: number;
  leaving?: () => void;
}

export function dictateInField({ id, input, set, max = Infinity, leaving }: DictatedField): void {
  if (dictatingIn(id)) return stopDictation();
  const el = input();
  if (!el) return;
  const original = { value: el.value, from: el.selectionStart, to: el.selectionEnd, direction: el.selectionDirection ?? undefined };
  let before = el.value.slice(0, el.selectionStart ?? el.value.length);
  /** what was selected: there again if what was heard over it is taken back */
  let picked = el.value.slice(before.length, el.selectionEnd ?? el.value.length);
  const after = el.value.slice(el.selectionEnd ?? el.value.length);
  let written = el.value;
  // heard at the window, after React's own handler: ended before it, the field would be drawn again without what was typed
  const typed = (e: Event) => {
    if (e.target === el && el.value !== written) dropDictation(id);
  };
  const write = (words: string): string => {
    // only what's heard is kept within the length: the text there before is the person's, whole
    const head = before + (words ? spaced(before + after, before.length, words).slice(0, Math.max(0, max - before.length - after.length)) : picked);
    const next = head + after;
    if (next === written) return head;
    written = next;
    // in the page at once: the caret goes after the words, and Return reads them
    flushSync(() => set(next));
    el.setSelectionRange(head.length, head.length);
    el.scrollLeft = el.scrollWidth;
    return head;
  };
  el.focus({ preventScroll: true });
  window.addEventListener("input", typed);
  void toggleDictation({
    id,
    inPlace: true,
    returns: () => input(),
    show: (words) => void write(words),
    commit(phrase) {
      before = write(phrase);
      picked = "";
    },
    discard() {
      flushSync(() => set(original.value));
      el.setSelectionRange(original.from, original.to, original.direction);
    },
    end() {
      window.removeEventListener("input", typed);
    },
    ...(leaving && { leaving }),
  });
}
