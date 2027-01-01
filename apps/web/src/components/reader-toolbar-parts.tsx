import { t } from "@terno/i18n";
import { Separator } from "@terno/ui/components/separator";
import { Shortcut } from "@terno/ui/components/shortcut";
import { ChevronDown, Forward, Reply } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { type RefObject, useLayoutEffect } from "react";

/**
 * Plan 500: how the reader's toolbar looks, with nothing it does: the reader draws its controls with these, and so does
 * setup's picture of the app, so the two can't come to differ.
 */

// the reader's toolbar icons: out of the window's drag region, at the toolbar's line weight, a size down where the reader is narrow
export const tool = "no-drag size-8 rounded-md text-foreground-soft hover:text-foreground @max-[560px]:size-7 [&_svg]:[--icon-line:var(--icon-line-toolbar)]";

/** Between the toolbar's groups; a narrow reader has no room for it. */
export const ToolbarDivider = ({ className }: { className?: string }) => <Separator orientation="vertical" className={cn("my-auto h-4 @max-[420px]:hidden group-data-plain/tb:hidden", className)} />;

/**
 * The toolbar's words, by priority (plan 158): 1 Reply, 2 Back's mailbox, 3 Forward. Triage stays icons, its names in tooltips:
 * words belong to the reply group alone (the owner's call).
 * As many tiers show as the column holds in this language, measured (`fitWords`), so no word is cut and no button leaves
 * the column; one that doesn't show keeps its icon, and its name in the tooltip and for screen readers. The row says how
 * many tiers fit in `data-words`, which only `fitWords` writes.
 */
type Tier = 1 | 2 | 3;
export const WORDS: Record<Tier, string> = {
  1: "group-data-[words=0]/tb:sr-only",
  2: "group-data-[words=0]/tb:sr-only group-data-[words=1]/tb:sr-only",
  3: "group-data-[words=0]/tb:sr-only group-data-[words=1]/tb:sr-only group-data-[words=2]/tb:sr-only",
};
/** What goes with a tier's words (a key on the pill) */
const HIDE: Record<1, string> = { 1: "group-data-[words=0]/tb:hidden" };
/** A button whose word doesn't show is its icon's square (Back's mailbox, tier 2) */
export const SQUARE: Record<2, string> = {
  2: "group-data-[words=0]/tb:aspect-square group-data-[words=0]/tb:px-0 group-data-[words=1]/tb:aspect-square group-data-[words=1]/tb:px-0",
};
/**
 * The same for the reply group's items: a set width, since an item's height is the group's stretch, which an aspect ratio
 * can't size from (the item would be counted at its icon's width and drawn wider, past the toolbar's end)
 */
const SQUARE_ITEM: Record<1 | 3, string> = {
  1: "group-data-[words=0]/tb:w-8 group-data-[words=0]/tb:px-0",
  3: "group-data-[words=0]/tb:w-8 group-data-[words=0]/tb:px-0 group-data-[words=1]/tb:w-8 group-data-[words=1]/tb:px-0 group-data-[words=2]/tb:w-8 group-data-[words=2]/tb:px-0",
};
const TIERS = 3;

/**
 * Shows the most tiers of words the row holds: its last control's edge (margin included: the last glyph sits on the
 * column's edge) stays within the row's content box. The Reply group's auto margin takes up what's left, so the row
 * overflows exactly when that edge passes the end. A few synchronous layouts, only when the width or the set of buttons changes.
 */
export function fitWords(row: HTMLElement): number {
  delete row.dataset.tight;
  delete row.dataset.plain;
  delete row.dataset.tighter;
  delete row.dataset.tightest;
  delete row.dataset.least;
  const style = getComputedStyle(row);
  // setup's picture of the toolbar is drawn scaled down: its edges are measured so, its padding and margin aren't (plan 500)
  const box = row.getBoundingClientRect();
  const scale = box.width / row.offsetWidth || 1;
  const end = box.right - parseFloat(style.paddingRight) * scale;
  const last = row.lastElementChild as HTMLElement | null;
  const fits = () => {
    if (!last) return true;
    return last.getBoundingClientRect().right + (parseFloat(getComputedStyle(last).marginRight) || 0) * scale <= end + 0.5 * scale;
  };
  for (let level = TIERS; level > 0; level--) {
    row.dataset.words = String(level);
    if (fits()) return level;
  }
  row.dataset.words = "0";
  // still too wide (the narrowest reader): Remind me gives its place; h, the row menu and the palette still reach it
  if (!fits()) row.dataset.tight = "";
  // plan 590: beside List's list there are the steps and × as well: the dividers go before any button does
  if (!fits()) row.dataset.plain = "";
  // plan 366: where Windows' window buttons take a narrow reader's end, and in List's narrowest: Spam, Star and Pin give
  // their place as well (!, s, p and the row menu still reach them; Codex code review #1)
  if (!fits()) row.dataset.tighter = "";
  // both at once (Windows, List's narrowest): the newer and older steps go too (k and j, and the list beside it), so × stays
  if (!fits()) row.dataset.tightest = "";
  // (and with Move to Inbox there as well, Trash: # and the row menu)
  if (!fits()) row.dataset.least = "";
  return 0;
}

