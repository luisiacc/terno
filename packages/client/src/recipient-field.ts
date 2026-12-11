import { canonicalAddress, formatAddress, isNoReply, isValidEmail, parseAddressList, repairAddresses, type Address } from "@terno/core";
import { tokenAt } from "./recipients";

/**
 * A recipient field as chips (plan 34): the committed recipients, what is
 * being typed, and where a commit goes. Pure, so every key's outcome is
 * unit-tested; the field's text (`serialize`) stays the draft's model, so
 * drafts, autosave and conversions are unchanged and nothing is migrated.
 * Every host's chips are this model (plan 383: the phone's too).
 */

export interface Chip {
  /** stable identity for React and the selection (not stored) */
  key: number;
  address: Address;
  valid: boolean;
  /** how it is written in the field's text: formatAddress (an entry that isn't an address stays one quoted entry) */
  text: string;
}

export interface FieldState {
  chips: readonly Chip[];
  /** the input's text: what is being typed */
  text: string;
  /** where a commit goes among the chips (an edited chip goes back to its place) */
  at: number;
  /**
   * A chip opened for editing: the text it shows (`chipEditText`) and the entry it is in the draft (its `text`). While
   * the input holds that text unchanged, the draft keeps the entry, so opening a chip never changes what's sent (an
   * entry that isn't an address, `"a@x.com, b@x.com"`, would otherwise turn into two addresses: Astra's review 2).
   */
  opened?: { text: string; entry: string };
}

let nextKey = 1;

/** A chip for `address` as the draft writes it (`canonicalAddress`): what it shows, says and checks is what's sent (Astra's review 4). */
export function chip(address: Address): Chip {
  const a = canonicalAddress(address);
  return { key: nextKey++, address: a, valid: isValidEmail(a.email), text: formatAddress(a) };
}

export const EMPTY: FieldState = { chips: [], text: "", at: 0 };

/** What a chip shows: the name, or the address when there is none. */
export const chipLabel = (c: Chip): string => c.address.name || c.address.email;

/** "Björn Peña, bjorn.pena@acme.studio" (what a screen reader and the tooltip say). */
export const chipName = (c: Chip): string => (c.address.name ? `${c.address.name}, ${c.address.email}` : c.address.email);

export const chipNoReply = (c: Chip): boolean => c.valid && isNoReply(c.address.email);

/** The text a chip turns back into when it is edited. */
export const chipEditText = (c: Chip): string => (c.valid || c.address.name ? formatAddress(c.address) : c.address.email);

/**
 * A field's text read into chips. While the field has focus, a last entry
 * with no separator after it, still being completed, stays text; otherwise
 * everything is a chip.
 */
export function derive(value: string, focused: boolean): FieldState {
  if (!value.trim()) return EMPTY;
  const tail = tokenAt(value, value.length);
  // (a complete `Name <addr>` is a chip either way: nothing in it to complete)
  const typing = focused && tail.query !== "";
  const committed = typing ? value.slice(0, tail.start) : value;
  const chips = parseAddressList(committed).map(chip);
  return { chips, text: typing ? value.slice(tail.start).replace(/^\s+/, "") : "", at: chips.length };
}

/** What `text` in the input stands for in the draft: an opened chip's own entry while it's as it was opened, else the text. */
export function written(s: FieldState, text = s.text): string {
  return s.opened && text === s.opened.text ? s.opened.entry : text;
}

/** The field's text: the chips as written, with what is being typed in its place. */
export function serialize(s: FieldState): string {
  const parts = s.chips.map((c) => c.text);
  const typing = written(s).trim();
  if (typing) parts.splice(Math.min(s.at, parts.length), 0, typing);
  return parts.join(", ");
}

/** An address's key for "already there": its canonical address, lowercased (`canonicalAddress`). */
const keyOf = (email: string) => canonicalAddress({ name: "", email }).email.toLowerCase();
/** The keys of chips (valid or not). */
const keysOf = (chips: readonly Chip[]) => new Set(chips.map((c) => c.address.email.toLowerCase()));

