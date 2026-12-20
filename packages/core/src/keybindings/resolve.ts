export type Command =
  | "list.next"
  | "list.prev"
  | "list.open"
  | "list.toggleSelect"
  | "list.selectAll"
  | "list.selectNone"
  | "list.selectRead"
  | "list.selectUnread"
  | "list.selectStarred"
  | "list.extendNext"
  | "list.extendPrev"
  | "list.menu"
  | "list.toggleUnread"
  | "list.filterUnread"
  | "list.filterAll"
  | "reader.close"
  | "nav.back"
  | "nav.forward"
  | "thread.archive"
  | "thread.trash"
  | "thread.spam"
  | "thread.star"
  | "thread.pin"
  | "thread.markRead"
  | "thread.markUnread"
  | "thread.toggleRead"
  | "thread.move"
  | "action.undo"
  | "thread.category"
  | "thread.print"
  | "thread.exportPdf"
  | "thread.remind"
  /** plan 204 (the owner): Done on the selected What matters row's date or promise */
  | "today.done"
  /** plan 210 (iteration 1, the owner): Later on that item, its picker opened for the item as it is then */
  | "today.later"
  /** plan 210 (iteration 1, the owner): Remove that item from What matters (once "Not a task"), with its Undo */
  | "today.remove"
  /** plan 210 (iteration 5): Change… that item's own day and time, its form opened for the item as it is then */
  /** plan 210 (iteration 5): Hand to… someone, its forward opened in the reader */
  | "today.handTo"
  | "message.next"
  | "message.prev"
  | "message.toggleAll"
  | "compose.new"
  | "compose.reply"
  | "compose.replyAll"
  | "compose.forward"
  | "compose.send"
  | "compose.ai"
  | "compose.cc"
  | "compose.bcc"
  | "search.focus"
  /** plan 317: the find bar in the open conversation, and its next and previous match (a search's too) */
  | "reader.find"
  | "reader.findNext"
  | "reader.findPrevious"
  | "palette.open"
  | "snippets.open"
  | "ask.open"
  | "go.inbox"
  | "go.starred"
  | "go.sent"
  | "go.archive"
  | "go.trash"
  | "go.reminders"
  | "go.people"
  /** plan 326: ⌃1–⌃9 the space in that place, ⌃0 every account (only with spaces on) */
  | "space.all"
  | "space.1"
  | "space.2"
  | "space.3"
  | "space.4"
  | "space.5"
  | "space.6"
  | "space.7"
  | "space.8"
  | "space.9"
  | "help.shortcuts"
  | "settings.open"
  | "snackbar.action1"
  | "snackbar.action2"
  | "snackbar.action3"
  | "snackbar.action4"
  | "snackbar.action5"
  | "snackbar.only"
  | "snackbar.undo"
  | "snackbar.close"
  | "pane.next"
  | "pane.prev"
  | "suggestion.accept"
  | "suggestion.reject"
  /** plan 475: the window's two surfaces (from either) */
  | "surface.mail"
  | "surface.calendar"
  /** plan 475: the Calendar surface's own keys (never in Mail) */
  | "calendar.ask"
  | "calendar.today"
  | "calendar.next"
  | "calendar.prev"
  | "calendar.day"
  | "calendar.week"
  | "calendar.month"
  | "calendar.list"
  | "calendar.new"
  | "calendar.delete"
  | "calendar.close";

export interface KeyContext {
  /** focus is in an input/textarea/contenteditable */
  editable: boolean;
  composing: boolean;
  dialogOpen: boolean;
  /** the categorization snackbar is up: its keys win */
  snackbar?: boolean;
  /**
   * Plan 188: focus is on a control with its own use for arrows, Delete and Backspace (a sidebar row, a toolbar button, a
   * tab, a slider), outside the conversation list and the conversation: those keys stay with it
   */
  onControl?: boolean;
  /** plan 188 (WCAG 2.1.4): false drops every shortcut made of character keys alone (e, #, j, g i…); named keys and chords stay */
  characterKeys?: boolean;
  /** plan 475: the surface the window shows (default Mail): a binding of the other one never fires */
  surface?: Surface;
  /**
   * plan 475: Calendar is on. Off, the switch's keys aren't there at all: ⌘1/⌘2 are left to whoever else takes them and
   * "g c" is c (New message) as before (Astra review #13)
   */
  calendar?: boolean;
}

