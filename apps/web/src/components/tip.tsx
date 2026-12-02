import { Button } from "@terno/ui/components/button";
import { useModalHost } from "@terno/ui/components/modal-host";
import { Popover, PopoverArrow, PopoverContent, PopoverDescription, PopoverTitle } from "@terno/ui/components/popover";
import { t } from "@terno/i18n";
import { useEffect, useState, type ReactNode } from "react";
import { admit, dismissTip, markTipShown, tipShown, type TipId } from "~/lib/tips";
import { useApp } from "~/state/app";

/**
 * Plan 113: an education tip, shown once beside what it teaches: a picture of the gesture (tip-picture.tsx), a title, a
 * line or two, and Got it. Rendered by its host while `usePendingTip(id)` has a target.
 *
 * It waits for a clear stage (no dialog, menu or modal) and for its anchor to be in the page, scrolls it into view and
 * only then counts as shown. It never takes focus, on open or close, so it interrupts nothing; a polite live region reads
 * it. Got it, Escape (the tip's alone while it's up), a click anywhere, anything modal opening, its anchor leaving or
 * `ended` close it. Plan 333: it opens only when admitted (Tips on, none shown today), and `reveal={false}` opens it only
 * beside a row already in view: the place it teaches is never scrolled to, and a row that isn't there drops it.
 */
export function Tip({
  id,
  anchor,
  ended = false,
  title,
  body,
  picture,
  side = "right",
  reveal = true,
}: {
  id: TipId;
  /** a selector for what it points at */
  anchor: string;
  /** what it teaches was done another way (another window included) */
  ended?: boolean;
  title: string;
  body: ReactNode;
  picture?: ReactNode;
  side?: "right" | "left" | "bottom" | "top";
  /** scroll its anchor into view (the first category's tip); false: only beside one already in view */
  reveal?: boolean;
}) {
  const modal = useModalHost();
  const busy = useApp((s) => s.dialog !== null || s.menuOpen) || modal !== null;
  // plan 333: Settings → Tips turned off closes one that's up
  const off = useApp((s) => s.settings?.tips === false);
  const [target, setTarget] = useState<HTMLElement | null>(null);

  // its anchor may come after the moment (a creation lands you on a category before the category's own event)
  useEffect(() => {
    if (target) {
      if (busy || ended || off || !target.isConnected) dismissTip(id);
      return;
    }
    if (off) return dismissTip(id);
    // a moment's tip that finds you writing has missed its moment: it never opens over a draft or a field (Codex code
    // review #5; it would take that field's next Escape too)
    if (!reveal && (ended || writing())) return dismissTip(id);
    if (busy || ended) return;
    // another window showed it meanwhile
    if (tipShown(id)) return dismissTip(id);
    const el = document.querySelector<HTMLElement>(anchor);
    if (!el) {
      // plan 333: a moment's tip isn't kept waiting for a row that isn't there (a focused account's sidebar)
      if (!reveal) dismissTip(id);
      return;
    }
    if (reveal) el.scrollIntoView({ block: "nearest" });
    else if (!inView(el)) return dismissTip(id);
    // another hint had the day: it comes at its next moment
    if (!admit()) return dismissTip(id);
    markTipShown(id);
    setTarget(el);
  }, [target, busy, ended, off, anchor, id, reveal]);

  // Escape is the tip's alone while it's up: before the app's keys and the focused control's own (a search would clear)
  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      dismissTip(id);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [target, id]);

  const open = target !== null;
  return (
    <>
      {/* read once when it opens: the popup itself is never focused */}
      <span aria-live="polite" className="sr-only">
        {open && (
          <>
            {title}. {body} {t("tip.dismissHint")}
          </>
        )}
      </span>
      <Popover open={open} onOpenChange={(next) => !next && dismissTip(id)}>
        <PopoverContent
          anchor={target}
          side={side}
          align="start"
          alignOffset={-10}
          sideOffset={10}
          initialFocus={false}
          finalFocus={false}
          data-testid={`tip-${id}`}
          className="w-72 gap-3 in-data-anchor-hidden:invisible"
        >
          <PopoverArrow />
          {picture}
          <div className="flex flex-col gap-1 px-0.5">
            <PopoverTitle className="text-sm">{title}</PopoverTitle>
            <PopoverDescription className="text-xs leading-relaxed">{body}</PopoverDescription>
          </div>
          <div className="flex justify-end">
            <Button size="sm" data-testid="tip-done" onClick={() => dismissTip(id)}>
              {t("tip.gotIt")}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </>
  );
}

/** The keys are in something being written: a field, a draft's text. */
function writing(): boolean {
  const at = document.activeElement;
  return at instanceof HTMLElement && (at.isContentEditable || at instanceof HTMLTextAreaElement || (at instanceof HTMLInputElement && !["checkbox", "radio", "button", "submit"].includes(at.type)));
}

/** Whole inside its scroller (the sidebar) and the window: what a tip may point at without moving anything. */
function inView(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  if (r.height === 0 || r.bottom <= 0 || r.top >= window.innerHeight) return false;
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if (o !== "auto" && o !== "scroll") continue;
    const box = p.getBoundingClientRect();
    if (r.top < box.top || r.bottom > box.bottom) return false;
  }
  return true;
}

/** The words of the gesture's target in a tip's body ("choose <b>Show in Inbox</b>"): full contrast, a step heavier. */
export const strong = (text: ReactNode): ReactNode => <span className="font-medium text-foreground">{text}</span>;
