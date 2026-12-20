import type { Address } from "@terno/core";
import { t } from "@terno/i18n";
import { fold } from "@terno/store/fold";
import { FLOAT_INSET } from "@terno/ui/lib/float-inset";
import { cn } from "@terno/ui/lib/utils";
import { CircleAlert, X } from "@terno/ui/icons";
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { prefetchRecipientInitials, recipientInitials, suggestRecipients, warmAutocomplete } from "~/lib/autocomplete";
import { chipLabel, chipName, chipNoReply, commit, derive, edit, insert, remove, SELECT_INVALID, serialize, summaryNames, typedAddresses, unclosed, type Chip, type FieldState } from "~/lib/recipient-field";
import { emailsIn, highlight, pastedAddresses, tokenAt, type TypedToken } from "~/lib/recipients";
import { renderProbe } from "~/lib/render-probe";
import { setTyping, typingOf, type RecipientField } from "~/lib/recipient-typing";
import { formatAddressList } from "@terno/core";
import { SenderAvatar } from "./sender-avatar";

/** Unfocused, a field with more chips than this shows the first two and "and N more" (Apple Mail's summary). */
const COLLAPSE_OVER = 3;
const UNDO_LIMIT = 100;

/** A copy that needs no clipboard permission: the copy event of a synchronous command. */
function copyText(text: string): void {
  const on = (e: ClipboardEvent) => {
    e.clipboardData?.setData("text/plain", text);
    e.preventDefault();
  };
  document.addEventListener("copy", on);
  try {
    document.execCommand("copy");
  } finally {
    document.removeEventListener("copy", on);
  }
}

const mod = (e: React.KeyboardEvent) => e.metaKey || e.ctrlKey;

/**
 * A recipient field (plans 18 and 26): committed recipients as chips, a text
 * input after them for what is being typed, with suggestions (a combobox:
 * the list is portaled under the field, focus never leaves the field).
 *
 * - `,` `;` Enter, Tab, a space after a complete address, blur and a pasted
 *   list commit chips; ↑/↓ Enter Tab Esc work the suggestions as before.
 * - Backspace at the start selects the chip before (a second press removes
 *   it; a held Backspace never does), ← → Home End move among chips, ⌘A
 *   selects them all, ⌘C/⌘X copy them as an address list, Enter or a double
 *   click edits one, Delete/Backspace remove the selection, ⌘Z/⇧⌘Z undo
 *   and redo every change here (removals, edits, commits, typing).
 * - The field's text stays the draft's model (`value`): chips are read from
 *   it and written back, so drafts and conversions are unchanged.
 */
