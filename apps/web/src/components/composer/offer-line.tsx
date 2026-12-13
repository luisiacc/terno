import { Button } from "@terno/ui/components/button";
import { CloseButton } from "@terno/ui/components/close-button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { cn } from "@terno/ui/lib/utils";
import type { ComponentProps } from "react";

/**
 * Plans 433 and 434 (after the UI rating): the composer's two quiet lines, the one above Send and the file offer on the
 * quote's line, look alike. Their action is BoardUI's Link Button in the ink ("Read it", "Attach"), and their × is the
 * close button with a tooltip saying what it does. Each hits 24 px tall at least, past its drawn glyph, so neither the
 * text's look nor its line changes.
 */

/** the 24 px target: a transparent box over the 16 px text or glyph, 4 px past it above and below */
const HIT = "relative after:absolute after:-inset-y-1 after:content-['']";

export function OfferAction({ className, ...props }: Omit<ComponentProps<typeof Button>, "variant">) {
  return <Button type="button" variant="link-secondary" className={cn("text-xs after:inset-x-0", HIT, className)} {...props} />;
}

/** the × at a line's end, its tooltip in the words of its name */
export function OfferClose({ label, className, ...props }: Omit<ComponentProps<typeof CloseButton>, "size" | "label"> & { label: string }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<CloseButton size="2xs" label={label} className={cn("after:-inset-x-1", HIT, className)} {...props} />} />
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
