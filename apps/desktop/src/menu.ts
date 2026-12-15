import { t } from "@terno/i18n";
import type { BaseWindow, MenuItemConstructorOptions } from "electron";
import type { DevCommand, FindCommand, HelpCommand, MenuCommand, PrintCommand } from "./print-commands";

/**
 * The menu bar, in the active locale, kept apart from Electron so it's
 * unit-tested in Node. The App, Edit and Window menus are written out item
 * by item: a whole-menu role (appMenu, editMenu, windowMenu) generates
 * Electron's English labels, so every item keeps its role (its behavior)
 * and gets a label from the catalog. Rebuilt when the language changes.
 */
export interface MenuActions {
  appName: string;
  /** process.platform: macOS gets its app and Window menus; elsewhere the menu bar sits in the window (plan 189) */
  platform: NodeJS.Platform;
  dev: boolean;
  /** plan 297, plan 345: a local build (Dev mode's): the Dev Stuff menu (the setup again, a simulated Pro purchase) */
  local: boolean;
  send: (command: MenuCommand) => void;
  reload: (ignoreCache: boolean, focusedWindow?: BaseWindow) => void;
  exportDiagnostics: () => void;
  showLogs: () => void;
  checkForUpdates: () => void;
  /** plan 332: About's feedback form, in a window (one comes back if none is open) */
  sendFeedback: () => void;
}

/** The app menu as macOS draws it, with "Check for Updates…" under About (as in every Mac app). */
export function appMenu(appName: string, checkForUpdates: () => void): MenuItemConstructorOptions {
  return {
    label: appName,
    submenu: [
      { role: "about", label: t("menu.about", { app: appName }) },
      { id: "check-for-updates", label: t("menu.checkForUpdates"), click: checkForUpdates },
      { type: "separator" },
      { role: "services", label: t("menu.services") },
      { type: "separator" },
      { role: "hide", label: t("menu.hide", { app: appName }) },
      { role: "hideOthers", label: t("menu.hideOthers") },
      { role: "unhide", label: t("menu.showAll") },
      { type: "separator" },
      { role: "quit", label: t("menu.quit", { app: appName }) },
    ],
  };
}

/**
 * Archivo / File: each item sends a command to the renderer, which decides like it does for the key (the menu never
 * prints the app window). Off macOS there's no app menu, so Quit ends File, as on Linux and Windows.
 */
export function fileMenu(send: (command: PrintCommand) => void, quit?: { appName: string }): MenuItemConstructorOptions {
  return {
    label: t("menu.file"),
    submenu: [
      { id: "print", label: t("menu.print"), accelerator: "CmdOrCtrl+P", click: () => send("thread.print") },
      { id: "export-pdf", label: t("menu.exportPdf"), accelerator: "CmdOrCtrl+Shift+P", click: () => send("thread.exportPdf") },
      ...(quit ? ([{ type: "separator" }, { role: "quit", label: t("menu.quit", { app: quit.appName }) }] as const) : []),
    ],
  };
}

/**
 * Plan 317: Edit → Find, where every Mac app keeps it: the conversation's find bar and its steps, sent to the renderer,
 * which decides as it does for a key. The accelerators reach a mail's frame too, and the renderer leaves these keys to them.
 */
export function findMenu(send: (command: FindCommand) => void): MenuItemConstructorOptions {
  return {
    label: t("menu.find"),
    submenu: [
      { id: "find", label: t("menu.findEllipsis"), accelerator: "CmdOrCtrl+F", click: () => send("reader.find") },
      { id: "find-next", label: t("menu.findNext"), accelerator: "CmdOrCtrl+G", click: () => send("reader.findNext") },
      { id: "find-previous", label: t("menu.findPrevious"), accelerator: "CmdOrCtrl+Shift+G", click: () => send("reader.findPrevious") },
    ],
  };
}

/** Edit; macOS adds Paste and Match Style and its Speech submenu, which do nothing elsewhere. */
export function editMenu(send: (command: FindCommand) => void, mac = true): MenuItemConstructorOptions {
  if (!mac) {
    return {
      label: t("menu.edit"),
      submenu: [
        { role: "undo", label: t("menu.undo") },
        { role: "redo", label: t("menu.redo") },
        { type: "separator" },
        { role: "cut", label: t("menu.cut") },
        { role: "copy", label: t("menu.copy") },
        { role: "paste", label: t("menu.paste") },
        { role: "delete", label: t("menu.delete") },
        { role: "selectAll", label: t("menu.selectAll") },
        { type: "separator" },
        findMenu(send),
      ],
    };
  }
  return {
    label: t("menu.edit"),
    submenu: [
      { role: "undo", label: t("menu.undo") },
      { role: "redo", label: t("menu.redo") },
      { type: "separator" },
      { role: "cut", label: t("menu.cut") },
      { role: "copy", label: t("menu.copy") },
      { role: "paste", label: t("menu.paste") },
      { role: "pasteAndMatchStyle", label: t("menu.pasteAndMatchStyle") },
      { role: "delete", label: t("menu.delete") },
      { role: "selectAll", label: t("menu.selectAll") },
      { type: "separator" },
      findMenu(send),
      {
        label: t("menu.speech"),
        submenu: [
          { role: "startSpeaking", label: t("menu.startSpeaking") },
          { role: "stopSpeaking", label: t("menu.stopSpeaking") },
        ],
      },
    ],
  };
}

/**
 * Ver / View: Mail's message filter first (View → Filter), sent to the
 * renderer, which decides like it does for the header button (no key: ⌘L is
 * the composer's link); then the window's own items.
 */