/** Plan 475: what the window shows. */
export type Surface = "mail" | "calendar";

export interface KeyInput {
  key: string;
  meta: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  /** plan 365: AltGr was held (Windows reports it as Ctrl+Alt); off the Mac the key is the character it typed */
  altGraph?: boolean;
}

interface Binding {
  /** space-separated chord sequence, e.g. "g i", "mod+k", "#" */
  keys: string;
  command: Command;
  /** allowed while typing in an editable field */
  inEditable?: boolean;
  /** allowed while a dialog (palette, compose) is open */
  inDialog?: boolean;
  /** only while this surface is up, and then before global bindings of the same key */
  context?: "snackbar";
  /** plan 188: a key a focused control has its own meaning for (arrows, Delete, Backspace): never taken from one */
  native?: true;
  /** plan 475: the surface it belongs to (default Mail), or both */
  surface?: Surface | "both";
  /** plan 475: a Mac chord with no twin elsewhere (⌘1 there; off the Mac, Ctrl+1 is a space's) */
  macOnly?: true;
}

export const DEFAULT_BINDINGS: readonly Binding[] = [
  { keys: "j", command: "list.next" },
  { keys: "arrowdown", command: "list.next", native: true },
  { keys: "k", command: "list.prev" },
  { keys: "arrowup", command: "list.prev", native: true },
  { keys: "enter", command: "list.open" },
  { keys: "o", command: "list.open" },
  { keys: "x", command: "list.toggleSelect" },
  // selection: ⌘A (Ctrl+A off Mac) and Gmail's "*" sequences act on the loaded rows
  { keys: "mod+a", command: "list.selectAll" },
  { keys: "* a", command: "list.selectAll" },
  { keys: "* n", command: "list.selectNone" },
  { keys: "* r", command: "list.selectRead" },
  { keys: "* u", command: "list.selectUnread" },
  { keys: "* s", command: "list.selectStarred" },
  { keys: "shift+j", command: "list.extendNext" },
  { keys: "shift+arrowdown", command: "list.extendNext", native: true },
  { keys: "shift+k", command: "list.extendPrev" },
  { keys: "shift+arrowup", command: "list.extendPrev", native: true },
  { keys: "shift+f10", command: "list.menu" },
  { keys: "contextmenu", command: "list.menu" },
  // list.toggleUnread has no key: ⌘L is the composer's link (its button, the palette and the desktop's View menu toggle it)
  // the list's quick filters by name: ⇧U Unread, ⇧A All (a plain u marks nothing: Mark as unread is in the menus)
  { keys: "shift+u", command: "list.filterUnread" },
  { keys: "shift+a", command: "list.filterAll" },
  { keys: "escape", command: "reader.close" },
  // plan 24: the List layout's Back and Forward (the browser's and the desktop menu's too); nothing in Split
  { keys: "mod+[", command: "nav.back" },
  { keys: "mod+]", command: "nav.forward" },
  { keys: "e", command: "thread.archive" },
  // Apple Mail's archive
  { keys: "mod+ctrl+a", command: "thread.archive" },
  { keys: "backspace", command: "thread.trash", native: true },
  { keys: "#", command: "thread.trash" },
  { keys: "delete", command: "thread.trash", native: true },
  { keys: "mod+backspace", command: "thread.trash" },
  { keys: "!", command: "thread.spam" },
  { keys: "mod+shift+j", command: "thread.spam" },
  { keys: "s", command: "thread.star" },
  { keys: "mod+shift+l", command: "thread.star" },
  // plan 179: pin to the Inbox's top (P, as ⇧P is the previous message)
  { keys: "p", command: "thread.pin" },
  { keys: "shift+i", command: "thread.markRead" },
  { keys: "mod+shift+u", command: "thread.toggleRead" },
  { keys: "l", command: "thread.category" },
  { keys: "v", command: "thread.move" },
  // plan 87: Superhuman's "remind me"
  { keys: "h", command: "thread.remind" },
  // plan 204: the owner chose D for Done on a What matters row (an exception to plan 161's no new AI shortcuts)
  { keys: "d", command: "today.done" },
  // plan 210 (iteration 1, the owner: "add keys for Later and Not a task"): b is Gmail's snooze, which Later is; ⇧D is
  // Done's sibling (D finishes the item, ⇧D takes it off the list). l, r and Delete are the categories', reply's and
  // Trash's, and m stays free for mute (plan 206)
  { keys: "b", command: "today.later" },
  { keys: "shift+d", command: "today.remove" },
  // plan 210 (iteration 5): beside its sibling: f forwards the email, ⇧F
  // hands the item to someone (a forward asking them to take care of it)
  { keys: "shift+f", command: "today.handTo" },
  // plan 158: within the open conversation, on letters every keyboard types without Option (j and k are the list's, n a suggestion's)
  { keys: "shift+n", command: "message.next" },
  { keys: "shift+p", command: "message.prev" },
  { keys: "shift+e", command: "message.toggleAll" },
  { keys: "z", command: "action.undo", surface: "both" },
  { keys: "mod+z", command: "action.undo", surface: "both" },
  { keys: "c", command: "compose.new" },
  { keys: "r", command: "compose.reply" },
  { keys: "a", command: "compose.replyAll" },
  { keys: "f", command: "compose.forward" },
  { keys: "mod+enter", command: "compose.send", inEditable: true, inDialog: true },
  // plan 133: from a draft, a conversation or the list (a chord types nothing; the dispatcher's preventDefault keeps it from Chrome's Downloads)
  { keys: "mod+j", command: "compose.ai", inEditable: true, inDialog: true },
  // plan 158: they're off the Tab path, so To goes straight to Subject; most mail apps use these
  { keys: "mod+shift+c", command: "compose.cc", inEditable: true, inDialog: true },
  { keys: "mod+shift+b", command: "compose.bcc", inEditable: true, inDialog: true },
  { keys: "/", command: "search.focus" },
  { keys: "mod+k", command: "palette.open", inEditable: true, inDialog: true, surface: "both" },
  // plan 317: find in the conversation, also while typing (a chord types nothing); never under a dialog
  { keys: "mod+f", command: "reader.find", inEditable: true },
  { keys: "mod+g", command: "reader.findNext", inEditable: true },
  { keys: "mod+shift+g", command: "reader.findPrevious", inEditable: true },
  // plan 93: Superhuman's snippets key, while writing above all (a chord types nothing)
  { keys: "mod+;", command: "snippets.open", inEditable: true, inDialog: true },
  // plan 141: a question, from anywhere, also while writing
  { keys: "mod+shift+k", command: "ask.open", inEditable: true, inDialog: true },
  { keys: "g i", command: "go.inbox" },
  { keys: "g s", command: "go.starred" },
  { keys: "g t", command: "go.sent" },
  { keys: "g a", command: "go.archive" },
  { keys: "g #", command: "go.trash" },
  { keys: "g r", command: "go.reminders" },
  { keys: "g p", command: "go.people" },
  // plan 326: Arc's keys for its spaces, from anywhere but a dialog (a chord types nothing)
  { keys: "ctrl+0", command: "space.all", inEditable: true },
  ...([1, 2, 3, 4, 5, 6, 7, 8, 9] as const).map((n) => ({ keys: `ctrl+${n}`, command: `space.${n}` as const, inEditable: true })),
  { keys: "?", command: "help.shortcuts", surface: "both" },
  // the platform's Settings shortcut: from anywhere, also while typing or writing a draft (a chord types nothing)
  { keys: "mod+,", command: "settings.open", inEditable: true, inDialog: true, surface: "both" },
  // plan 475: Mail and Calendar, as Apple's apps switch their views (⌘1, ⌘2) and as Gmail goes places (g …)
  { keys: "mod+1", command: "surface.mail", surface: "both", macOnly: true },
  { keys: "mod+2", command: "surface.calendar", surface: "both", macOnly: true },
  { keys: "g m", command: "surface.mail", surface: "both" },
  { keys: "g c", command: "surface.calendar", surface: "both" },
  // plan 475: Calendar's own (Apple Calendar's letters for the views, j/k and the arrows for the next and previous range)
  { keys: "/", command: "calendar.ask", surface: "calendar" },
  { keys: "mod+shift+k", command: "calendar.ask", surface: "calendar", inEditable: true, inDialog: true },
  { keys: "t", command: "calendar.today", surface: "calendar" },
  { keys: "j", command: "calendar.next", surface: "calendar" },
  { keys: "arrowright", command: "calendar.next", surface: "calendar", native: true },
  { keys: "k", command: "calendar.prev", surface: "calendar" },
  { keys: "arrowleft", command: "calendar.prev", surface: "calendar", native: true },
  { keys: "d", command: "calendar.day", surface: "calendar" },
  { keys: "w", command: "calendar.week", surface: "calendar" },
  { keys: "m", command: "calendar.month", surface: "calendar" },
  { keys: "l", command: "calendar.list", surface: "calendar" },
  { keys: "c", command: "calendar.new", surface: "calendar" },
  { keys: "backspace", command: "calendar.delete", surface: "calendar", native: true },
  { keys: "delete", command: "calendar.delete", surface: "calendar", native: true },
  { keys: "escape", command: "calendar.close", surface: "calendar" },
  { keys: "mod+[", command: "nav.back", surface: "calendar" },
  // the platform's print chords resolve everywhere (else the browser prints the app's own window); the dispatcher decides if they apply
  { keys: "mod+p", command: "thread.print", inEditable: true, inDialog: true },
  { keys: "mod+shift+p", command: "thread.exportPdf", inEditable: true, inDialog: true },
  { keys: "y", command: "suggestion.accept" },
  { keys: "n", command: "suggestion.reject" },
  { keys: "1", command: "snackbar.action1", context: "snackbar" },
  { keys: "2", command: "snackbar.action2", context: "snackbar" },
  { keys: "3", command: "snackbar.action3", context: "snackbar" },
  { keys: "4", command: "snackbar.action4", context: "snackbar" },
  { keys: "5", command: "snackbar.action5", context: "snackbar" },
  // plan 91: "No, only …" after a default
  { keys: "0", command: "snackbar.only", context: "snackbar" },
  { keys: "z", command: "snackbar.undo", context: "snackbar", surface: "both" },
  { keys: "escape", command: "snackbar.close", context: "snackbar", surface: "both" },
  // plan 188: F6 moves between the panes (a snack that's up first: the docked snackbar never takes focus by itself), from
  // the list or while typing (the handler skips it under a dialog)
  { keys: "f6", command: "pane.next", inEditable: true, inDialog: true },
  { keys: "shift+f6", command: "pane.prev", inEditable: true, inDialog: true },
];

