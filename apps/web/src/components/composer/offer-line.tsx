import { Button } from "@terno/ui/components/button";
import { CloseButton } from "@terno/ui/components/close-button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { cn } from "@terno/ui/lib/utils";
import type { ComponentProps, ReactNode } from "react";

/**
 * Plans 433 and 434 (after the UI rating): the composer's two quiet lines, the one above Send and the file offer under
 * the body, look alike. Their action is BoardUI's Link Button in the ink ("Read it", "Attach"), and their × is the close
 * button with a tooltip saying what it does, right after the action. After rating round 2 each is 24 px tall in its own
 * box (a probe reads the element, not a pseudo-element), its margins taking back what it adds, so neither the text's
 * look nor its line moves.
 */

/** the action: 24 px tall and 4 px wider each side in its own box (room for its focus ring), laid out as its 16 px text */
export function OfferAction({ className, ...props }: Omit<ComponentProps<typeof Button>, "variant">) {
  return <Button type="button" variant="link-secondary" className={cn("-mx-1 -my-1 h-6 px-1 align-baseline text-xs", className)} {...props} />;
}

/**
 * The × after the action, its tooltip in the words of its name: a 24 px box, the 16 px disc drawn inside it (the close
 * button's field and its hover and press), 8 px from the action's text, laid out as the disc alone.
 */
export function OfferClose({ label, className, ...props }: Omit<ComponentProps<typeof CloseButton>, "size" | "label"> & { label: string }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <CloseButton
            size="2xs"
            label={label}
            className={cn(
              "relative -my-1 -mr-1 ml-1 size-6 bg-transparent align-middle hover:bg-transparent press:bg-transparent focus-visible:ring-0",
              "before:absolute before:inset-1 before:rounded-full before:bg-field before:transition-colors hover:before:bg-foreground/12 press:before:bg-foreground/16 focus-visible:before:ring-2 focus-visible:before:ring-ring [&_svg]:relative",
              className,
            )}
            {...props}
          />
        }
      />
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** The lines' separator: a dot spaced as the reader's "Reply scheduled · …" spaces its own (a space and 4 px each side). */
export function OfferDot() {
  return <span aria-hidden className="mx-1">·</span>;
}

/**
 * A line's end, the same on both lines: " · Action ×", kept together, so a line that wraps takes the dot with the action
 * and never leaves it hanging at the end of the line above.
 */
export function OfferEnd({ action, close }: { action: ReactNode; close: ReactNode }) {
  return (
    <span className="whitespace-nowrap" data-offer-end>
      <OfferDot /> {action}
      {close}
    </span>
  );
}