/** Fits the toolbar's words again when its width, its end padding or its set of controls (`set`) changes; what the fit itself resizes is skipped */
export function useToolbarWords(ref: RefObject<HTMLDivElement | null>, set: string): void {
  useLayoutEffect(() => {
    const row = ref.current;
    if (!row) return;
    // plan 366: and its end padding, which Windows' window buttons can change at the same width (Codex critique #4)
    const key = () => `${row.clientWidth}|${getComputedStyle(row).paddingRight}`;
    let seen = "";
    const fit = () => {
      if (key() === seen) return;
      fitWords(row);
      seen = key();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(row);
    return () => ro.disconnect();
  }, [ref, set]);
}

/**
 * Plan 209: a reply or forward open in the conversation is where answering happens, so the toolbar's group steps back to the
 * ghost look (no fill, sheen, shadow, border or dividers; its size kept, so nothing moves): still there, still R and F.
 * Here, never in ButtonGroup's defaults.
 */
const QUIET = "border-transparent bg-transparent bg-none shadow-none after:shadow-none divide-transparent [text-shadow:none]";
/** …and its words in the toolbar's ghost ink, its hover the ghost's plain fill */
const QUIET_ITEM = "text-foreground-soft hover:text-foreground hover:bg-none press:bg-none aria-expanded:bg-none";

/**
 * Plan 209: Reply that opens a choice says so with a chevron, inside it. Reply that doesn't keeps the chevron's room as
 * padding on both sides, so Reply is one width either way and stands where it does in every conversation (plan 173). The
 * room is the gap and the glyph, less the 2 px an inline-end icon takes back from the end padding. With its word hidden
 * (the tightest toolbar), Reply is the plain square in both and the chevron goes: its room didn't fit there (Codex code
 * review: Reply · Forward past the column at a 421 px reader); the menu it opens still names itself.
 */
const CHEVRON = {
  shown: "pr-2",
  kept: "px-[calc(0.625rem_+_(0.25rem_+_1.15em)/2)]",
  keptPill: "pl-[calc(0.75rem_+_(0.25rem_+_1.15em)/2)] pr-[calc(0.625rem_+_(0.25rem_+_1.15em)/2)]",
};

interface GroupLook {
  /** the design's reply group is a pill */
  pill: boolean;
  quiet?: boolean;
}
const item = (tier: 1 | 3, quiet: boolean | undefined, ...more: (string | false)[]) => cn("px-2.5", ...more, SQUARE_ITEM[tier], quiet && QUIET_ITEM);

export const replyGroup = ({ pill, quiet }: GroupLook) => cn("no-drag ml-auto shrink-0 [&_svg]:[--icon-line:var(--icon-line-toolbar)]", pill && "rounded-full", quiet && QUIET);
/** `choice`: Reply opens the menu of Reply and Reply all */
export const replyItem = ({ pill, quiet, choice }: GroupLook & { choice: boolean }) => cn(item(1, quiet, pill && "pl-3"), choice ? CHEVRON.shown : pill ? CHEVRON.keptPill : CHEVRON.kept);
export const forwardItem = ({ pill, quiet }: GroupLook) => item(3, quiet, pill && "pr-3");

export function ReplyFace({ pill, keyShown, choice }: { pill: boolean; keyShown: boolean; choice: boolean }) {
  return (
    <>
      <Reply />
      {/* the name is the visible label (still read when the icon shows alone); the key is decoration */}
      <span className={WORDS[1]}>{t("actions.reply")}</span>
      {pill && keyShown && <span aria-hidden className={cn("inline-flex", HIDE[1])}><Shortcut keys="r" /></span>}
      {choice && <ChevronDown data-icon="inline-end" aria-hidden data-testid="action-reply-chevron" className="group-data-[words=0]/tb:hidden" />}
    </>
  );
}

export function ForwardFace() {
  return (
    <>
      <Forward />
      <span className={WORDS[3]}>{t("actions.forward")}</span>
    </>
  );
}
