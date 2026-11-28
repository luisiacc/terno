/**
 * The only commands main sends the renderer (the Archivo and Ver menus); the
 * preload drops anything else. A module of its own with no imports: the
 * sandboxed preload can require nothing but electron.
 */
export const PRINT_COMMANDS = ["thread.print", "thread.exportPdf"] as const;
export type PrintCommand = (typeof PRINT_COMMANDS)[number];
/** plan 317: Edit → Find; the menu is the one owner of these keys on the desktop (the renderer leaves them to it) */
export const FIND_COMMANDS = ["reader.find", "reader.findNext", "reader.findPrevious"] as const;
export type FindCommand = (typeof FIND_COMMANDS)[number];
/** plan 333: Help's Command Palette (⌘K shown; the renderer takes the key and drops the menu's echo), Keyboard Shortcuts and Show Tips Again */
export const HELP_COMMANDS = ["palette.open", "help.shortcuts", "tips.reset"] as const;
export type HelpCommand = (typeof HELP_COMMANDS)[number];
export const MENU_COMMANDS = [...PRINT_COMMANDS, "list.toggleUnread", "updates.check", "nav.back", "nav.forward", ...FIND_COMMANDS, ...HELP_COMMANDS, "setup.show"] as const;
export type MenuCommand = (typeof MENU_COMMANDS)[number];
