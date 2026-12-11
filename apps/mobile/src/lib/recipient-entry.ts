import { emailsIn, pastedAddresses, tokenAt } from "@terno/client/recipients";
import { edit, insert, remove, serialize, typedAddresses, unclosed, written, type Chip, type FieldState } from "@terno/client/recipient-field";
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

export interface Selection {
  start: number;
  end: number;
}

/**
 * What a change put in: what replaced the selection it was made over, when that's known and fits the change; else what
 * lies between the text the two share at the start and at the end. A paste over a longer selection still put in all it
 * pasted (Astra's review 1: the net change in length said nothing was).
 */
export function insertedText(was: string, text: string, selection?: Selection): string {
  if (selection) {
    const { start, end } = selection;
    const tail = was.length - end;
    if (start >= 0 && start <= end && tail >= 0 && text.length >= start + tail && text.startsWith(was.slice(0, start)) && text.endsWith(was.slice(end))) return text.slice(start, text.length - tail);
  }
  let head = 0;
  while (head < was.length && head < text.length && was[head] === text[head]) head++;
  let tail = 0;
  while (tail < was.length - head && tail < text.length - head && was[was.length - 1 - tail] === text[text.length - 1 - tail]) tail++;
  return text.slice(head, text.length - tail);
}

/**
 * The input's text after a change, from `was` (its selection then, `selection`, when the field knows it): a `,` or `;`
 * typed at its end (outside an open quote or `<`), a new line (Return, or a pasted one), a space typed after a complete
 * address, or a pasted list commits it into chips; anything else is typing. `others`: the draft's other recipient
 * fields' texts, so nobody is put in twice.
 */
export function typed(state: FieldState, was: string, text: string, others: readonly string[], selection?: Selection): Typed {
  const put = insertedText(was, text, selection);
  // something was put in, and it ends the text: what it ends with was typed there (deleting is never a commit)
  const atEnd = put !== "" && text.endsWith(put);
  const last = text.at(-1);
  if ((last === "," || last === ";") && atEnd && !unclosed(text.slice(0, -1))) return commitText(state, text.slice(0, -1), others);
  if (text.includes("\n")) return commitText(state, text.replace(/\n+/g, ", "), others);
  if (last === " " && atEnd && COMPLETE.test(text.trim())) return commitText(state, text, others);
  // several characters at once (a paste, a dictated list) that read as recipients
  if (put.length > 1 && pastedAddresses(text)) return commitText(state, text, others);
  return { state: { ...state, text }, added: [], already: null };
}

/**
 * Every commit's rule: what's typed, committed where the field commits (an edited chip goes back to its place), then the
 * caret at the end. Nobody goes in twice: an address already in this field or in `others` (the draft's other fields)
 * stays where it was first committed, and is said. A chip opened and left as it was goes back as its own entry.
 */
export function commitText(state: FieldState, text: string, others: readonly string[]): Typed {
  if (!text.trim()) return { state: { chips: state.chips, text: "", at: state.chips.length }, added: [], already: null };
  const list = typedAddresses(written(state, text));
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

/**
 * A tap on a chip: the first selects it, a tap on the selected one opens it for editing (back to text, in its place).
 * What was being typed is committed first, by `commitText`'s rule against the draft's other fields (`others`).
 */
export function tapChip(state: FieldState, selected: number | null, key: number, others: readonly string[]): Typed & { selected: number | null; editing: boolean } {
  if (selected !== key) return { state, selected: key, editing: false, added: [], already: null };
  const first = commitText(state, state.text, others);
  return { ...first, state: edit(first.state, key), selected: null, editing: true };
}

/**
 * A suggestion picked for what's typed at `caret`: it takes that entry's place alone. What was typed before it is
 * committed with it (`commitText`'s rule); what's after it stays typed (Astra's review 1: the whole input went).
 */
export function pickPerson(state: FieldState, caret: number, person: { name: string; email: string }, others: readonly string[]): Typed {
  const tok = tokenAt(state.text, Math.min(caret, state.text.length));
  const after = state.text.slice(tok.end).replace(/^\s*[,;]?\s*/, "");
  // (nothing before it: an edited chip's place is kept for the pick)
  const before: Typed = tok.start > 0 ? commitText(state, state.text.slice(0, tok.start), others) : { state, added: [], already: null };
  const { state: next, added } = insert(before.state, [person], others.flatMap(emailsIn));
  return { state: { ...next, text: after, at: next.chips.length }, added: [...before.added, ...added], already: added.length ? null : person };
}

export type RecipientName = "to" | "cc" | "bcc";
const FIELDS = ["to", "cc", "bcc"] as const;

/**
 * Send's commit across the draft (Astra's review 3): what's still typed in each field, committed by `commitText`'s rule,
 * To, then Cc, then Bcc, against the chips the others hold by then. An address in Bcc and typed again in To stays in Bcc
 * alone; one typed in two fields goes in the first. `already`: what was left out for being there.
 */
export function commitFields(fields: Readonly<Record<RecipientName, FieldState>>): { fields: Record<RecipientName, FieldState>; already: Address[] } {
  const out = { ...fields };
  const already: Address[] = [];
  for (const name of FIELDS) {
    const s = out[name];
    if (!s.text.trim()) continue;
    const others = FIELDS.filter((n) => n !== name).map((n) => serialize({ chips: out[n].chips, text: "", at: 0 }));
    const r = commitText(s, s.text, others);
    out[name] = r.state;
    if (r.already) already.push(r.already);
  }
  return { fields: out, already };
}
