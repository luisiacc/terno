/**
 * Plan 444: which sound a press on an element makes. Buttons tap lowest: they say so with `data-ui-sound="button"`
 * (`Button` and so `IconButton`, `ToolbarButton`, toggles; a trigger rendering one keeps it). Anything else interactive
 * (rows, menu items, tabs, links, switches, sidebar entries) clicks; text fields, disabled controls and plain content
 * are silent, and so is everything under `data-ui-sound="none"`.
 */
export type ClickSound = "click" | "button";

const INTERACTIVE = [
  "button",
  "a[href]",
  "summary",
  "input[type=checkbox]",
  "input[type=radio]",
  ...["button", "link", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "tab", "treeitem", "switch", "checkbox", "radio", "row", "gridcell"].map((r) => `[role="${r}"]`),
].join(", ");
// where a click places the caret: never a sound, whatever the role
const TYPING = 'input:not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable]:not([contenteditable="false"])';
const DISABLED = ':disabled, [aria-disabled="true"], [data-disabled]';

const OVERRIDE = '[data-ui-sound="click"], [data-ui-sound="button"], [data-ui-sound="none"]';

export function soundFor(target: Element): ClickSound | null {
  // in editable text a click places the caret, even on a link (the composer opens one only with ⌘)
  if (target.closest('[data-ui-sound="none"], [contenteditable]:not([contenteditable="false"])')) return null;
  // the nearest control decides: an icon inside a button is the button; a label's text is its control (an account's
  // name beside its checkbox: the press no longer reaches it through the click a label forwards)
  const hit = target.closest(`${OVERRIDE}, ${TYPING}, ${INTERACTIVE}`) ?? target.closest("label")?.control ?? null;
  if (!hit || hit.matches(DISABLED)) return null;
  const own = hit.getAttribute("data-ui-sound");
  if (own === "click" || own === "button") return own;
  return hit.matches(TYPING) ? null : "click";
}
