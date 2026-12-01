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
export const MENU_COMMANDS = [...PRINT_COMMANDS, "list.toggleUnread", "updates.check", "nav.back", "nav.forward", ...FIND_COMMANDS] as const;
export type MenuCommand = (typeof MENU_COMMANDS)[number];
