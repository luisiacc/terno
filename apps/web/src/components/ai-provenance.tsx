import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@terno/ui/components/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { Check, Copy, Sparkles } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { useEffect, useRef, useState } from "react";
import { snack } from "~/lib/snack";

/**
 * The ⌘J strip's sparkle (plan 161, pass 3; plan 163): a real button opening what the AI used, what was asked and the model.
 * Plan 442 (the owner: "nobody cares"): no "Written with AI" on it or anywhere; it's named for what it opens.
 */
export function AiProvenance({
  detail,
  children,
  testId,
  popoverTestId = `${testId}-popover`,
  className,
  ...data
}: {
  /** the last line: the model and its provider */
  detail: string;
  children?: React.ReactNode;
  testId: string;
  popoverTestId?: string;
  className?: string;
  [data: `data-${string}`]: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const popup = useRef<HTMLDivElement>(null);
  const name = t("ai.provenance.details");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<Button type="button" variant="ghost" size="sm" className={cn("shrink-0 px-1.5 text-xs font-normal text-muted-foreground hover:text-foreground data-popup-open:text-foreground", className)} aria-label={name} title={name} data-testid={testId} {...data} />}
      >
        <Sparkles aria-hidden />
      </PopoverTrigger>
      {/* its keys are its own: the popup is portalled, but its keys still bubble through React to whatever holds it (a
          reply's composer would close on its Esc). Esc closes it here, then: stopped in the popup's portal it never reached
          Base UI's listener on the document, so with focus inside, Esc did nothing */}
      {/* it opens on itself, not on its first control: focused, the "Edit what you asked" pencil showed its tooltip, which
          outlived Esc and, with the popover's title gone (plan 442), lay over the sparkle */}
      <PopoverContent
        ref={popup}
        initialFocus={popup}
        align="end"
        className="w-72 gap-2 text-sm"
        data-testid={popoverTestId}
        aria-label={name}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            setOpen(false);
          }
        }}
      >
        {children}
        <p className="text-xs text-muted-foreground" data-testid={`${testId}-detail`}>{detail}</p>
      </PopoverContent>
    </Popover>
  );
}

const COPIED_MS = 1500;

/**
 * Plan 161, pass 3: Copy, one button on every AI surface, at the row's 28 px, its glyph and word (plan 162: quiet); done,
 * it says Copied in place for a moment (and to a screen reader), and a failure says what to do.
 */
export function AiCopyButton({ text, failed, testId, className, onKeyDown, iconOnly = false }: { text: () => string; failed: string; testId: string; className?: string; onKeyDown?: React.KeyboardEventHandler; /** plan 181: its glyph alone, named for screen readers and in a tooltip */ iconOnly?: boolean }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text());
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), COPIED_MS);
    } catch {
      snack.error(failed);
    }
  };
  const button = (
    <Button type="button" variant="ghost" size={iconOnly ? "icon-sm" : "sm"} aria-label={iconOnly ? t(copied ? "ai.copied" : "ai.copy") : undefined} className={cn(!iconOnly && "px-2", "text-muted-foreground hover:text-foreground data-copied:text-foreground", className)} data-testid={testId} data-copied={copied || undefined} onKeyDown={onKeyDown} onClick={() => void copy()}>
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      {/* the wider word holds the width, so nothing after it moves when it changes */}
      {!iconOnly && (
        <span className="grid">
          <span className="col-start-1 row-start-1">{t(copied ? "ai.copied" : "ai.copy")}</span>
          <span aria-hidden className="invisible col-start-1 row-start-1">{t(copied ? "ai.copy" : "ai.copied")}</span>
        </span>
      )}
    </Button>
  );
  return (
    <>
      {/* plan 162: a quiet utility (tier 3), never heavier than what the surface suggests doing: the summary's Reply was
          drawn lighter than this */}
      {iconOnly ? (
        <Tooltip>
          <TooltipTrigger render={button} />
          <TooltipContent side="bottom">{t(copied ? "ai.copied" : "ai.copy")}</TooltipContent>
        </Tooltip>
      ) : button}
      <span role="status" className="sr-only" data-testid={`${testId}-status`}>{copied ? t("ai.copied") : ""}</span>
    </>
  );
}
