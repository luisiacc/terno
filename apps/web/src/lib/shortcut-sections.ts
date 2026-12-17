import { DEFAULT_BINDINGS, type Command } from "@terno/core";
import type { ParamsArg, TextKey } from "@terno/i18n";

/** A catalog key t() renders with no parameters. */
type Label = { [K in TextKey]: ParamsArg<K> extends [] ? K : never }[TextKey];

/**
 * Every command the help lists, by section; each row shows all of its keys. Titles and labels are catalog keys (t() at
 * render). `keys`: a section's keys that aren't app commands (plan 333: ⌘⇧Enter is the send button's own), after its rows.
 */
export const SECTIONS: { title: Label; rows: [Command, Label][]; keys?: [keys: string, label: Label][] }[] = [
  {
    title: "shortcuts.section.navigate",
    rows: [
      ["list.next", "shortcuts.next"],
      ["list.prev", "shortcuts.prev"],
      ["list.open", "common.open"],
      ["message.next", "shortcuts.nextMessage"],
      ["message.prev", "shortcuts.prevMessage"],
      ["message.toggleAll", "shortcuts.toggleAllMessages"],
      ["reader.find", "shortcuts.find"],
      ["reader.findNext", "shortcuts.findNext"],
      ["reader.findPrevious", "shortcuts.findPrevious"],
      ["nav.back", "shortcuts.back"],
      ["nav.forward", "shortcuts.goForward"],
      ["search.focus", "common.search"],
      ["list.filterUnread", "shortcuts.filterUnread"],
      ["list.filterAll", "shortcuts.filterAll"],
      ["palette.open", "shortcuts.palette"],
      ["ask.open", "shortcuts.ask"],
      ["help.shortcuts", "shortcuts.title"],
      ["settings.open", "common.settings"],
      ["pane.next", "shortcuts.panes"],
      ["pane.prev", "shortcuts.panesBack"],
      ["go.inbox", "shortcuts.goInbox"],
      ["go.starred", "shortcuts.goStarred"],
      ["go.sent", "shortcuts.goSent"],
      ["go.archive", "shortcuts.goArchive"],
      ["go.trash", "shortcuts.goTrash"],
      ["go.reminders", "shortcuts.goReminders"],
      ["go.people", "shortcuts.goPeople"],
      // plan 326: shown while spaces are on (⌃2–⌃9 said in the first one's words)
      ["space.1", "shortcuts.space"],
      ["space.all", "space.all"],
    ],
  },
  {
    title: "shortcuts.section.select",
    rows: [
      ["list.toggleSelect", "shortcuts.toggleSelect"],
      ["list.selectAll", "shortcuts.selectAll"],
      ["list.extendNext", "shortcuts.extendNext"],
      ["list.extendPrev", "shortcuts.extendPrev"],
      ["list.selectRead", "shortcuts.selectRead"],
      ["list.selectUnread", "shortcuts.selectUnread"],
      ["list.selectStarred", "shortcuts.selectStarred"],
      ["list.selectNone", "shortcuts.selectNone"],
      ["reader.close", "shortcuts.deselect"],
      ["list.menu", "shortcuts.menu"],
    ],
  },
  {
    title: "shortcuts.section.actions",
    rows: [
      ["thread.archive", "shortcuts.archive"],
      ["thread.trash", "shortcuts.trash"],
      ["thread.spam", "shortcuts.spam"],
      ["thread.markRead", "shortcuts.markRead"],
      ["thread.toggleRead", "shortcuts.toggleRead"],
      ["thread.star", "shortcuts.star"],
      ["thread.pin", "shortcuts.pin"],
      ["thread.category", "shortcuts.categories"],
      ["thread.move", "shortcuts.move"],
      ["thread.remind", "shortcuts.remind"],
      // plan 333: the keys the suggestion chip's y names, and its n
      ["suggestion.accept", "shortcuts.suggestionAccept"],
      ["suggestion.reject", "shortcuts.suggestionReject"],
      ["today.done", "shortcuts.todayDone"],
      ["today.later", "shortcuts.todayLater"],
      ["today.remove", "shortcuts.todayRemove"],
      ["today.handTo", "shortcuts.todayHandTo"],
      ["action.undo", "common.undo"],
      ["thread.print", "shortcuts.print"],
      ["thread.exportPdf", "shortcuts.exportPdf"],
    ],
  },
  {
    title: "shortcuts.section.compose",
    rows: [
      ["compose.new", "shortcuts.compose"],
      ["compose.reply", "shortcuts.reply"],
      ["compose.replyAll", "shortcuts.replyAll"],
      ["compose.forward", "shortcuts.forward"],
      ["compose.send", "common.send"],
      ["snippets.open", "shortcuts.insertSnippet"],
      ["compose.ai", "shortcuts.aiDraft"],
      ["compose.cc", "compose.addCc"],
      ["compose.bcc", "compose.addBcc"],
    ],
    keys: [["mod+shift+enter", "shortcuts.sendLater"]],
  },
  {
    // plan 475: shown while Calendar is on (the dialog hides the section otherwise)
    title: "shortcuts.section.calendar",
    rows: [
      ["surface.mail", "shortcuts.goMail"],
      ["surface.calendar", "shortcuts.goCalendar"],
      ["calendar.ask", "calendar.ask"],
      ["calendar.today", "shortcuts.calendarToday"],
      ["calendar.next", "shortcuts.calendarNext"],
      ["calendar.prev", "shortcuts.calendarPrev"],
      ["calendar.day", "shortcuts.calendarDay"],
      ["calendar.week", "shortcuts.calendarWeek"],
      ["calendar.month", "shortcuts.calendarMonth"],
      ["calendar.list", "shortcuts.calendarList"],
      ["calendar.new", "calendar.new"],
      ["calendar.delete", "calendar.delete"],
      ["calendar.close", "shortcuts.calendarClose"],
    ],
  },
];

