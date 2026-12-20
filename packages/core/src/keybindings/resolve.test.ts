import { describe, expect, it } from "vitest";
import { DEFAULT_BINDINGS, commandOn, chordOf, isCharacterBinding, offMacKeys, resolveKey, shortcutsFor, type KeyContext, type KeyInput } from "./resolve";

const ctx: KeyContext = { editable: false, composing: false, dialogOpen: false };
const key = (k: string, mods: Partial<KeyInput> = {}): KeyInput => ({ key: k, meta: false, ctrl: false, alt: false, shift: false, ...mods });

describe("resolveKey", () => {
  it("plan 317: ⌘F, ⌘G and ⇧⌘G find in the conversation, also while typing (Ctrl off Mac), never under a dialog", () => {
    const typing = { ...ctx, editable: true };
    expect(resolveKey(key("f", { meta: true }), ctx, null).command).toBe("reader.find");
    expect(resolveKey(key("f", { meta: true }), typing, null).command).toBe("reader.find");
    expect(resolveKey(key("g", { meta: true }), typing, null).command).toBe("reader.findNext");
    expect(resolveKey(key("G", { meta: true, shift: true }), typing, null).command).toBe("reader.findPrevious");
    expect(resolveKey(key("f", { ctrl: true }), ctx, null, undefined, false).command).toBe("reader.find");
    // ⌃F on a Mac is the caret's (forward a character), not find
    expect(resolveKey(key("f", { ctrl: true }), typing, null).command).toBe(null);
    for (const c of [{ ...ctx, dialogOpen: true }, { ...ctx, composing: true }]) expect(resolveKey(key("f", { meta: true }), c, null).command).toBe(null);
    // and with single-key shortcuts off, still (a chord)
    expect(resolveKey(key("f", { meta: true }), { ...ctx, characterKeys: false }, null).command).toBe("reader.find");
  });

  it("plan 188: arrows, Delete and Backspace stay with a focused control; elsewhere they act", () => {
    const onControl = { ...ctx, onControl: true };
    for (const k of ["ArrowDown", "ArrowUp", "Delete", "Backspace"]) expect(resolveKey(key(k), onControl, null).command, k).toBe(null);
    expect(resolveKey(key("ArrowDown", { shift: true }), onControl, null).command).toBe(null);
    // the letters and chords still act from a control
    expect(resolveKey(key("j"), onControl, null).command).toBe("list.next");
    expect(resolveKey(key("e"), onControl, null).command).toBe("thread.archive");
    expect(resolveKey(key("Backspace", { meta: true }), onControl, null).command).toBe("thread.trash");
    expect(resolveKey(key("Delete"), ctx, null).command).toBe("thread.trash");
    expect(resolveKey(key("ArrowDown"), ctx, null).command).toBe("list.next");
  });

  it("plan 188: with single-key shortcuts off, character keys do nothing; named keys and chords stay (WCAG 2.1.4)", () => {
    const off = { ...ctx, characterKeys: false };
    for (const k of ["e", "#", "j", "k", "s", "!", "z", "?", "/", "c", "y"]) expect(resolveKey(key(k), off, null).command, k).toBe(null);
    expect(resolveKey(key("N", { shift: true }), off, null).command).toBe(null);
    expect(resolveKey(key("g"), off, null)).toEqual({ command: null, pending: null });
    expect(resolveKey(key("1"), { ...off, snackbar: true }, null).command).toBe(null);
    expect(resolveKey(key("ArrowDown"), off, null).command).toBe("list.next");
    expect(resolveKey(key("Enter"), off, null).command).toBe("list.open");
    expect(resolveKey(key("Escape"), off, null).command).toBe("reader.close");
    expect(resolveKey(key("Delete"), off, null).command).toBe("thread.trash");
    expect(resolveKey(key("a", { meta: true, ctrl: true }), off, null).command).toBe("thread.archive");
    expect(resolveKey(key("z", { meta: true }), off, null).command).toBe("action.undo");
    expect(resolveKey(key("k", { meta: true }), off, null).command).toBe("palette.open");
    expect(resolveKey(key("F6"), off, null).command).toBe("pane.next");
    expect(isCharacterBinding("g i")).toBe(true);
    expect(isCharacterBinding("* a")).toBe(true);
    expect(isCharacterBinding("shift+j")).toBe(true);
    expect(isCharacterBinding("mod+shift+j")).toBe(false);
    expect(isCharacterBinding("arrowdown")).toBe(false);
  });

  it("plan 188: F6 and ⇧F6 move between panes, also while typing or writing", () => {
    expect(resolveKey(key("F6"), ctx, null).command).toBe("pane.next");
    expect(resolveKey(key("F6", { shift: true }), { ...ctx, editable: true, composing: true }, null).command).toBe("pane.prev");
  });

  it("resolves single keys", () => {
    expect(resolveKey(key("j"), ctx, null).command).toBe("list.next");
    expect(resolveKey(key("S", { shift: true }), ctx, null).command).toBe(null); // shift+s is not star
  });

  it("N and P walk a conversation's messages, ⇧E opens or folds them all, from the letters alone (plan 158)", () => {
    expect(resolveKey({ ...key("N"), shift: true }, ctx, null).command).toBe("message.next");
    expect(resolveKey({ ...key("P"), shift: true }, ctx, null).command).toBe("message.prev");
    expect(resolveKey({ ...key("E"), shift: true }, ctx, null).command).toBe("message.toggleAll");
    // plain n stays the suggestion's, plain e the archive
    expect(resolveKey(key("n"), ctx, null).command).toBe("suggestion.reject");
    expect(resolveKey(key("e"), ctx, null).command).toBe("thread.archive");
  });

  it("treats shifted symbols by their produced character", () => {
    expect(resolveKey(key("#", { shift: true }), ctx, null).command).toBe("thread.trash");
    expect(resolveKey(key("!", { shift: true }), ctx, null).command).toBe("thread.spam");
  });

  it("handles two-key sequences and recovers from a broken sequence", () => {
    const first = resolveKey(key("g"), ctx, null);
    expect(first).toEqual({ command: null, pending: "g" });
    expect(resolveKey(key("i"), ctx, first.pending).command).toBe("go.inbox");
    // "g" then "e": not a sequence, so "e" alone still archives
    expect(resolveKey(key("e"), ctx, "g")).toEqual({ command: "thread.archive", pending: null });
  });

  it("ignores single-letter shortcuts while typing but keeps mod chords", () => {
    const typing = { ...ctx, editable: true };
    expect(resolveKey(key("e"), typing, null).command).toBe(null);
    expect(resolveKey(key("k", { meta: true }), typing, null).command).toBe("palette.open");
    expect(resolveKey(key("Enter", { meta: true }), { ...typing, composing: true }, null).command).toBe("compose.send");
  });

  it("⌘J (Ctrl+J off Mac) reaches the AI row from the list, while typing and while composing (plan 133)", () => {
    expect(resolveKey(key("j", { meta: true }), ctx, null).command).toBe("compose.ai");
    expect(resolveKey(key("j", { meta: true }), { ...ctx, editable: true, composing: true }, null).command).toBe("compose.ai");
    expect(resolveKey(key("j", { ctrl: true }), ctx, null, undefined, false).command).toBe("compose.ai");
    // ⇧⌘J stays Spam
    expect(resolveKey(key("j", { meta: true, shift: true }), ctx, null).command).toBe("thread.spam");
  });

  it("⌘; (Ctrl+; off Mac) opens the snippets while writing, in the palette too (plan 93)", () => {
    const writing = { editable: true, composing: true, dialogOpen: false };
    expect(resolveKey(key(";", { meta: true }), writing, null).command).toBe("snippets.open");
    expect(resolveKey(key(";", { meta: true }), { ...ctx, editable: true, dialogOpen: true }, null).command).toBe("snippets.open");
    expect(resolveKey(key(";", { ctrl: true }), ctx, null, undefined, false).command).toBe("snippets.open");
    // a bare ; is text
    expect(resolveKey(key(";"), writing, null).command).toBe(null);
  });

  it("⌘, (Ctrl+, off Mac) opens settings from anywhere, also while typing or composing", () => {
    expect(resolveKey(key(",", { meta: true }), ctx, null).command).toBe("settings.open");
    expect(resolveKey(key(",", { meta: true }), { ...ctx, editable: true }, null).command).toBe("settings.open");
    expect(resolveKey(key(",", { ctrl: true }), ctx, null, undefined, false).command).toBe("settings.open");
    expect(resolveKey(key(",", { meta: true }), { ...ctx, editable: true, composing: true }, null).command).toBe("settings.open");
    expect(resolveKey(key(","), ctx, null).command).toBe(null);
  });

  it("⌘P / ⇧⌘P resolve everywhere, so the browser never prints the app window", () => {
    for (const c of [ctx, { ...ctx, editable: true }, { ...ctx, dialogOpen: true }, { ...ctx, editable: true, composing: true }]) {
      expect(resolveKey(key("p", { meta: true }), c, null).command).toBe("thread.print");
      expect(resolveKey(key("P", { meta: true, shift: true }), c, null).command).toBe("thread.exportPdf");
    }
    expect(resolveKey(key("p", { ctrl: true }), ctx, null, undefined, false).command).toBe("thread.print");
    // a bare P never prints: it pins (plan 179), and only outside a field
    expect(resolveKey(key("p"), ctx, null).command).toBe("thread.pin");
    expect(resolveKey(key("p"), { ...ctx, editable: true }, null).command).toBe(null);
  });

  it("⌘L is no app command (it is the composer's link), ⌘K is the palette's in a draft too; l and ⇧⌘L unchanged", () => {
    for (const c of [ctx, { ...ctx, editable: true }, { ...ctx, dialogOpen: true }, { ...ctx, editable: true, composing: true }]) {
      expect(resolveKey(key("l", { meta: true }), c, null).command).toBe(null);
      expect(resolveKey(key("k", { meta: true }), c, null).command).toBe("palette.open");
    }
    expect(resolveKey(key("l", { ctrl: true }), ctx, null, undefined, false).command).toBe(null);
    expect(DEFAULT_BINDINGS.some((b) => b.command === "list.toggleUnread")).toBe(false);
    expect(resolveKey(key("l"), ctx, null).command).toBe("thread.category");
    expect(resolveKey(key("L", { meta: true, shift: true }), ctx, null).command).toBe("thread.star");
    // ⌃L on a Mac is not ⌘L
    expect(resolveKey(key("l", { ctrl: true }), ctx, null).command).toBe(null);
  });

  it("uses ctrl as mod on non-mac platforms", () => {
    expect(resolveKey(key("k", { ctrl: true }), ctx, null, undefined, false).command).toBe("palette.open");
    expect(resolveKey(key("k", { ctrl: true }), ctx, null, undefined, true).command).toBe(null);
  });
});

