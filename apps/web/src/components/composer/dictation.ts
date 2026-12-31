import { spaced } from "@terno/client/dictation";
import { closeHistory } from "prosemirror-history";
import type { Slice } from "prosemirror-model";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "prosemirror-state";
import type { ReplaceAroundStep, ReplaceStep } from "prosemirror-transform";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";

/** a phrase that went in, where it is now, and the way back */
interface Said {
  from: number;
  to: number;
  /** as it went in: changed since, in its words or their look, it's the person's */
  was: Slice;
  /** what takes it out again, whatever it replaced (a list's items, say) with it; null once that was changed */
  back: (ReplaceStep | ReplaceAroundStep) | null;
  span: number;
}

/**
 * Plan 587: what's being heard, shown in a draft where it will go: a decoration, so nothing touches the document, its
 * history or autosave until a phrase is finished. Its place is kept through whatever is typed meanwhile. A selection is
 * replaced by the first phrase.
 */
interface Heard {
  from: number;
  to: number;
  words: string;
  /** shown until there are words */
  hint: string;
  /** this dictation's phrases so far, in order: Discard takes them out (plan 588) */
  said: readonly Said[];
}

export const heardKey = new PluginKey<Heard | null>("dictation");

const lineBefore = (state: EditorState, pos: number) => state.doc.resolve(pos).parent.textBetween(0, state.doc.resolve(pos).parentOffset, undefined, (n) => (n.type.name === "hard_break" ? "\n" : "￼"));
const lineAfter = (state: EditorState, pos: number) => {
  const $pos = state.doc.resolve(pos);
  return $pos.parent.textBetween($pos.parentOffset, $pos.parent.content.size, undefined, (n) => (n.type.name === "hard_break" ? "\n" : "￼"));
};

/** the words with the spaces they need between what's on either side */
function fitted(state: EditorState, from: number, to: number, words: string): string {
  const before = lineBefore(state, from);
  return spaced(before + lineAfter(state, to), before.length, words);
}

const moved = (said: readonly Said[], tr: Transaction): Said[] =>
  said.map((s) => {
    const from = tr.mapping.map(s.from, 1);
    return { ...s, from, to: Math.max(from, tr.mapping.map(s.to, -1)), back: (s.back?.map(tr.mapping) ?? null) as Said["back"] };
  });

export const dictationPlugin = new Plugin<Heard | null>({
  key: heardKey,
  state: {
    init: () => null,
    apply(tr, prev) {
      const meta = tr.getMeta(heardKey) as Heard | null | undefined;
      if (meta !== undefined) return meta;
      if (!prev || !tr.docChanged) return prev;
      const said = moved(prev.said, tr);
      if (prev.from === prev.to) {
        const at = tr.mapping.map(prev.to, 1);
        return { ...prev, said, from: at, to: at };
      }
      // the selection it was to replace was changed: its words are kept, and what's heard goes after them
      let touched = false;
      tr.mapping.maps.forEach((map) => map.forEach((a, b) => void (touched ||= a < prev.to && b > prev.from)));
      const to = tr.mapping.map(prev.to, -1);
      return { ...prev, said, from: touched ? to : Math.min(to, tr.mapping.map(prev.from, 1)), to };
    },
  },
  props: {
    decorations(state) {
      const h = heardKey.getState(state);
      if (!h) return null;
      const out = [
        Decoration.widget(
          h.to,
          () => {
            const span = document.createElement("span");
            span.className = h.words ? "rt-heard" : "rt-heard rt-heard-hint";
            span.dataset.testid = "compose-heard";
            span.textContent = h.words ? fitted(state, h.from, h.to, h.words) : h.hint;
            return span;
          },
          { side: -1, key: `heard-${h.words}-${h.hint}-${h.from}`, ignoreSelection: true },
        ),
      ];
      if (h.words && h.from < h.to) out.push(Decoration.inline(h.from, h.to, { class: "ai-fill-hidden" }));
      return DecorationSet.create(state.doc, out);
    },
  },
});

/** the caret or the selection as places in text: Select All starts before the first line, where no word can go */
function placeOf({ doc, selection }: EditorState): { from: number; to: number } {
  const { from, to } = TextSelection.between(doc.resolve(selection.from), doc.resolve(selection.to));
  return { from, to };
}

const mark = (tr: Transaction, heard: Heard | null) => tr.setMeta(heardKey, heard).setMeta("addToHistory", false);

/** What's heard so far (null: over). Its place is the caret's, or the selection's, when it starts. */
export function showHeard(view: EditorView, heard: { words: string; hint: string } | null): void {
  const now = heardKey.getState(view.state) ?? null;
  view.dom.classList.toggle("is-dictating", heard !== null);
  if (!heard) {
    if (now) view.dispatch(mark(view.state.tr, null));
    return;
  }
  const { from, to } = now ?? placeOf(view.state);
  view.dispatch(mark(view.state.tr, { from, to, said: now?.said ?? [], ...heard }));
}

/** A finished phrase into the text, one undo step, and the next one's place after it. */
export function insertHeard(view: EditorView, phrase: string): void {
  const now = heardKey.getState(view.state) ?? null;
  const { from, to } = now ?? placeOf(view.state);
  const text = fitted(view.state, from, to, phrase);
  if (!text) return;
  // the caret follows the words only if it's where they go: someone writing elsewhere stays there
  const selection = placeOf(view.state);
  const follows = selection.from >= from && selection.to <= to;
  const tr = view.state.tr.insertText(text, from, to);
  const end = from + text.length;
  if (follows) tr.setSelection(TextSelection.create(tr.doc, end));
  // one step wrote it, so one takes it out
  const back = tr.steps.length === 1 ? (tr.steps[0]!.invert(tr.docs[0]!) as NonNullable<Said["back"]>) : null;
  const said = now && [...moved(now.said, tr), { from, to: end, was: tr.doc.slice(from, end), back, span: back ? back.to - back.from : 0 }];
  tr.setMeta(heardKey, now && said && { from: end, to: end, words: "", hint: "", said });
  view.dispatch(closeHistory(follows && view.hasFocus() ? tr.scrollIntoView() : tr));
  view.dispatch(closeHistory(view.state.tr));
}

/** two words run together, where dictation would have left a space: someone went on writing the word */
const joined = (a: string, b: string): boolean => a !== "" && b !== "" && !/\s$/.test(a) && !/^\s/.test(b) && spaced(a, a.length, b) !== b;

/** as it was said, in its words, their look and where they end */
function untouched(state: EditorState, { from, to, was }: Said): boolean {
  if (!state.doc.slice(from, to).eq(was)) return false;
  const text = state.doc.textBetween(from, to);
  return !joined(lineBefore(state, from), text) && !joined(text, lineAfter(state, to));
}

/** Discard (plan 588): each phrase still as it was said goes and what it replaced is back; one changed since stays. */
export function discardHeard(view: EditorView): void {
  const now = heardKey.getState(view.state);
  if (!now) return;
  const { tr } = view.state;
  // last first: the places before it hold
  for (const said of [...now.said].reverse()) {
    const back = untouched(view.state, said) ? (said.back?.map(tr.mapping) as Said["back"] | undefined) : null;
    // something was written inside what it would take out: it stays
    if (back && back.to - back.from === said.span) tr.maybeStep(back);
  }
  if (!tr.docChanged) return;
  view.dispatch(closeHistory(view.hasFocus() ? tr.scrollIntoView() : tr));
  view.dispatch(closeHistory(view.state.tr));
}
