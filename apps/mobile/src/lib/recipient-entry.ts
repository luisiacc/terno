import { emailsIn, pastedAddresses } from "@terno/client/recipients";
import { edit, insert, remove, typedAddresses, unclosed, type Chip, type FieldState } from "@terno/client/recipient-field";
import type { Address } from "@terno/core";

/**
 * Plan 383 §7: what the phone's recipient field does with what's typed. The phone hears a new text, not keys, so these
 * read the change; the chips under them are the desktop's model (`@terno/client/recipient-field`), and the field's text
 * (`serialize`) stays the draft's.
 */

/** an address with nothing left to complete: a space after it ends it */
const COMPLETE = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

export interface Typed {
  state: FieldState;
  /** recipients put in by this change */
  added: Address[];
  /** what was committed but is already in the draft (said, never added twice) */
  already: Address | null;
}

/**
 * The input's text after a change, from `was`: a `,` or `;` at its end (outside an open quote or `<`), a new line (Return,
 * or a pasted one), a space after a complete address, or a pasted list commits it into chips; anything else is typing.
 * `others`: the draft's other recipient fields' texts, so nobody is put in twice.
 */
export function typed(state: FieldState, was: string, text: string, others: readonly string[]): Typed {
  const last = text.at(-1);
  if ((last === "," || last === ";") && text.length > was.length && !unclosed(text.slice(0, -1))) return commitText(state, text.slice(0, -1), others);
  if (text.includes("\n")) return commitText(state, text.replace(/\n+/g, ", "), others);
  if (last === " " && text.length > was.length && COMPLETE.test(text.trim())) return commitText(state, text, others);
  // several characters at once (a paste, a dictated list) that read as recipients
  if (text.length - was.length > 1 && pastedAddresses(text)) return commitText(state, text, others);
  return { state: { ...state, text }, added: [], already: null };
}

/** What's typed, committed where the field commits (an edited chip goes back to its place), then the caret at the end */
export function commitText(state: FieldState, text: string, others: readonly string[]): Typed {
  if (!text.trim()) return { state: { ...state, text: "", at: state.chips.length }, added: [], already: null };
  const list = typedAddresses(text);
  const { state: next, added } = insert({ ...state, text: "" }, list, others.flatMap(emailsIn));
  const taken = new Set(added.map((a) => a.email.trim().toLowerCase()));
  const already = added.length === 0 ? (list.find((a) => a.email.trim() && !taken.has(a.email.trim().toLowerCase())) ?? null) : null;
  return { state: { ...next, at: next.chips.length }, added, already };
}

export interface Backspaced {
  state: FieldState;
  selected: number | null;
  removed: Chip | null;
}

/**
 * Backspace with nothing typed (iOS's Mail): the first selects the chip before the caret, the next removes it. With a
 * chip selected, Backspace removes that one.
 */
export function backspace(state: FieldState, selected: number | null): Backspaced {
  const chip = selected === null ? null : state.chips.find((c) => c.key === selected);
  if (chip) return { state: remove(state, new Set([chip.key])), selected: null, removed: chip };
  if (state.text === "" && state.at > 0) return { state, selected: state.chips[state.at - 1]!.key, removed: null };
  return { state, selected: null, removed: null };
}

/** A tap on a chip: the first selects it, a tap on the selected one opens it for editing (back to text, in its place) */
export function tapChip(state: FieldState, selected: number | null, key: number): { state: FieldState; selected: number | null; editing: boolean } {
  if (selected !== key) return { state, selected: key, editing: false };
  return { state: edit(state, key), selected: null, editing: true };
}