describe("snackbar context", () => {
  const ctx = { editable: false, composing: false, dialogOpen: false };
  const key = (k: string) => ({ key: k, meta: false, ctrl: false, alt: false, shift: false });
  it("numbers, z and escape belong to the snackbar while it is up, and only then", () => {
    expect(resolveKey(key("1"), { ...ctx, snackbar: true }, null).command).toBe("snackbar.action1");
    expect(resolveKey(key("5"), { ...ctx, snackbar: true }, null).command).toBe("snackbar.action5");
    expect(resolveKey(key("0"), { ...ctx, snackbar: true }, null).command).toBe("snackbar.only");
    expect(resolveKey(key("z"), { ...ctx, snackbar: true }, null).command).toBe("snackbar.undo");
    expect(resolveKey(key("Escape"), { ...ctx, snackbar: true }, null).command).toBe("snackbar.close");
    expect(resolveKey(key("1"), ctx, null).command).toBeNull();
    expect(resolveKey(key("Escape"), ctx, null).command).toBe("reader.close");
    // other keys keep working with the snackbar up
    expect(resolveKey(key("j"), { ...ctx, snackbar: true }, null).command).toBe("list.next");
  });
  it("typing in a field is never hijacked", () => {
    expect(resolveKey(key("1"), { ...ctx, editable: true, snackbar: true }, null).command).toBeNull();
  });
});