/** The editor's own keys while writing (plan 16): not app commands, so listed by their keys. */
export const FORMATTING: [keys: string, label: Label][] = [
  ["mod+b", "compose.format.bold"],
  ["mod+i", "compose.format.italic"],
  ["mod+u", "compose.format.underline"],
  ["mod+shift+x", "compose.format.strike"],
  ["mod+l", "compose.link.insert"],
  ["mod+shift+7", "compose.format.numbered"],
  ["mod+shift+8", "compose.format.bulleted"],
  ["mod+]", "compose.format.indent"],
  ["mod+[", "compose.format.outdent"],
  ["mod+\\", "compose.format.clear"],
  ["mod+shift+v", "shortcuts.pastePlain"],
];

/** Plan 169: a focused category or account row's own keys (the sidebar takes them), listed by their keys. */
export const SIDEBAR: [keys: string, label: Label][] = [
  ["alt+arrowup", "shortcuts.sortUp"],
  ["alt+arrowdown", "shortcuts.sortDown"],
];

/** Bindings that exist but the dialog doesn't list (the snackbar's own keys are shown on it). */
export const UNLISTED: ReadonlySet<Command> = new Set<Command>(["space.2", "space.3", "space.4", "space.5", "space.6", "space.7", "space.8", "space.9", "snackbar.action1", "snackbar.action2", "snackbar.action3", "snackbar.action4", "snackbar.action5", "snackbar.only", "snackbar.undo", "snackbar.close"]);

/** Every bound command is either listed or deliberately not. */
export const LISTED: ReadonlySet<Command> = new Set(SECTIONS.flatMap((s) => s.rows.map(([c]) => c)));
export const unlistedBindings = () => DEFAULT_BINDINGS.filter((b) => !LISTED.has(b.command) && !UNLISTED.has(b.command)).map((b) => b.command);