/** Canonical chord string for a key event: "mod+shift+k", "#", "arrowdown". */
export function chordOf(input: KeyInput, isMac = true): string {
  // plan 365: "#" typed with AltGr (Spanish, German, French keyboards on Windows) is "#", not Ctrl+Alt+#
  if (!isMac && input.altGraph && input.key.length === 1) return chordOf({ key: input.key, meta: false, ctrl: false, alt: false, shift: input.shift }, isMac);
  const key = input.key.toLowerCase();
  const mods: string[] = [];
  if (isMac ? input.meta : input.ctrl) mods.push("mod");
  // The platform's other modifier must not be silently dropped (ctrl+k on mac is not "k").
  if (isMac ? input.ctrl : input.meta) mods.push(isMac ? "ctrl" : "meta");
  if (input.alt) mods.push("alt");
  // Shift is implied for printable symbols like '#', '!' and '?'; only keep it for letters/named keys.
  const printableSymbol = key.length === 1 && !/[a-z0-9]/.test(key);
  if (input.shift && !printableSymbol) mods.push("shift");
  return [...mods, key].join("+");
}

/** One character key, no Command, Ctrl or Alt (Shift makes another character: ⇧N is still one). */
const characterChord = (chord: string) => {
  const parts = chord.split("+");
  const key = parts.at(-1)!;
  // "+" itself is a character; a chord's last part is its key
  return (key.length === 1 || chord === "+") && parts.slice(0, -1).every((m) => m === "shift");
};