describe("selection and triage bindings (plan 06)", () => {
  const ctx: KeyContext = { editable: false, composing: false, dialogOpen: false };
  const key = (k: string, mods: Partial<KeyInput> = {}): KeyInput => ({ key: k, meta: false, ctrl: false, alt: false, shift: false, ...mods });
  const run = (keys: KeyInput[], c: KeyContext = ctx, isMac = true) => {
    let pending: string | null = null;
    let command = null;
    for (const k of keys) ({ command, pending } = resolveKey(k, c, pending, undefined, isMac));
    return command;
  };

  it("⌘A selects all on Mac, Ctrl+A elsewhere; the other platform's chord doesn't", () => {
    expect(run([key("a", { meta: true })])).toBe("list.selectAll");
    expect(run([key("a", { ctrl: true })], ctx, false)).toBe("list.selectAll");
    expect(run([key("a", { ctrl: true })])).toBeNull(); // ⌃A on a Mac is "start of line", not select all
    expect(run([key("a")])).toBe("compose.replyAll");
  });

  it("⌘A, ⌘Z, ⌫ and every single key keep their text meaning while typing", () => {
    const typing = { ...ctx, editable: true };
    for (const k of [key("a", { meta: true }), key("z", { meta: true }), key("Backspace"), key("Delete"), key("Backspace", { meta: true }), key("I", { shift: true }), key("U", { shift: true }), key("u", { meta: true, shift: true }), key("J", { shift: true }), key("ArrowDown", { shift: true }), key("v"), key("z"), key("*"), key("F10", { shift: true })]) {
      expect(resolveKey(k, typing, null).command, JSON.stringify(k)).toBeNull();
    }
    // a "*" typed into a field doesn't leave a pending sequence behind either
    expect(resolveKey(key("*"), typing, null).pending).toBeNull();
  });

  it("none of them fire while a dialog (or the context menu) is open", () => {
    const dialog = { ...ctx, dialogOpen: true };
    for (const k of [key("a", { meta: true }), key("Delete"), key("I", { shift: true }), key("z", { meta: true }), key("ContextMenu")]) expect(resolveKey(k, dialog, null).command).toBeNull();
  });

  it("Gmail's * sequences select among the loaded rows", () => {
    expect(resolveKey(key("*", { shift: true }), ctx, null)).toEqual({ command: null, pending: "*" });
    expect(run([key("*", { shift: true }), key("a")])).toBe("list.selectAll");
    expect(run([key("*", { shift: true }), key("n")])).toBe("list.selectNone");
    expect(run([key("*", { shift: true }), key("r")])).toBe("list.selectRead");
    expect(run([key("*", { shift: true }), key("u")])).toBe("list.selectUnread");
    expect(run([key("*", { shift: true }), key("s")])).toBe("list.selectStarred");
    // a broken sequence falls back to the key alone
    expect(run([key("*", { shift: true }), key("e")])).toBe("thread.archive");
  });

  it("⇧J/⇧K and ⇧↓/⇧↑ extend; plain j/k and arrows still move", () => {
    expect(run([key("J", { shift: true })])).toBe("list.extendNext");
    expect(run([key("ArrowDown", { shift: true })])).toBe("list.extendNext");
    expect(run([key("K", { shift: true })])).toBe("list.extendPrev");
    expect(run([key("ArrowUp", { shift: true })])).toBe("list.extendPrev");
    expect(run([key("ArrowDown")])).toBe("list.next");
    expect(run([key("k")])).toBe("list.prev");
  });

  it("trash: #, ⌫, Delete (⌦) and ⌘⌫", () => {
    for (const k of [key("#", { shift: true }), key("Backspace"), key("Delete"), key("Backspace", { meta: true })]) expect(run([k])).toBe("thread.trash");
    expect(run([key("Backspace", { ctrl: true })], ctx, false)).toBe("thread.trash");
  });

  it("read state: ⇧I read, ⌘⇧U toggles; u marks nothing", () => {
    expect(run([key("I", { shift: true })])).toBe("thread.markRead");
    expect(run([key("u", { meta: true, shift: true })])).toBe("thread.toggleRead");
    expect(run([key("u")])).toBeNull();
    expect(run([key("i")])).toBeNull();
  });

  it("the quick filters: ⇧U Unread, ⇧A All; a stays Reply All", () => {
    expect(run([key("U", { shift: true })])).toBe("list.filterUnread");
    expect(run([key("A", { shift: true })])).toBe("list.filterAll");
    expect(run([key("a")])).toBe("compose.replyAll");
    expect(run([key("A", { shift: true })], { ...ctx, editable: true })).toBeNull();
  });

  it("Apple Mail's chords: ⌃⌘A archive, ⌘⇧J spam, ⌘⇧L star; e, !, s stay", () => {
    expect(run([key("a", { meta: true, ctrl: true })])).toBe("thread.archive");
    expect(run([key("j", { meta: true, shift: true })])).toBe("thread.spam");
    expect(run([key("l", { meta: true, shift: true })])).toBe("thread.star");
    expect(run([key("e")])).toBe("thread.archive");
    expect(run([key("!", { shift: true })])).toBe("thread.spam");
    expect(run([key("s")])).toBe("thread.star");
  });

  it("v moves, z and ⌘Z undo, but the snackbar's z wins while it is up", () => {
    expect(run([key("v")])).toBe("thread.move");
    expect(run([key("z")])).toBe("action.undo");
    expect(run([key("z", { meta: true })])).toBe("action.undo");
    expect(run([key("z")], { ...ctx, snackbar: true })).toBe("snackbar.undo");
  });

  it("plan 210 (iteration 1): What matters' D, b (Later) and ⇧D (Remove); never while typing, writing, under a menu or with character keys off", () => {
    expect(run([key("d")])).toBe("today.done");
    expect(run([key("b")])).toBe("today.later");
    expect(run([key("D", { shift: true })])).toBe("today.remove");
    // the keys the owner ruled out keep their own commands
    expect(run([key("l")])).toBe("thread.category");
    expect(run([key("r")])).toBe("compose.reply");
    expect(run([key("Delete")])).toBe("thread.trash");
    expect(run([key("m")])).toBeNull();
    for (const c of [{ ...ctx, editable: true }, { ...ctx, composing: true }, { ...ctx, dialogOpen: true }, { ...ctx, characterKeys: false }]) {
      for (const k of [key("b"), key("D", { shift: true }), key("d")]) expect(run([k], c), JSON.stringify([k, c])).toBeNull();
    }
    // ⌘B and ⌘⇧D aren't them
    expect(run([key("b", { meta: true })])).toBeNull();
    expect(run([key("d", { meta: true, shift: true })])).toBeNull();
    expect(shortcutsFor("today.later")).toEqual(["b"]);
    expect(shortcutsFor("today.remove")).toEqual(["shift+d"]);
  });

  it("plan 210 (iteration 5): ⇧F Hand to… beside f; plan 357: ⇧B is nothing (Change… went); never while typing, under a menu or with character keys off", () => {
    expect(run([key("B", { shift: true })])).toBeNull();
    expect(run([key("F", { shift: true })])).toBe("today.handTo");
    expect(run([key("f")])).toBe("compose.forward");
    expect(run([key("b", { meta: true, shift: true })])).toBe("compose.bcc");
    for (const c of [{ ...ctx, editable: true }, { ...ctx, dialogOpen: true }, { ...ctx, characterKeys: false }]) {
      for (const k of [key("B", { shift: true }), key("F", { shift: true })]) expect(run([k], c), JSON.stringify([k, c])).toBeNull();
    }
    expect(shortcutsFor("today.handTo")).toEqual(["shift+f"]);
  });

  it("⇧F10 and the ContextMenu key open the context menu", () => {
    expect(run([key("F10", { shift: true })])).toBe("list.menu");
    expect(run([key("ContextMenu")])).toBe("list.menu");
    expect(run([key("F10")])).toBeNull();
  });

  it("no new binding shadows an existing one", () => {
    const seen = new Map<string, string>();
    for (const b of DEFAULT_BINDINGS) {
      // plan 475: a key may mean one thing in Mail and another in Calendar (never both at once)
      const k = `${b.context ?? ""}|${b.surface ?? "mail"}|${b.keys}`;
      expect(seen.get(k), `${b.keys} is bound twice`).toBeUndefined();
      seen.set(k, b.command);
    }
    // every multi-key sequence's first key is not itself a command (it would never wait)
    for (const b of DEFAULT_BINDINGS.filter((b) => b.keys.includes(" "))) expect(DEFAULT_BINDINGS.some((x) => x.keys === b.keys.split(" ")[0])).toBe(false);
  });

  it("the help dialog lists every binding of a command; ⌃⌘ chords only on Mac", () => {
    expect(shortcutsFor("thread.trash")).toEqual(["backspace", "#", "delete", "mod+backspace"]);
    expect(shortcutsFor("thread.archive")).toEqual(["e", "mod+ctrl+a"]);
    expect(shortcutsFor("thread.archive", undefined, false)).toEqual(["e"]);
  });
});