export function viewMenu(send: (command: MenuCommand) => void, dev: boolean, reload: (ignoreCache: boolean, focusedWindow?: BaseWindow) => void): MenuItemConstructorOptions {
  return {
    label: t("menu.view"),
    submenu: [
      { id: "unread-filter", label: t("menu.filterUnread"), click: () => send("list.toggleUnread") },
      { type: "separator" },
      // plan 24: the List layout's Back and Forward (the renderer decides; nothing in Split). The accelerators also reach a mail's frame.
      { id: "nav-back", label: t("menu.back"), accelerator: "CmdOrCtrl+[", click: () => send("nav.back") },
      { id: "nav-forward", label: t("menu.forward"), accelerator: "CmdOrCtrl+]", click: () => send("nav.forward") },
      { type: "separator" },
      { id: "native-reload", label: t("menu.reload"), accelerator: "CmdOrCtrl+R", click: (_item, window) => reload(false, window) },
      { id: "native-force-reload", label: t("menu.reload"), accelerator: "CmdOrCtrl+Shift+R", visible: false, acceleratorWorksWhenHidden: true, click: (_item, window) => reload(true, window) },
      // plan 283: only in development, not hidden: a hidden item's shortcut still fires on macOS
      ...(dev ? [{ role: "toggleDevTools", label: t("menu.devTools") } satisfies MenuItemConstructorOptions] : []),
      { type: "separator" },
      { role: "resetZoom", label: t("menu.actualSize") },
      { role: "zoomIn", label: t("menu.zoomIn") },
      { role: "zoomOut", label: t("menu.zoomOut") },
      { type: "separator" },
      { role: "togglefullscreen", label: t("menu.fullScreen") },
    ],
  };
}

/** The Window menu: its role keeps macOS's window list and behaviors. */
export function windowMenu(): MenuItemConstructorOptions {
  return {
    role: "window",
    label: t("menu.window"),
    submenu: [{ role: "minimize", label: t("menu.minimize") }, { role: "zoom", label: t("menu.zoom") }, { type: "separator" }, { role: "front", label: t("menu.front") }],
  };
}

/**
 * Help: Send Feedback… (plan 332); then plan 333, where Terno's own help is (macOS's search field here finds them by
 * name): the palette, its ⌘K shown (the renderer still takes the key, and drops the menu's echo of it, as Back and
 * Forward's), the shortcuts, and the tips seen so far brought back; then diagnostics for a problem report. Off macOS it
 * also holds what the app menu would: Check for Updates… first, About last.
 */
export function helpMenu(o: { exportDiagnostics: () => void; showLogs: () => void; sendFeedback: () => void; send: (command: HelpCommand) => void }, app?: { appName: string; checkForUpdates: () => void }): MenuItemConstructorOptions {
  const help: MenuItemConstructorOptions[] = [
    { id: "send-feedback", label: t("menu.sendFeedback"), click: o.sendFeedback },
    { type: "separator" },
    { id: "command-palette", label: t("menu.commandPalette"), accelerator: "CmdOrCtrl+K", click: () => o.send("palette.open") },
    { id: "keyboard-shortcuts", label: t("menu.keyboardShortcuts"), click: () => o.send("help.shortcuts") },
    { id: "show-tips-again", label: t("menu.showTipsAgain"), click: () => o.send("tips.reset") },
    { type: "separator" },
    { id: "export-diagnostics", label: t("menu.exportDiagnostics"), click: o.exportDiagnostics },
    { id: "show-logs", label: t("menu.showLogs"), click: o.showLogs },
  ];
  return {
    role: "help",
    label: t("menu.help"),
    submenu: app
      ? [
          { id: "check-for-updates", label: t("menu.checkForUpdates"), click: app.checkForUpdates },
          { type: "separator" },
          ...help,
          { type: "separator" },
          { role: "about", label: t("menu.about", { app: app.appName }) },
        ]
      : help,
  };
}

/**
 * Plan 345: Dev Stuff, a local build's only (never shipped, never a test build): a simulated Pro purchase (Settings →
 * My Account, Get Pro clicked, paid a few seconds later on a local stand-in for Terno's server), the sidebar box's
 * Pro offer (plan 348), and the setup again (plan 297, moved here from Help).
 */
export function devMenu(send: (command: DevCommand) => void): MenuItemConstructorOptions {
  return {
    id: "dev-stuff",
    label: t("menu.devStuff"),
    submenu: [
      { id: "simulate-purchase", label: t("menu.simulatePurchase"), click: () => send("dev.simulatePurchase") },
      // plan 348: the sidebar box's offer, whatever the offer is (a build that sells nothing says so beside Get Pro)
      { id: "show-pro-offer", label: t("menu.showProOffer"), click: () => send("dev.showProOffer") },
      // plan 465: the sidebar's Christmas card, any month, even used or hidden this year
      { id: "show-christmas-offer", label: t("menu.showChristmasOffer"), click: () => send("dev.showChristmasOffer") },
      { type: "separator" },
      { id: "show-setup", label: t("menu.showSetup"), click: () => send("setup.show") },
    ],
  };
}

export function menuTemplate(a: MenuActions): MenuItemConstructorOptions[] {
  const dev = a.local ? [devMenu(a.send)] : [];
  if (a.platform !== "darwin") return [fileMenu(a.send, a), editMenu(a.send, false), viewMenu(a.send, a.dev, a.reload), ...dev, helpMenu(a, a)];
  return [appMenu(a.appName, a.checkForUpdates), fileMenu(a.send), editMenu(a.send), viewMenu(a.send, a.dev, a.reload), ...dev, windowMenu(), helpMenu(a)];
}