/** Plan 188: a binding made of character keys alone, which WCAG 2.1.4 says the user must be able to turn off. */
export function isCharacterBinding(keys: string): boolean {
  return keys.split(" ").every(characterChord);
}

const offMac = new Map<string, string>();

/**
 * Plan 365: a binding as it's typed off the Mac. There chordOf names the Control key "mod", so a binding on the Control
 * key itself ("ctrl+1", plan 326's spaces) is "mod+1"; "mod+ctrl" (⌃⌘) stays as it is, untypeable there.
 */
export function offMacKeys(keys: string): string {
  let out = offMac.get(keys);
  if (out === undefined) offMac.set(keys, (out = keys.split(" ").map((c) => (c.startsWith("ctrl+") ? `mod+${c.slice(5)}` : c)).join(" ")));
  return out;
}

export interface ResolveResult {
  command: Command | null;
  /** the resolver is waiting for the next key of a sequence ("g …") */
  pending: string | null;
}

export function resolveKey(
  input: KeyInput,
  context: KeyContext,
  pending: string | null,
  bindings: readonly Binding[] = DEFAULT_BINDINGS,
  isMac = true,
): ResolveResult {
  const chord = chordOf(input, isMac);
  const sequence = pending ? `${pending} ${chord}` : chord;
  const surface = context.surface ?? "mail";
  const eligible = bindings.filter(
    (b) =>
      (b.surface === "both" || (b.surface ?? "mail") === surface) &&
      (context.calendar === true || !b.command.startsWith("surface.")) &&
      !(b.macOnly && !isMac) &&
      (b.context === undefined || (b.context === "snackbar" && context.snackbar === true)) &&
      (!context.editable || b.inEditable) &&
      !(b.native && context.onControl) &&
      (context.characterKeys !== false || !isCharacterBinding(b.keys)) &&
      (!(context.dialogOpen || context.composing) || b.inDialog),
  );
  const keysOf = isMac ? (b: Binding) => b.keys : (b: Binding) => offMacKeys(b.keys);
  const exact = eligible.find((b) => b.context !== undefined && keysOf(b) === sequence) ?? eligible.find((b) => keysOf(b) === sequence);
  if (exact) return { command: exact.command, pending: null };
  if (eligible.some((b) => keysOf(b).startsWith(`${sequence} `))) return { command: null, pending: sequence };
  // A failed sequence restarts from the current key alone ("g x" → try "x").
  if (pending) return resolveKey(input, context, null, bindings, isMac);
  return { command: null, pending: null };
}