describe("back and forward (plan 24)", () => {
  it("⌘[ and ⌘] (Ctrl off Mac) go back and forward, never while typing or under a dialog", () => {
    expect(resolveKey(key("[", { meta: true }), ctx, null).command).toBe("nav.back");
    expect(resolveKey(key("]", { meta: true }), ctx, null).command).toBe("nav.forward");
    expect(resolveKey(key("[", { ctrl: true }), ctx, null, undefined, false).command).toBe("nav.back");
    expect(resolveKey(key("[", { meta: true }), { ...ctx, editable: true }, null).command).toBeNull();
    expect(resolveKey(key("[", { meta: true }), { ...ctx, dialogOpen: true }, null).command).toBeNull();
    // a bare bracket is nothing
    expect(resolveKey(key("["), ctx, null).command).toBeNull();
  });
  it("Esc is the snackbar's first, then the reader's (Back in List); never while typing", () => {
    expect(resolveKey(key("Escape"), { ...ctx, snackbar: true }, null).command).toBe("snackbar.close");
    expect(resolveKey(key("Escape"), ctx, null).command).toBe("reader.close");
    expect(resolveKey(key("Escape"), { ...ctx, editable: true }, null).command).toBeNull();
  });
});

describe("plan 365: Windows keys", () => {
  const ctx: KeyContext = { editable: false, composing: false, dialogOpen: false };
  const key = (k: string, mods: Partial<KeyInput> = {}): KeyInput => ({ key: k, meta: false, ctrl: false, alt: false, shift: false, ...mods });
  const at = (input: KeyInput, isMac: boolean) => resolveKey(input, ctx, null, undefined, isMac).command;

  it("off the Mac the spaces are on Ctrl+1…9 and Ctrl+0 (Ctrl is the modifier there)", () => {
    expect(at(key("1", { ctrl: true }), false)).toBe("space.1");
    expect(at(key("9", { ctrl: true }), false)).toBe("space.9");
    expect(at(key("0", { ctrl: true }), false)).toBe("space.all");
    // the Windows key (meta) isn't Ctrl
    expect(at(key("1", { meta: true }), false)).toBeNull();
  });

  it("on the Mac they stay on the Control key: Ctrl+1 is a space, Cmd+1 isn't (plan 475: it's Mail)", () => {
    expect(at(key("1", { ctrl: true }), true)).toBe("space.1");
    expect(at(key("0", { ctrl: true }), true)).toBe("space.all");
    // plan 475: Mail's, while Calendar is on; off, nothing (Astra review #13)
    expect(resolveKey(key("1", { meta: true }), { ...ctx, calendar: true }, null, undefined, true).command).toBe("surface.mail");
    expect(at(key("1", { meta: true }), true)).toBeNull();
  });

  it("offMacKeys names a Control-key binding as the modifier; chords with ⌘ and sequences stay as they are", () => {
    expect(offMacKeys("ctrl+1")).toBe("mod+1");
    expect(offMacKeys("mod+ctrl+a")).toBe("mod+ctrl+a");
    expect(offMacKeys("mod+k")).toBe("mod+k");
    expect(offMacKeys("g i")).toBe("g i");
    expect(offMacKeys("#")).toBe("#");
    // each step of a sequence on its own
    expect(offMacKeys("ctrl+k ctrl+1")).toBe("mod+k mod+1");
    // asked twice, the same answer
    expect(offMacKeys("ctrl+1")).toBe("mod+1");
  });

  it("AltGr: off the Mac, a key typed with it (Ctrl+Alt) is the character it typed, so # trashes", () => {
    const altGr = key("#", { ctrl: true, alt: true, altGraph: true });
    expect(chordOf(altGr, false)).toBe("#");
    expect(at(altGr, false)).toBe("thread.trash");
    // without AltGr the same modifiers are a Ctrl+Alt chord, not the character
    expect(chordOf(key("#", { ctrl: true, alt: true }), false)).not.toBe("#");
    expect(at(key("#", { ctrl: true, alt: true }), false)).toBeNull();
    // AltGr's own character keeps the Shift it was typed with ("?" is Shift+/ on some layouts)
    expect(at(key("?", { ctrl: true, alt: true, altGraph: true, shift: true }), false)).toBe("help.shortcuts");
  });

  it("AltGr is a Windows thing: on the Mac the flag is ignored and Option+Ctrl stays a chord", () => {
    const altGr = key("#", { ctrl: true, alt: true, altGraph: true });
    expect(chordOf(altGr, true)).toBe(chordOf(key("#", { ctrl: true, alt: true }), true));
    expect(chordOf(altGr, true)).not.toBe("#");
    expect(at(altGr, true)).toBeNull();
  });

  it("AltGr on a key that isn't a character (an arrow) changes nothing", () => {
    expect(chordOf(key("ArrowDown", { ctrl: true, alt: true, altGraph: true }), false)).toBe(chordOf(key("ArrowDown", { ctrl: true, alt: true }), false));
  });
});