export function RecipientInput({
  id,
  autoFocus,
  testId,
  value,
  onChange,
  readOnly = false,
  canEdit = () => true,
  accountId,
  others,
  className,
  placeholder,
  inputLabel,
  describedBy,
  onInvalid,
  label,
}: {
  id: string;
  autoFocus?: boolean;
  testId: string;
  value: string;
  /** `authored`: the addresses the user put in with this change (no longer Terno's auto ones) */
  onChange: (value: string, authored: string[]) => boolean | void;
  readOnly?: boolean;
  canEdit?: () => boolean;
  accountId: number;
  /** the draft's other recipient fields (their addresses aren't suggested again) */
  others: readonly string[];
  className?: string;
  /** Send's message about this field, while it holds */
  describedBy?: string;
  /** what's made a chip and can't be an address (never what's still being typed), for saying so in words */
  onInvalid?: (entry: string | null) => void;
  placeholder?: string;
  inputLabel?: string;
  /** the field's name ("To"), for the chips' list */
  label: string;
}) {
  const listId = useId();
  const descId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [field, setField] = useState<FieldState>(() => derive(value, false));
  const emitted = useRef(value);
  const [focused, setFocused] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<number>>(() => new Set());
  const anchor = useRef<number | null>(null);
  const history = useRef<{ undo: FieldState[]; redo: FieldState[]; typing: boolean }>({ undo: [], redo: [], typing: false });
  const [announce, setAnnounce] = useState("");
  const [items, setItems] = useState<Address[]>([]);
  const [active, setActive] = useState(0);
  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const seq = useRef(0);
  const token = useRef<TypedToken | null>(null);
  const caretAfter = useRef<number | null>(null);
  const open = items.length > 0;
  const ids = useMemo(() => ({ invalid: `${descId}-invalid`, noReply: `${descId}-noreply`, hint: `${descId}-hint` }), [descId]);

  // plan 209: in a draft, what's still being typed is published for what's said before Send (the strip, Send's
  // tooltip), only from this field's own changes; the draft's key from the composer around it, the field from its id
  const typingAt = useRef<{ key: string; field: RecipientField } | null>(null);
  const publishTyping = (next: FieldState | null) => {
    const key = rootRef.current?.closest<HTMLElement>("[data-draft-key]")?.dataset.draftKey;
    const name = /^compose-(to|cc|bcc)$/.exec(testId)?.[1] as RecipientField | undefined;
    const typing = next && key && name && rootRef.current?.contains(document.activeElement) ? typingOf(next) : null;
    const was = typingAt.current;
    if (was && (!typing || was.key !== key || was.field !== name)) setTyping(was.key, was.field, null);
    typingAt.current = typing ? { key: key!, field: name! } : null;
    if (typing) setTyping(key!, name!, typing);
  };
  useEffect(() => () => publishTyping(null), []);

  const invalid = field.chips.find((c) => !c.valid);
  const invalidEntry = invalid ? invalid.address.email || invalid.address.name : null;
  // Blur commits the last chip. The click that caused it (such as Calendar’s Done) needs the result immediately.
  useLayoutEffect(() => onInvalid?.(invalidEntry), [invalidEntry]);

  // a change from elsewhere (a draft loaded, a mode converted): read it again; this field's history starts over
  useLayoutEffect(() => {
    if (value === emitted.current) return;
    emitted.current = value;
    seq.current++;
    setItems([]);
    token.current = null;
    setField(derive(value, rootRef.current?.contains(document.activeElement) ?? false));
    setSelected(new Set());
    history.current = { undo: [], redo: [], typing: false };
    publishTyping(null);
  }, [value]);

  /** every address in the draft's fields: never suggested again (all of them, past what a request carries) */
  const taken = () => new Set([...field.chips.map((c) => c.address.email.toLowerCase()), ...others.flatMap(emailsIn)]);

  const emit = (next: FieldState, added: readonly Address[] = []) => {
    const v = serialize(next);
    if (v === emitted.current && added.length === 0) return true;
    if (onChange(v, added.map((a) => a.email.toLowerCase())) === false) return false;
    emitted.current = v;
    return true;
  };

  /** A change to the field: one undo step (typing: one per run, a run ends at a space or any other change). */
  const apply = (next: FieldState, o: { added?: readonly Address[]; typing?: boolean } = {}) => {
    if (!canEdit() || !emit(next, o.added)) return false;
    const h = history.current;
    if (!o.typing || !h.typing) {
      h.undo.push(field);
      if (h.undo.length > UNDO_LIMIT) h.undo.shift();
    }
    h.redo = [];
    h.typing = !!o.typing && !/\s$/.test(next.text);
    setField(next);
    publishTyping(next);
    return true;
  };

  const step = (from: "undo" | "redo") => {
    const h = history.current;
    if (!canEdit()) return;
    const prev = h[from].at(-1);
    if (!prev || !emit(prev)) return;
    h[from].pop();
    h[from === "undo" ? "redo" : "undo"].push(field);
    h.typing = false;
    const back = prev.chips.length - field.chips.length;
    if (back > 0) setAnnounce(t("compose.recipients.restored", { count: back }));
    else if (back < 0) {
      const kept = new Set(prev.chips.map((c) => c.key));
      const gone = field.chips.find((c) => !kept.has(c.key));
      setAnnounce(t("compose.recipients.removed", { count: -back, name: gone ? chipLabel(gone) : "" }));
    }
    // suggestions for the text that was there are gone with it, answers in flight too (Codex code review 6)
    close();
    setField(prev);
    setSelected(new Set());
    inputRef.current?.focus();
    publishTyping(prev);
    caretAfter.current = prev.text.length;
  };

  const close = () => {
    seq.current++;
    setItems([]);
    token.current = null;
  };

  const lookup = (text: string, caret: number, retried = false) => {
    const tok = tokenAt(text, caret);
    token.current = tok;
    const mine = ++seq.current;
    if (!tok.query) return setItems([]);
    const excluded = taken();
    const exclude = [...excluded];
    // shown at once (the same frame), the backend's answer follows and replaces it: a first letter from the people
    // prefetched per initial, a longer word by narrowing what is shown
    const pool = recipientInitials(accountId)?.[fold(tok.query)[0] ?? ""] ?? [];
    const narrowed = narrow(items, pool, query, tok.query).filter((a) => !excluded.has(a.email.toLowerCase())).slice(0, 6);
    // nothing shown matches what is typed now: the list goes until the answer comes (old suggestions mustn't be acceptable)
    setQuery(tok.query);
    setItems(narrowed);
    setActive(0);
    void suggestRecipients({ query: tok.query, exclude, accountId }).then((r) => {
      if (mine !== seq.current || !canEdit() || document.activeElement !== inputRef.current) return;
      // the index is being built the first time: ask again shortly
      if (!r.ready && !retried) {
        setTimeout(() => {
          const el = inputRef.current;
          if (mine === seq.current && el && document.activeElement === el) lookup(el.value, el.selectionStart ?? el.value.length, true);
        }, 400);
        return;
      }
      // What a request couldn't carry (more than 600 in the draft) is left out here.
      const matches = r.items.filter((a) => !excluded.has(a.email.toLowerCase()));
      // The optimistic result is already painted. An empty answer to an empty list needs no second render.
      if (!matches.length && !narrowed.length) return;
      setQuery(tok.query);
      setItems(matches);
      setActive(0);
    });
  };

  const accept = (a: Address) => {
    if (!canEdit()) return;
    const el = inputRef.current;
    const tok = token.current ?? (el ? tokenAt(field.text, el.selectionStart ?? field.text.length) : null);
    // only a suggestion for what is typed now
    if (!tok || fold(tok.query) !== fold(query)) return close();
    const before = field.text.slice(0, tok.start).trim();
    const after = field.text.slice(tok.end).replace(/^\s*[,;]?\s*/, "").trim();
    close();
    // what else the input held (rare: a paste without separators) is committed around it
    const base = before ? commit({ ...field, text: before }).state : field;
    const { state, added } = insert({ ...base, text: "" }, [a]);
    apply({ ...state, text: after }, { added });
    caretAfter.current = after.length;
  };

  const commitTyped = () => {
    if (!canEdit() || !field.text.trim()) return false;
    const { state, added } = commit(field);
    if (!apply(state, { added })) return false;
    if (!added.length && field.text.trim()) setAnnounce(t("compose.recipients.already", { name: field.text.trim() }));
    else if (added.length) setAnnounce(t("compose.recipients.added", { count: added.length, name: added[0]!.name || added[0]!.email }));
    return true;
  };

  /** Focus a chip (selecting it alone, or extending from the anchor with Shift). */
  const focusChip = (key: number, extend = false) => {
    const keys = field.chips.map((c) => c.key);
    if (extend && anchor.current !== null && keys.includes(anchor.current)) {
      const from = keys.indexOf(anchor.current);
      const to = keys.indexOf(key);
      setSelected(new Set(keys.slice(Math.min(from, to), Math.max(from, to) + 1)));
    } else {
      anchor.current = key;
      setSelected(new Set([key]));
    }
    rootRef.current?.querySelector<HTMLElement>(`[data-chip-key="${key}"]`)?.focus();
  };

  const focusInput = (caret?: number) => {
    setSelected(new Set());
    inputRef.current?.focus();
    if (caret !== undefined) inputRef.current?.setSelectionRange(caret, caret);
  };

  const removeChips = (keys: ReadonlySet<number>) => {
    if (!canEdit()) return;
    const gone = field.chips.filter((c) => keys.has(c.key));
    if (!gone.length) return;
    if (!apply(remove(field, keys))) return;
    setAnnounce(t("compose.recipients.removed", { count: gone.length, name: chipLabel(gone[0]!) }));
    focusInput(0);
  };

  const editChip = (key: number) => {
    if (!canEdit()) return;
    const next = edit(field, key);
    if (!apply(next)) return;
    focusInput();
    caretAfter.current = next.text.length;
  };

  // the caret after an accepted or pasted recipient, an edit or an undo, once the new text is in the field
  useLayoutEffect(() => {
    const c = caretAfter.current;
    if (c === null || !inputRef.current) return;
    caretAfter.current = null;
    inputRef.current.setSelectionRange(c, c);
  }, [field]);

  // Send asks for the first invalid chip
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const show = () => {
      const bad = root.querySelector<HTMLElement>("[data-testid=recipient-chip][data-invalid]");
      const key = Number(bad?.dataset.chipKey);
      if (bad && key) {
        anchor.current = key;
        setSelected(new Set([key]));
        bad.focus();
      } else inputRef.current?.focus();
    };
    root.addEventListener(SELECT_INVALID, show);
    return () => root.removeEventListener(SELECT_INVALID, show);
  });

  // the list follows the field (the reader scrolls, the window resizes) while it is open
  useLayoutEffect(() => {
    if (!open) return;
    const list = listRef.current;
    if (!list) return;
    const place = (event?: Event) => {
      if (event?.target === list) return;
      const el = inputRef.current;
      const row = el?.closest<HTMLElement>("[data-recipient-row]") ?? el;
      if (!el || !row) return;
      const r = row.getBoundingClientRect();
      const left = Math.max(FLOAT_INSET, Math.min(el.getBoundingClientRect().left - 8, r.right - 268, innerWidth - FLOAT_INSET - 260));
      const width = Math.min(440, Math.max(260, r.right - left - 8), innerWidth - FLOAT_INSET - left);
      const below = innerHeight - FLOAT_INSET - r.bottom - 4;
      const above = r.top - FLOAT_INSET - 4;
      // Stay on the same side while typing, even as the number of matches changes.
      const flip = above > below;
      const height = Math.min(flip ? above : below, innerHeight - 2 * FLOAT_INSET);
      Object.assign(list.style, {
        left: `${left}px`, width: `${width}px`, maxHeight: `${height}px`,
        top: flip ? "auto" : `${Math.max(FLOAT_INSET, r.bottom + 4)}px`,
        bottom: flip ? `${Math.max(FLOAT_INSET, innerHeight - r.top + 4)}px` : "auto",
      });
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (list && list.scrollHeight > list.clientHeight)
      list.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active]);

  useEffect(() => () => void seq.current++, []);

  // the Edit menu's Undo / Redo (Electron's role items) arrive as native beforeinput events (React's onBeforeInput
  // is a text-input polyfill that never sees them): this field's own history
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const on = (e: InputEvent) => {
      if (e.inputType !== "historyUndo" && e.inputType !== "historyRedo") return;
      e.preventDefault();
      step(e.inputType === "historyUndo" ? "undo" : "redo");
    };
    el.addEventListener("beforeinput", on);
    return () => el.removeEventListener("beforeinput", on);
  });

  const undoKey = (e: React.KeyboardEvent): "undo" | "redo" | null => {
    if (!mod(e) || e.altKey) return null;
    const k = e.key.toLowerCase();
    if (k === "z") return e.shiftKey ? "redo" : "undo";
    if (k === "y" && e.ctrlKey && !e.metaKey) return "redo";
    return null;
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // the IME's own keys (confirming a composition) aren't ours
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const own = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    const el = e.currentTarget;
    const atStart = el.selectionStart === 0 && el.selectionEnd === 0;
    const atEnd = el.selectionStart === el.value.length && el.selectionEnd === el.value.length;
    const u = undoKey(e);
    if (u) {
      own();
      return step(u);
    }
    if (open && !mod(e) && !e.altKey) {
      if (e.key === "ArrowDown") {
        own();
        return setActive((i) => (i + 1) % items.length);
      }
      if (e.key === "ArrowUp") {
        own();
        return setActive((i) => (i - 1 + items.length) % items.length);
      }
      if (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey)) {
        // Enter never sends from here while the list is open
        own();
        return accept(items[active]!);
      }
      if (e.key === "Escape") {
        // closes the list; the next Esc is the draft's
        own();
        return close();
      }
      if (e.key === "," || e.key === ";") {
        const typed = token.current?.query ?? "";
        if (!/^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(typed)) {
          own();
          return accept(items[active]!);
        }
      }
    }
    // a lookup still in flight must not open the list after the user moved on (Enter, Tab, Esc, the caret)
    if (!open && !["Shift", "Backspace", "Delete"].includes(e.key) && e.key.length > 1) close();
    if (mod(e) && e.key.toLowerCase() === "a" && !e.shiftKey && !el.value && field.chips.length) {
      own();
      const keys = field.chips.map((c) => c.key);
      anchor.current = keys[0]!;
      setSelected(new Set(keys));
      rootRef.current?.querySelector<HTMLElement>(`[data-chip-key="${keys[keys.length - 1]}"]`)?.focus();
      return;
    }
    if (mod(e) || e.altKey) return;
    if ((e.key === "," || e.key === ";") && !unclosed(el.value)) {
      own();
      close();
      commitTyped();
    } else if (e.key === "Enter") {
      // a bare Enter in a recipient field never submits (sends) the draft: it commits what was typed
      own();
      commitTyped();
    } else if (e.key === "Tab" && !e.shiftKey) {
      // committed, and focus moves on as usual
      commitTyped();
    } else if (e.key === " " && atEnd && /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(el.value.trim())) {
      own();
      close();
      commitTyped();
    } else if (e.key === "Backspace" && atStart && field.at > 0 && !e.repeat) {
      // the first press selects the chip before; the second removes it (a held key never reaches the chips)
      own();
      close();
      focusChip(field.chips[field.at - 1]!.key);
    } else if (e.key === "ArrowLeft" && atStart && field.at > 0) {
      own();
      close();
      focusChip(field.chips[field.at - 1]!.key, e.shiftKey);
    } else if ((e.key === "ArrowRight" || e.key === "Delete") && atEnd && field.at < field.chips.length && !e.repeat) {
      own();
      focusChip(field.chips[field.at]!.key);
    }
  };

  /** Keys on a chip (one handler for all of them: the chips stay memoized). */
  const onChipKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const key = Number((e.target as HTMLElement).closest<HTMLElement>("[data-chip-key]")?.dataset.chipKey);
    if (!key) return;
    const keys = field.chips.map((c) => c.key);
    const i = keys.indexOf(key);
    const own = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    const sel = selected.size ? selected : new Set([key]);
    const u = undoKey(e);
    if (u) {
      own();
      return step(u);
    }
    if (mod(e) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === "a") {
        own();
        anchor.current = keys[0]!;
        return setSelected(new Set(keys));
      }
      if (k === "c" || k === "x") {
        own();
        copyText(formatAddressList(field.chips.filter((c) => sel.has(c.key)).map((c) => c.address)));
        if (k === "x") removeChips(sel);
        return;
      }
      // ⌘V and the rest: the input's (a paste lands there)
      if (k === "v") focusInput(inputRef.current?.value.length ?? 0);
      return;
    }
    if (e.key === "Backspace" || e.key === "Delete") {
      own();
      if (!e.repeat) removeChips(sel);
    } else if (e.key === "ArrowLeft") {
      own();
      if (i > 0) focusChip(keys[i - 1]!, e.shiftKey);
    } else if (e.key === "ArrowRight") {
      own();
      if (i < keys.length - 1) focusChip(keys[i + 1]!, e.shiftKey);
      else if (!e.shiftKey) focusInput(0);
    } else if (e.key === "Home") {
      own();
      focusChip(keys[0]!, e.shiftKey);
    } else if (e.key === "End") {
      own();
      focusInput(inputRef.current?.value.length ?? 0);
    } else if (e.key === "Enter" || e.key === "F2") {
      own();
      editChip(key);
    } else if (e.key === "Escape") {
      // back to the input; the next Esc is the draft's
      own();
      focusInput();
    } else if (e.key.length === 1 && !e.altKey) {
      // typing goes to the input (the browser types into what has focus after keydown); the chip stays
      focusInput(inputRef.current?.value.length ?? 0);
    }
  };

  const onChipMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const el = target.closest<HTMLElement>("[data-chip-key]");
    if (!el) return;
    e.preventDefault();
    const key = Number(el.dataset.chipKey);
    if (target.closest("[data-chip-remove]")) return removeChips(new Set([key]));
    if (e.detail >= 2) return editChip(key);
    if (e.metaKey || e.ctrlKey) {
      const next = new Set(selected);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      anchor.current = key;
      setSelected(next);
      el.focus();
      return;
    }
    focusChip(key, e.shiftKey);
  };

  const onPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    if (!canEdit()) { e.preventDefault(); return; }
    const pasted = e.clipboardData.getData("text/plain");
    if (!pastedAddresses(pasted)) return;
    e.preventDefault();
    const el = e.currentTarget;
    const text = el.value.slice(0, el.selectionStart ?? el.value.length) + pasted + el.value.slice(el.selectionEnd ?? el.value.length);
    close();
    // duplicates: what this field and the other fields already have (plan 18); entries that aren't addresses stay
    const { state, added } = insert({ ...field, text: "" }, typedAddresses(text), others.flatMap(emailsIn));
    if (apply({ ...state, at: state.chips.length }, { added })) setAnnounce(t("compose.recipients.added", { count: added.length, name: added[0]?.name || added[0]?.email || "" }));
  };

  const collapsed = !focused && field.chips.length > COLLAPSE_OVER && !field.text;
  const shown = collapsed ? field.chips.slice(0, 2) : field.chips;
  // Keep chip allocation independent of the delegated handlers, which follow every text edit.
  const chipElements = useMemo(() => shown.map((c) => (
    <RecipientChip key={c.key} chip={c} selected={selected.has(c.key)} ids={ids} />
  )), [shown, selected, ids]);
  const optionId = (i: number) => `${listId}-${i}`;
  return (
    <div
      ref={rootRef}
      data-recipient-field={testId}
      data-testid={`${testId}-field`}
      data-collapsed={collapsed || undefined}
      // -ml: a chip's text, not its pill, sits on the fields' value line (the input's own padding gives it back)
      className="-ml-1.5 flex min-h-9 min-w-0 flex-1 flex-wrap items-center gap-1 py-1"
      onMouseDown={(e) => {
        // the field's empty space puts the caret at the end
        if (e.target === e.currentTarget) {
          e.preventDefault();
          focusInput(inputRef.current?.value.length ?? 0);
        }
      }}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (rootRef.current?.contains(e.relatedTarget as Node | null)) return;
        setFocused(false);
        setSelected(new Set());
        close();
        // what was typed becomes a chip; the input goes back after the chips
        if (field.text.trim()) commitTyped();
        else if (canEdit() && field.at !== field.chips.length) setField({ ...field, at: field.chips.length });
        // nothing is being typed once focus is elsewhere, even when the commit couldn't go in
        publishTyping(null);
      }}
    >
      {shown.length > 0 && (
        <div role="listbox" aria-multiselectable="true" aria-label={t("compose.recipients.list", { field: label })} aria-orientation="horizontal" className="contents" onKeyDown={onChipKeyDown} onMouseDown={onChipMouseDown} data-testid="recipient-chips">
          {chipElements}
        </div>
      )}
      {collapsed && (
        <button
          type="button"
          data-testid="recipient-more"
          // the name is what it says ("and 14 more"); what it does is its description
          aria-describedby={`${descId}-all`}
          onMouseDown={(e) => {
            e.preventDefault();
            focusInput(0);
          }}
          onClick={() => focusInput(0)}
          // Tab lands here: focus moves on to the input before the expanded field takes this button away (code review 7)
          onFocus={() => focusInput(0)}
          className="h-[22px] rounded-md px-1 text-sm text-muted-foreground hover:text-foreground"
        >
          {t("compose.recipients.more", { count: field.chips.length - shown.length })}
        </button>
      )}
      {collapsed && (
        <span id={`${descId}-all`} hidden>
          {t("compose.recipients.showAll", { count: field.chips.length })}
        </span>
      )}
      <input
        ref={inputRef}
        autoFocus={autoFocus}
        id={id}
        data-testid={testId}
        // room to type only once there's typing: an empty input beside a chip doesn't take the row to a second line
        className={cn(className, "h-7 pl-1.5", field.text ? "min-w-24 basis-24" : "min-w-6 basis-6")}
        aria-label={inputLabel}
        aria-describedby={describedBy}
        aria-invalid={describedBy ? true : undefined}
        value={field.text}
        readOnly={readOnly}
        placeholder={field.chips.length ? undefined : placeholder}
        autoComplete="off"
        spellCheck={false}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        // the list exists only while it shows (no hidden popup lingering in the page, in a stale language)
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? optionId(active) : undefined}
        onFocus={() => {
          setSelected(new Set());
          warmAutocomplete();
          prefetchRecipientInitials(accountId);
        }}
        onChange={(e) => {
          if (!canEdit()) return;
          if (apply({ ...field, text: e.target.value }, { typing: true })) lookup(e.target.value, e.target.selectionStart ?? e.target.value.length);
        }}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onMouseDown={() => open && close()}
      />
      <span id={ids.invalid} hidden>
        {t("compose.recipients.invalid")}
      </span>
      <span id={ids.noReply} hidden>
        {t("compose.recipients.noReply")}
      </span>
      <span id={ids.hint} hidden>
        {t("compose.recipients.removeHint")}
      </span>
      <span aria-live="polite" className="sr-only" data-testid="recipient-announce">
        {announce}
      </span>
      {open &&
        createPortal(
          <div
            ref={listRef}
            id={listId}
            role="listbox"
            aria-label={t("compose.suggest.list")}
            data-testid="recipient-suggestions"
            // focus stays in the field: a click must not blur it
            onMouseDown={(e) => e.preventDefault()}
            // plan 460: it follows typing, so it's there at once
            className="fixed z-50 flex flex-col overflow-y-auto overscroll-contain rounded-menu bg-popover p-1.5 text-sm text-popover-foreground shadow-popover outline-hidden"
          >
            {items.map((a, i) => (
              <div
                key={a.email}
                id={optionId(i)}
                role="option"
                aria-selected={i === active}
                data-testid="recipient-suggestion"
                data-active={i === active || undefined}
                onMouseMove={() => i !== active && setActive(i)}
                onClick={() => accept(a)}
                className="flex h-11 shrink-0 cursor-default items-center gap-2.5 rounded-md px-2 data-active:bg-accent data-active:text-accent-foreground"
              >
                <SenderAvatar name={a.name} email={a.email} className="size-[26px] text-2xs" />
                <span className="flex min-w-0 flex-col leading-tight">
                  <span className="truncate">{a.name ? <Highlighted text={a.name} query={query} /> : <Highlighted text={a.email} query={query} />}</span>
                  {a.name && (
                    <span className="truncate text-xs text-muted-foreground">
                      <Highlighted text={a.email} query={query} />
                    </span>
                  )}
                </span>
              </div>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}

/**
 * One recipient: its name (or address), the full address in its accessible
 * name and tooltip; quiet at rest, the accent when selected; an address that
 * isn't one in the destructive ink, dotted. Memoized: typing in the field
 * renders none of them (plan 34's render gate).
 */
const RecipientChip = memo(function RecipientChip({ chip: c, selected, ids }: { chip: Chip; selected: boolean; ids: { invalid: string; noReply: string; hint: string } }) {
  renderProbe("RecipientChip");
  const noReply = chipNoReply(c);
  const described = [!c.valid && ids.invalid, noReply && ids.noReply, ids.hint].filter(Boolean).join(" ");
  const title = [chipName(c), !c.valid && t("compose.recipients.invalid"), noReply && t("compose.recipients.noReply")].filter(Boolean).join(" · ");
  return (
    <span
      role="option"
      tabIndex={-1}
      aria-selected={selected}
      aria-label={chipName(c)}
      aria-describedby={described}
      aria-invalid={!c.valid || undefined}
      title={title}
      data-chip-key={c.key}
      data-testid="recipient-chip"
      data-email={c.address.email}
      data-invalid={!c.valid || undefined}
      // plan 460: no fade in: the typed text goes at once, so a chip fading in read as a flicker
      className={cn(
        "group/chip inline-flex h-[22px] max-w-64 min-w-0 cursor-default items-center gap-0.5 rounded-md bg-muted px-1.5 text-sm text-foreground outline-none select-none hover:bg-accent hover:text-accent-foreground",
        // an invalid one keeps its fill (its mark is drawn for the fill: destructive on muted, CONTRAST_PAIRS); chosen (Send
        // picks it) it's ringed in the destructive ink, not filled with the primary's, which read as fine (plan 158)
        c.valid ? "aria-selected:bg-primary aria-selected:text-primary-foreground" : "hover:bg-muted hover:text-foreground aria-selected:ring-[1.5px] aria-selected:ring-destructive aria-selected:ring-inset",
      )}
    >
      {!c.valid && <CircleAlert aria-hidden="true" className="size-3 shrink-0 text-destructive" />}
      <span className={cn("truncate", !c.valid && "underline decoration-destructive decoration-dotted decoration-2 underline-offset-[3px]")}>{chipLabel(c)}</span>
      {/* on the selected chip only: no space held at rest (the chips stay balanced), nothing shifts under a moving pointer */}
      {selected && (
        <span aria-hidden="true" data-chip-remove className="-mr-0.5 grid size-4 shrink-0 place-items-center rounded-sm">
          <X className="size-3" />
        </span>
      )}
    </span>
  );
});

/**
 * Suggestions for `query` from what the client already has: what is shown
 * (when the query extends what it was shown for), then the people prefetched
 * for its first letter, keeping those where every word typed starts a word of
 * the name or address. The backend's answer replaces them a frame later.
 */
function narrow(items: readonly Address[], pool: readonly Address[], shownFor: string, query: string): Address[] {
  const q = fold(query);
  const terms = q.split(/[\s,;<>"()'.+_@-]+/).filter(Boolean);
  if (!terms.length) return [];
  const extends_ = !!shownFor && q.startsWith(fold(shownFor)) && q.length > fold(shownFor).length;
  const seen = new Set<string>();
  const out: Address[] = [];
  for (const a of [...(extends_ ? items : []), ...pool]) {
    if (seen.has(a.email)) continue;
    seen.add(a.email);
    const words = fold(`${a.name} ${a.email}`).split(/[^\p{L}\p{N}]+/u);
    if (terms.every((t) => words.some((w) => w.startsWith(t)))) out.push(a);
  }
  return out;
}

function Highlighted({ text, query }: { text: string; query: string }) {
  return (
    <>
      {highlight(text, query, fold).map((r, i) =>
        r.match ? (
          <span key={i} className="font-semibold" data-match>
            {r.text}
          </span>
        ) : (
          r.text
        ),
      )}
    </>
  );
}

/** "Ana, Bob and 12 more" for a field's text (the collapsed draft's line). */
export function recipientSummary(text: string, shown = 2): string {
  const chips = derive(text, false).chips;
  const names = summaryNames(chips, shown).join(", ");
  return chips.length > shown ? t("compose.recipients.summary", { count: chips.length - shown, names }) : names;
}
