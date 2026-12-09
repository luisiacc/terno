/**
 * Plan 160: the lines every pane shares, written once (the tokens are in globals.css). No component repeats the
 * arithmetic: `pane-lines.test.ts` refuses a copy elsewhere.
 */

/** The reading column: the reader's toolbar and conversation, New message, the selection panel, a toast over the reader. One width in Split and List. */
export const READING_COLUMN = "mx-auto w-full max-w-(--reader-max) px-(--reader-pad-x) @max-[420px]:px-4";

/** A reader-pane title: the subject, New message, the selection's count. Narrow (a container query), a step smaller. */
export const PANE_TITLE = "type-reader-subject @max-[560px]:text-xl @max-[560px]:tracking-(--pane-title-narrow-tracking)";

/** Under the reader's toolbar row, the gap to its title's line */
export const PANE_TITLE_GAP = "pt-(--pane-title-gap) @max-[560px]:pt-0";

/** A pane with no toolbar (New message, the selection) starts its title where the reader's is: the row, the gap, and (Atelier) the chips' line */
export const PANE_TITLE_TOP = "pt-[calc(var(--pane-bar)+var(--pane-title-gap)+var(--pane-title-lead))] @max-[560px]:pt-[calc(var(--pane-bar)+var(--pane-title-lead))]";

/** Under a pane title, before what it heads (the reader's header block's gap) */
export const PANE_TITLE_AFTER = "mb-3 @max-[560px]:mb-2";

/** The text measure: a message's plain text, a draft's text, the text it quotes */
export const READ_MEASURE = "max-w-(--read-max)";

/** --read-max, for a mail frame's own document (it can't read the app's tokens, and its text is in the body type) */
export const READ_MAX_CSS = "35em";

/**
 * Plan 366: a title band's row on the rightmost pane keeps room for Windows' window buttons (globals.css `bar-room`;
 * nothing applies outside a Windows window). `--bar-pad` is the row's own end padding, `--bar-gap` how far its end
 * already sits from the pane's.
 */
/** the reader's toolbar row: the reading column, whose margin is its gap */
export const READING_BAR_ROOM = "bar-room [--bar-pad:var(--reader-pad-x)] @max-[420px]:[--bar-pad:calc(var(--spacing)*4)] [--bar-gap:max(0px,(var(--pane-w)_-_var(--reader-max))_/_2)]";
/** a list header's row (pr-1.5 inside its header's pr-4): the list's, People's */
export const LIST_BAR_ROOM = "bar-room [--bar-pad:calc(var(--spacing)*1.5)] [--bar-gap:calc(var(--spacing)*4)]";