describe("surfaces (plan 475)", () => {
  const key = (k: string, mods: Partial<KeyInput> = {}): KeyInput => ({ key: k, meta: false, ctrl: false, alt: false, shift: false, ...mods });
  const ctx = (surface?: "mail" | "calendar"): KeyContext => ({ editable: false, composing: false, dialogOpen: false, surface, calendar: true });

  it("mail's keys never fire in Calendar, and Calendar's never in Mail", () => {
    const ask = key("k", { meta: true, shift: true });
    expect(resolveKey(key("/"), ctx("calendar"), null).command).toBe("calendar.ask");
    expect(resolveKey(ask, ctx("calendar"), null).command).toBe("calendar.ask");
    expect(resolveKey(ask, ctx("mail"), null).command).toBe("ask.open");
    expect(resolveKey(key("e"), ctx("calendar"), null).command).toBeNull();
    expect(resolveKey(key("#"), ctx("calendar"), null).command).toBeNull();
    expect(resolveKey(key("j"), ctx("calendar"), null).command).toBe("calendar.next");
    expect(resolveKey(key("j"), ctx(), null).command).toBe("list.next");
    expect(resolveKey(key("t"), ctx(), null).command).toBeNull();
    expect(resolveKey(key("backspace"), ctx("calendar"), null).command).toBe("calendar.delete");
    expect(resolveKey(key("backspace"), ctx("mail"), null).command).toBe("thread.trash");
  });

  it("the palette, Settings, Undo and the switch work from both", () => {
    for (const surface of ["mail", "calendar"] as const) {
      expect(resolveKey(key("k", { meta: true }), ctx(surface), null).command).toBe("palette.open");
      expect(resolveKey(key("z"), ctx(surface), null).command).toBe("action.undo");
      expect(resolveKey(key("2", { meta: true }), ctx(surface), null).command).toBe("surface.calendar");
      expect(resolveKey(key("c"), ctx(surface), "g").command).toBe("surface.calendar");
      expect(resolveKey(key("m"), ctx(surface), "g").command).toBe("surface.mail");
    }
  });

  it("with Calendar off the switch isn't there: ⌘1/⌘2 go to whoever else takes them, and g c is c, New message (Astra review #13)", () => {
    const off: KeyContext = { editable: false, composing: false, dialogOpen: false };
    expect(resolveKey(key("2", { meta: true }), off, null).command).toBeNull();
    expect(resolveKey(key("c"), off, "g").command).toBe("compose.new");
  });

  it("a menu's command belongs to the surfaces its keys do: Print and Find are Mail's, Back and the palette both's (Astra review #2)", () => {
    expect(commandOn("thread.print", "calendar")).toBe(false);
    expect(commandOn("reader.find", "calendar")).toBe(false);
    expect(commandOn("thread.print", "mail")).toBe(true);
    expect(commandOn("nav.back", "calendar")).toBe(true);
    expect(commandOn("palette.open", "calendar")).toBe(true);
    // a menu's command with no key at all is Mail's: Filter Unread works in Mail, Calendar or not (Astra round 2 #1)
    expect(DEFAULT_BINDINGS.some((b) => b.command === "list.toggleUnread")).toBe(false);
    expect(commandOn("list.toggleUnread", "mail")).toBe(true);
    expect(commandOn("list.toggleUnread", "calendar")).toBe(false);
  });

  it("⌘1 and ⌘2 are the Mac's alone: off it, Ctrl+1 stays a space's", () => {
    expect(resolveKey(key("1", { ctrl: true }), ctx(), null, undefined, false).command).toBe("space.1");
    expect(resolveKey(key("1", { ctrl: true }), ctx("calendar"), null, undefined, false).command).toBeNull();
    expect(shortcutsFor("surface.mail", undefined, false)).toEqual(["g m"]);
    expect(shortcutsFor("surface.mail")).toEqual(["mod+1", "g m"]);
  });
});