/**
 * `list` added as chips at the commit place: what is already in this field
 * (or in `others`) isn't added twice; entries that aren't addresses are kept
 * (they show as invalid chips, never silently dropped). Returns the new state
 * and the addresses the user put in (they are no longer Terno's auto ones).
 */
export function insert(s: FieldState, list: readonly Address[], others: Iterable<string> = []): { state: FieldState; added: Address[] } {
  const seen = keysOf(s.chips);
  for (const e of others) seen.add(keyOf(e));
  const added: Address[] = [];
  for (const a of list) {
    const key = keyOf(a.email);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    added.push(a);
  }
  const at = Math.min(s.at, s.chips.length);
  const chips = [...s.chips.slice(0, at), ...added.map(chip), ...s.chips.slice(at)];
  return { state: { chips, text: "", at: at + added.length }, added };
}

/**
 * What was typed, committed: one or several chips ("a@x.com b@y.com"), cleaned as a paste would be; `others`: the
 * addresses in the draft's other fields (never put in twice).
 */
export function commit(s: FieldState, others: Iterable<string> = []): { state: FieldState; added: Address[] } {
  if (!s.text.trim()) return { state: { chips: s.chips, text: "", at: s.chips.length }, added: [] };
  const { state, added } = insert(s, typedAddresses(written(s)), others);
  return { state: { ...state, at: state.chips.length }, added };
}

/**
 * Typed text that ends inside an open quote or `<`: a `,` or `;` typed there is part of a name or an address, not the end
 * of a recipient.
 */
export function unclosed(text: string): boolean {
  // the same walk as tokenAt's: an escape inside quotes, brackets inside quotes are a name's
  let inQuotes = false;
  let inAngle = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "\\" && inQuotes) {
      i++;
      continue;
    }
    if (ch === '"' && !inAngle) inQuotes = !inQuotes;
    else if (ch === "<" && !inQuotes) inAngle = true;
    else if (ch === ">" && !inQuotes) inAngle = false;
  }
  return inQuotes || inAngle;
}

/**
 * Typed or pasted text as addresses: smart quotes, `mailto:`, invisible
 * characters cleaned (never split out of a name); entries that aren't
 * addresses kept as they were written.
 */
export function typedAddresses(text: string): Address[] {
  return parseAddressList(text).flatMap((a) => (isValidEmail(a.email) ? repairAddresses([a], { split: false }) : [a]));
}

/** Chips removed by key; the commit place follows. */
export function remove(s: FieldState, keys: ReadonlySet<number>): FieldState {
  const before = s.chips.slice(0, s.at).filter((c) => keys.has(c.key)).length;
  return { ...s, chips: s.chips.filter((c) => !keys.has(c.key)), at: Math.max(0, s.at - before) };
}

/**
 * A chip turned back into text, its place kept for the commit (what was being typed is committed first, by the same
 * rule as any commit: `others`, the draft's other fields' addresses, aren't put in twice). Until it's changed, the draft
 * keeps the chip's own entry (`opened`).
 */
export function edit(s: FieldState, key: number, others: Iterable<string> = []): FieldState {
  const first = commit(s, others).state;
  const i = first.chips.findIndex((c) => c.key === key);
  if (i < 0) return first;
  const c = first.chips[i]!;
  const text = chipEditText(c);
  return { chips: first.chips.filter((x) => x.key !== key), text, at: i, opened: { text, entry: c.text } };
}

/**
 * A field taken away and brought back with Undo (plan 186): what it held goes first, and what was put in since
 * stays as it was, after it; an address in both is there once.
 */
export function restoreRemoved(removed: string, current: string): string {
  if (!current.trim()) return removed;
  return serialize(insert({ ...derive(current, false), at: 0 }, parseAddressList(removed)).state);
}

/** The first entry that isn't an address, for Send's message. */
export { firstInvalid } from "./draft-fields";

/** "Ana, Bob and 12 more" (the unfocused summary, the collapsed draft): names before the count. */
export function summaryNames(chips: readonly Chip[], shown: number): string[] {
  return chips.slice(0, shown).map((c) => (c.address.name ? c.address.name.split(/\s+/)[0]! : c.address.email));
}