/** Plan 475: a command belongs to this surface (or both): a menu's command for the other one does nothing there. */
export function commandOn(command: Command, surface: Surface, bindings: readonly Binding[] = DEFAULT_BINDINGS): boolean {
  const own = bindings.filter((b) => b.command === command);
  // a command no key reaches (the menu's alone: View → Filter Unread) is Mail's, as every command was (Astra round 2 #1)
  if (!own.length) return surface === "mail";
  return own.some((b) => b.surface === "both" || (b.surface ?? "mail") === surface);
}

export function shortcutFor(command: Command, bindings: readonly Binding[] = DEFAULT_BINDINGS): string | null {
  return bindings.find((b) => b.command === command)?.keys ?? null;
}

/** Every binding of a command, in table order ("#", "backspace", …): the help dialog lists them all. */
export function shortcutsFor(command: Command, bindings: readonly Binding[] = DEFAULT_BINDINGS, isMac = true): string[] {
  // Apple-only chords (⌃⌘) don't exist elsewhere: off Mac "mod" is Ctrl, so "mod+ctrl" can't be typed
  // a chord bound once per surface (⌘[ for nav.back in Mail and in Calendar) is one key
  return [...new Set(bindings.filter((b) => b.command === command && b.context === undefined && (isMac || (!b.keys.includes("mod+ctrl") && !b.macOnly))).map((b) => b.keys))];
}
